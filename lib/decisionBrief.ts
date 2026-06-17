/**
 * DecisionBrief builder (PRD §7.5) — the typed "why this / why not" trace attached to
 * every recommendation, plus the documented confidence formula and dormant autonomy seeds
 * (PRD §7.8). Pure; confidence math lives in lib/metrics.ts (PRD §7.9).
 *
 * binding_constraint is a HEURISTIC PROXY (the rejection reason that bound the choice),
 * NOT a solver dual — true sensitivities arrive with the Phase-2 optimizer (PRD §7.1, §9).
 * This is output instrumentation of the existing rebalancer; it does not change its math.
 */

import type { DecisionBrief, Recommendation, RecommendationCandidate } from './types'
import { computeConfidence } from './metrics'

/** Below this protected value an action may (later) qualify for auto-execution. Dormant. */
export const AUTO_EXECUTE_VALUE_CAP = 50_000

export interface BriefContext {
  rec: Recommendation
  candidates: RecommendationCandidate[]
  destAvgDailyDemand: number
  destNormDoh: number
  hasAsp: boolean
  isUnmapped: boolean
  hierarchyDerived: boolean
  dataQualityFlag?: string
  chosenSourceLeadTime?: number
}

function bindingConstraint(rec: Recommendation): string {
  const ins = rec.insight_types || []
  if (ins.includes('warehouse_capacity_blocked')) return 'destination/source receiving capacity'
  if (ins.includes('lane_unavailable')) return 'lane capacity'
  if (ins.includes('source_at_risk_after_transfer')) return 'source surplus headroom'
  if (ins.includes('lead_time_too_late')) return 'transfer lead time vs cover window'
  // Default: the rebalancer selects on lead time first — that is what bound the choice.
  return 'source lead time (primary selection criterion)'
}

export function buildDecisionBrief(ctx: BriefContext): {
  decision_brief: DecisionBrief
  confidence: number
  reversibility: 'reversible' | 'partially_reversible' | 'irreversible'
  value: number
  auto_execute_eligible: boolean
} {
  const { rec } = ctx
  const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

  // Confidence factors (all 0–1).
  const shortfallSeverity = clamp01((rec.shortfall_severity ?? 0) / 100)
  const sourceSurplusMargin = clamp01((rec.source_doh_after_transfer ?? 0) / 7) // 7+ days post-transfer = comfortable
  const leadTimeSlack = clamp01(1 - (rec.lt_penalty ?? 0) / 100)
  // Data completeness: start full, dock for each missing/derived signal.
  let dataCompleteness = 1
  if (!ctx.hasAsp) dataCompleteness -= 0.25
  if (ctx.isUnmapped) dataCompleteness -= 0.25
  if (ctx.hierarchyDerived) dataCompleteness -= 0.15
  if (ctx.dataQualityFlag) dataCompleteness -= 0.35
  dataCompleteness = clamp01(dataCompleteness)

  const cappedByFlag = ctx.dataQualityFlag
    ? `data_quality:${ctx.dataQualityFlag}`
    : ctx.isUnmapped ? 'unmapped_sku'
    : ctx.hierarchyDerived ? 'derived_hierarchy'
    : !ctx.hasAsp ? 'missing_economics'
    : undefined

  const confidence = computeConfidence({ shortfallSeverity, sourceSurplusMargin, leadTimeSlack, dataCompleteness, cappedByFlag })

  const drivers: string[] = []
  if (shortfallSeverity > 0.5) drivers.push('severe projected shortfall at destination')
  if (sourceSurplusMargin > 0.5) drivers.push('chosen source retains comfortable post-transfer cover')
  if (leadTimeSlack > 0.5) drivers.push('short lead time relative to cover window')
  if (cappedByFlag) drivers.push(`confidence capped: ${cappedByFlag}`)
  if (drivers.length === 0) drivers.push('marginal decision — review inputs')

  const alternatives = ctx.candidates
    .filter(c => c.action_type !== 'transfer')
    .map(c => ({ action_type: c.action_type, feasible_qty: c.feasible_qty, action_cost: c.action_cost, net_benefit: c.net_benefit, arrival_date: c.arrival_date }))

  const normTargetUnits = Math.max(0, ctx.destNormDoh * ctx.destAvgDailyDemand)
  const shortfall = Math.max(0, Math.round(normTargetUnits - (rec.dest_current_stock ?? 0)))

  const decision_brief: DecisionBrief = {
    inputs_snapshot: {
      dest_node: rec.dest_node,
      sku: rec.sku,
      current_stock: rec.dest_current_stock ?? 0,
      avg_daily_demand: Math.round(ctx.destAvgDailyDemand * 100) / 100,
      norm_doh: ctx.destNormDoh,
      projected_doh: rec.dest_projected_doh_before ?? 0,
      shortfall_qty: shortfall,
      chosen_source: rec.source_node,
      chosen_source_surplus: rec.source_current_stock,
      chosen_source_lead_time: ctx.chosenSourceLeadTime,
    },
    chosen_action: `Transfer ${rec.transfer_qty} units from ${rec.source_node_name || rec.source_node}`,
    alternatives,
    drivers,
    binding_constraint: bindingConstraint(rec),
    rejected_sources: (rec.rejected_sources || []).map(s => ({ node_id: s.node_id, node_name: s.node_name, rejection_reason: s.rejection_reason })),
    confidence,
    confidence_factors: {
      shortfall_severity: Math.round(shortfallSeverity * 100) / 100,
      source_surplus_margin: Math.round(sourceSurplusMargin * 100) / 100,
      lead_time_slack: Math.round(leadTimeSlack * 100) / 100,
      data_completeness: Math.round(dataCompleteness * 100) / 100,
      capped_by_flag: cappedByFlag,
    },
  }

  // Dormant autonomy seeds (PRD §7.8) — computed, not acted on.
  const reversibility = rec.transfer_type === 'intra-cluster' ? 'reversible' : 'partially_reversible'
  const value = Math.round((rec.gmv_protected ?? 0) * 100) / 100
  const auto_execute_eligible = reversibility === 'reversible' && value < AUTO_EXECUTE_VALUE_CAP && confidence >= 0.66 && !cappedByFlag

  return { decision_brief, confidence, reversibility, value, auto_execute_eligible }
}

/**
 * Deterministic, fully-grounded one-liner derived ONLY from the brief object (PRD §7.6).
 * This is the default "why" shown on Briefing / Stockout Watch — no LLM, no variance.
 * It is also the fallback the annotator drops back to when replication is unstable.
 */
export function briefToProse(brief: DecisionBrief): string {
  const i = brief.inputs_snapshot
  if (!i.chosen_source) {
    const n = brief.rejected_sources?.length || 0
    return `No feasible source for ${i.sku} at ${i.dest_node} (projected ${i.projected_doh}d cover vs ${i.norm_doh}d norm)` +
      (n > 0 ? `; all ${n} candidate sources rejected.` : '.')
  }
  return `${i.dest_node} projected to ${i.projected_doh}d cover (norm ${i.norm_doh}d). ${brief.chosen_action}; ` +
    `bound by ${brief.binding_constraint}.`
}
