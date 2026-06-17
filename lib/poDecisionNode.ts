/**
 * Step 3 — express the EXISTING engine output as the PO decision ValueNode tree (X-Ray Vision).
 *
 * HARD INVARIANT: the decision node's `value` is the number the engine already produced
 *   - transfer node  → rec.transfer_qty
 *   - buy-side node   → action.qty (ActionResult from planAction)
 * `value` is PASSED THROUGH, never recomputed here. The formula (FORMULA_REGISTRY), the child
 * input leaves (Step-2 leaf builders), and alternatives / decision_path / counterfactual (from
 * the DecisionBrief) are a BYPRODUCT that *explains* that value — not a second derivation.
 *
 * Trust lives at the leaves (provenance terminals). The decision/internal nodes carry
 * formula_id + inputs[] + alternatives and NO provenance.
 *
 * This is library-only (Steps 4–5 add override capture + the UI). It does not change the
 * rebalancer or actionPlanner math.
 */

import type {
  AnomalyFlag, DataQualityFlagType, InputProvenance, Recommendation, ValueNode, ValueNodeRef,
} from './types'
import { node } from './valueNode'
import {
  buildForecastLeaf, buildLeadTimeLeaf, buildOnHandLeaf, buildOnOrderLeaf, buildReviewPeriodLeaf,
} from './planningLeaves'
import type { ActionInput, ActionResult } from './actionPlanner'
import { orderUpToLevel } from './metrics'
import type { ForecastOutlierContext } from './forecastAnomalies'

/** Root decision node + the flat id→node map (root + every descendant) for traversal/Compare. */
export interface PoDecisionTree {
  root: ValueNode
  nodes: Record<string, ValueNode>
}

/** Re-id a leaf so the tree's node ids are unique + spec-shaped (`${entity}:${role}`). */
function reId(leaf: ValueNode, id: string): ValueNode {
  return { ...leaf, id }
}

/** Aggregate child-leaf anomaly flags onto a parent — surfaces the fat-finger at the decision point. */
function aggregateAnomalyFlags(children: ValueNode[]): AnomalyFlag[] {
  return children.flatMap(c => c.trust.anomaly_flags ?? [])
}

/** Worst-leaf domination (feature-spec §5): a parent is no more confident than its weakest input. */
function minChildConfidence(children: ValueNode[]): number {
  if (children.length === 0) return 0
  return Math.min(...children.map(c => c.trust.confidence))
}

// ── A. Transfer decision node ──────────────────────────────────────────────────

export interface PoDecisionNodeContext {
  /** Must carry transfer_qty; decision_brief + confidence enrich the explanation when present. */
  rec: Recommendation
  /** Optional per-leaf provenance overrides; defaults to the canonical source filenames. */
  prov?: {
    destOnHand?: InputProvenance
    destDemand?: InputProvenance
    leadTime?: InputProvenance
    sourceOnHand?: InputProvenance
  }
  /** Data-quality flag for the destination (node,sku) — feeds the demand leaf's anomaly scan. */
  destDataQualityFlag?: DataQualityFlagType
  /** Forecast-outlier context — if provided, the fat-finger signal fires on the demand leaf. */
  destOutlierCtx?: ForecastOutlierContext
}

/** Full transfer tree: root (value === rec.transfer_qty) + the 4 raw input leaves. */
export function buildPoDecisionTree(ctx: PoDecisionNodeContext): PoDecisionTree {
  const { rec } = ctx
  const brief = rec.decision_brief
  const snap = brief?.inputs_snapshot
  const entity = `${rec.dest_node}@${rec.sku}`

  // ── Raw input leaves (trust terminals) ──
  const destOnHand = reId(
    buildOnHandLeaf(ctx.prov?.destOnHand ?? { source_file: 'inventory.csv' }, rec.dest_current_stock),
    `${entity}:dest_on_hand`,
  )
  const destDemand = reId(
    buildForecastLeaf(
      rec.dest_node, rec.sku,
      ctx.prov?.destDemand ?? { source_file: 'forecast.csv' },
      snap?.avg_daily_demand ?? 0,
      ctx.destDataQualityFlag,
      ctx.destOutlierCtx,
    ),
    `${entity}:avg_daily_demand`,
  )
  const leadTime = reId(
    buildLeadTimeLeaf(ctx.prov?.leadTime ?? { source_file: 'lead_times.csv' }, snap?.chosen_source_lead_time ?? 0),
    `${entity}:lead_time_days`,
  )
  const sourceOnHand = reId(
    buildOnHandLeaf(ctx.prov?.sourceOnHand ?? { source_file: 'inventory.csv' }, rec.source_current_stock),
    `${rec.source_node}@${rec.sku}:source_on_hand`,
  )
  const leaves = [destOnHand, destDemand, leadTime, sourceOnHand]

  const inputs: ValueNodeRef[] = [
    { role: 'dest_on_hand', node_id: destOnHand.id },
    { role: 'avg_daily_demand', node_id: destDemand.id },
    { role: 'lead_time_days', node_id: leadTime.id },
    { role: 'source_on_hand', node_id: sourceOnHand.id },
  ]

  // ── Explanation byproducts (from the brief) ──
  const alternatives = brief?.alternatives ?? []
  const decision_path: string[] | undefined = brief
    ? [
        `chosen_source:${snap?.chosen_source ?? rec.source_node}`,
        `bound_by:${brief.binding_constraint}`,
        ...brief.drivers,
      ]
    : undefined
  const counterfactual = snap
    ? {
        if_no_action: {
          description: `${rec.dest_node} projected to ${snap.projected_doh}d cover vs ${snap.norm_doh}d norm` +
            (snap.shortfall_qty > 0 ? `; ${snap.shortfall_qty}u short` : ''),
          severity: snap.projected_doh < 1 ? 'critical' : 'high',
        },
      }
    : undefined

  // confidence: reuse the brief's value (computeConfidence already applied the cap). We do NOT
  // re-cap via capConfidenceByFlags here, so an already-capped brief value is never double-capped.
  // Brief-less fallback: worst-leaf confidence.
  const confidence = rec.confidence ?? minChildConfidence(leaves)

  const root = node({
    id: `${entity}:transfer_qty`,
    label: 'Transfer Qty',
    value: rec.transfer_qty, // engine output, passed through — never recomputed
    unit: 'units',
    formula_id: 'transfer_qty',
    inputs,
    alternatives,
    decision_path,
    counterfactual,
    trust: {
      freshness: 'unknown',
      completeness: 'derived',
      anomaly_flags: aggregateAnomalyFlags(leaves),
      confidence,
    },
  })

  const nodes: Record<string, ValueNode> = { [root.id]: root }
  leaves.forEach(l => { nodes[l.id] = l })
  return { root, nodes }
}

/** Transfer decision node (root); value === rec.transfer_qty. */
export function buildPoDecisionNode(ctx: PoDecisionNodeContext): ValueNode {
  return buildPoDecisionTree(ctx).root
}

// ── B. Buy-side (order_topup) decision node ─────────────────────────────────────

export interface OrderTopupNodeContext {
  input: ActionInput
  action: ActionResult
  /** Entity for stable ids + the demand leaf; defaults are generic placeholders. */
  nodeId?: string
  sku?: string
  prov?: {
    onHand?: InputProvenance
    onOrder?: InputProvenance
    demand?: InputProvenance
  }
  destDataQualityFlag?: DataQualityFlagType
  destOutlierCtx?: ForecastOutlierContext
}

/** Full buy-side tree: root (value === action.qty) → top_up_qty over S, effective stock, open PO. */
export function buildOrderTopupTree(ctx: OrderTopupNodeContext): PoDecisionTree {
  const { input, action } = ctx
  if (action.action !== 'order_topup') {
    throw new Error(`buildOrderTopupTree expects an order_topup action, got "${action.action}"`)
  }
  const nodeId = ctx.nodeId ?? 'node'
  const sku = ctx.sku ?? 'sku'
  const entity = `${nodeId}@${sku}`

  // ── Leaves for the order-up-to (S) sub-node ──
  const reviewPeriod = reId(buildReviewPeriodLeaf(input.reviewFreqDays), `${entity}:review_freq_days`)
  const demand = reId(
    buildForecastLeaf(
      nodeId, sku,
      ctx.prov?.demand ?? { source_file: 'forecast.csv' },
      input.avgDailyDemand,
      ctx.destDataQualityFlag,
      ctx.destOutlierCtx,
    ),
    `${entity}:avg_daily_demand`,
  )

  // S — recomputed via the SAME orderUpToLevel call planAction used, so it cannot drift.
  const sNode = node({
    id: `${entity}:order_up_to_level`,
    label: 'Order-Up-To Level S',
    value: orderUpToLevel(input.normDoh, input.reviewFreqDays, input.avgDailyDemand),
    unit: 'units',
    formula_id: 'order_up_to_level',
    inputs: [
      { role: 'review_freq_days', node_id: reviewPeriod.id },
      { role: 'avg_daily_demand', node_id: demand.id },
    ],
    trust: {
      freshness: 'unknown',
      completeness: 'derived',
      anomaly_flags: aggregateAnomalyFlags([reviewPeriod, demand]),
      confidence: minChildConfidence([reviewPeriod, demand]),
    },
  })

  // ── Leaves feeding top_up_qty directly ──
  const effectiveStock = reId(
    buildOnHandLeaf(ctx.prov?.onHand ?? { source_file: 'inventory.csv' }, input.effectiveStock),
    `${entity}:effective_stock`,
  )
  const openPoQty = reId(
    buildOnOrderLeaf(ctx.prov?.onOrder ?? { source_file: 'open_pos.csv' }, input.openPoQty),
    `${entity}:open_po_qty`,
  )

  const children = [sNode, effectiveStock, openPoQty]
  const inputs: ValueNodeRef[] = [
    { role: 'order_up_to_level', node_id: sNode.id },
    { role: 'effective_stock', node_id: effectiveStock.id },
    { role: 'open_po_qty', node_id: openPoQty.id },
  ]

  // Buy-side has no DecisionBrief, so confidence is leaf-derived (worst-leaf), not re-capped.
  const root = node({
    id: `${entity}:order_topup`,
    label: 'Top-Up Qty',
    value: action.qty, // engine output (planAction), passed through — never recomputed
    unit: 'units',
    formula_id: 'top_up_qty',
    inputs,
    decision_path: [
      `band:${input.band}`,
      `national_sufficient:${input.nationalSufficient}`,
      `viable_transfer:${input.viableTransfer}`,
      `action:order_topup`,
    ],
    trust: {
      freshness: 'unknown',
      completeness: 'derived',
      anomaly_flags: aggregateAnomalyFlags([reviewPeriod, demand, effectiveStock, openPoQty]),
      confidence: minChildConfidence(children),
    },
  })

  const nodes: Record<string, ValueNode> = {}
  ;[root, sNode, reviewPeriod, demand, effectiveStock, openPoQty].forEach(n => { nodes[n.id] = n })
  return { root, nodes }
}

/** Buy-side order_topup decision node (root); value === action.qty. */
export function buildOrderTopupNode(ctx: OrderTopupNodeContext): ValueNode {
  return buildOrderTopupTree(ctx).root
}
