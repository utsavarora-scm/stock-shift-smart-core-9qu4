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
  AnomalyFlag, DataQualityFlagType, EffectiveStockTrace, InputProvenance, Recommendation,
  SourcePresence, ValueNode, ValueNodeRef, ValueNodeTrust,
} from './types'
import { node } from './valueNode'
import {
  buildForecastLeaf, buildLeadTimeLeaf, buildMinTransferQtyLeaf, buildOnHandLeaf, buildOnOrderLeaf,
  buildRawLeaf, buildReviewPeriodLeaf,
} from './planningLeaves'
import type { ActionInput, ActionResult } from './actionPlanner'
import { normUnits, orderUpToLevel } from './metrics'
import type { ForecastOutlierContext } from './forecastAnomalies'

/** Root decision node + the flat id→node map (root + every descendant) for traversal/Compare. */
export interface PoDecisionTree {
  root: ValueNode
  nodes: Record<string, ValueNode>
  /**
   * True when the tree was built from a legacy fallback rather than the full trace-backed chain —
   * a transfer rec persisted before the Chunk-1 engine_trace (flat 4-leaf tree), or a buy-side input
   * with no persisted effective-stock breakdown (single effective leaf). Still value-preserving at the
   * root; the panel surfaces a "regenerate for the full drill-down" hint. False on real trees.
   */
  degraded?: boolean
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

/** Trust for an internal (formula) node, derived from the LEAVES in its subtree (pass leaves only,
 *  not internal children, so anomaly flags aren't double-counted). */
function subtreeTrust(leaves: ValueNode[]): ValueNodeTrust {
  return {
    freshness: 'unknown',
    completeness: 'derived',
    anomaly_flags: aggregateAnomalyFlags(leaves),
    confidence: minChildConfidence(leaves),
  }
}

const round1 = (x: number) => Math.round(x * 10) / 10

/**
 * The four effective-stock components, in canonical order, with their true source files. `on_hand`
 * comes from a required core file (always present); the other three are optional, so their leaf is
 * honestly 'defaulted' (0 by absence) when the file was not uploaded — `optional` flags those.
 */
const EFFECTIVE_LEAF_SPEC: { role: keyof SourcePresence | 'on_hand'; label: string; file: string; optional: boolean }[] = [
  { role: 'on_hand',               label: 'On Hand',              file: 'inventory.csv',                optional: false },
  { role: 'in_transit',            label: 'In Transit',           file: 'in_transit_transfers.csv',     optional: true },
  { role: 'scheduled_po_inbound',  label: 'Scheduled PO Inbound', file: 'purchase_orders.csv',          optional: true },
  { role: 'returns',               label: 'Returns Adjustment',   file: 'adjustment_assumptions.csv',   optional: true },
]

/**
 * Effective-stock internal node (value === eff.effective_stock) + its 4 raw component leaves.
 * `side` disambiguates Destination vs Source on the leaf labels; `entity` keeps ids unique across
 * the two sides. The four leaf values sum to eff.effective_stock by construction
 * (computeStockBreakdown), so this node can never drift from the engine's effective stock.
 * `present` (optional) marks an absent optional source so its 0 component reads 'defaulted', not 'real'.
 * Shared by the transfer tree (Chunk 2) and the raise-PO tree (Chunk 4).
 */
export function buildEffectiveStockNode(
  entity: string, side: 'Destination' | 'Source' | '', eff: EffectiveStockTrace, present?: SourcePresence,
): { node: ValueNode; leaves: ValueNode[] } {
  const pfx = side ? `${side} ` : ''   // buy-side has no Destination/Source distinction → no prefix
  const leaves = EFFECTIVE_LEAF_SPEC.map(spec => {
    // Honest completeness: an optional component is 'defaulted' (0 by absence) when its file is absent.
    const isDefault = spec.optional && present !== undefined && !present[spec.role as keyof SourcePresence]
    return buildRawLeaf(`${entity}:${spec.role}`, `${pfx}${spec.label}`, { source_file: spec.file }, eff[spec.role], 'units', isDefault)
  })
  const effNode = node({
    id: `${entity}:effective_stock`,
    label: `${pfx}Effective Stock`,
    value: eff.effective_stock,
    unit: 'units',
    formula_id: 'effective_stock',
    inputs: EFFECTIVE_LEAF_SPEC.map((spec, i) => ({ role: spec.role, node_id: leaves[i].id })),
    trust: subtreeTrust(leaves),
  })
  return { node: effNode, leaves }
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
  /** Persisted demand anomaly_flags (Step 3) — used verbatim on the demand leaf at reload time
   *  (when destOutlierCtx is unavailable); equals what the live detectors would produce. */
  destAnomalyFlags?: AnomalyFlag[]
}

/**
 * Real transfer drill-down (X-Ray Chunk 2) — mirrors the rebalancer chain that produced
 * transfer_qty, reading EVERY intermediate from the persisted engine_trace so each node's value is
 * the exact number the engine used (value-preservation), never re-derived here:
 *
 *   transfer_qty = clamp(min_transfer_qty, shortfall_qty, source_surplus)
 *    ├─ min_transfer_qty                                                    (config leaf)
 *    ├─ shortfall_qty = ceil((norm_doh − projected_doh) × avg_daily)
 *    │   ├─ projected_doh = (dest_effective − avg_daily × lead_time) / avg_daily
 *    │   │   ├─ Destination Effective Stock  (on_hand+in_transit+scheduled_po_inbound+returns)
 *    │   │   ├─ Destination Avg Daily Demand
 *    │   │   └─ Inbound Lead Time
 *    │   ├─ Destination Norm DOH
 *    │   └─ Destination Avg Daily Demand     (shared leaf)
 *    └─ source_surplus = source_effective − source_avg_daily × source_norm_doh
 *        ├─ Source Effective Stock           (4 leaves)
 *        ├─ Source Avg Daily Demand
 *        └─ Source Norm DOH
 */
function buildRealTransferTree(ctx: PoDecisionNodeContext): PoDecisionTree {
  const { rec } = ctx
  const t = rec.engine_trace!
  const brief = rec.decision_brief
  const destEntity = `${rec.dest_node}@${rec.sku}`
  const sourceEntity = `${rec.source_node}@${rec.sku}`

  // ── Destination leaves (values from the trace, NOT the rounded brief) ──
  const destDemand: ValueNode = {
    ...buildForecastLeaf(
      rec.dest_node, rec.sku,
      ctx.prov?.destDemand ?? { source_file: 'forecast.csv' },
      t.dest_avg_daily, ctx.destDataQualityFlag, ctx.destOutlierCtx, ctx.destAnomalyFlags,
    ),
    label: 'Destination Avg Daily Demand',   // id stays `${dest}@${sku}:avg_daily_demand`
  }
  const destNorm = buildRawLeaf(`${destEntity}:norm_doh`, 'Destination Norm DOH', { source_file: 'holding_norms.csv' }, t.dest_norm_doh, 'days')
  // For any EMITTED transfer rec the chosen source has a lane into dest, so projected_doh_lead_time
  // came from real lane data (≥1) — honestly not a default (the old "0 days, real" bug is gone).
  const destLeadTime: ValueNode = {
    ...buildLeadTimeLeaf(ctx.prov?.leadTime ?? { source_file: 'lead_times.csv' }, t.projected_doh_lead_time, false),
    id: `${destEntity}:lead_time_days`,
    label: 'Inbound Lead Time',
  }
  const { node: destEff, leaves: destEffLeaves } = buildEffectiveStockNode(destEntity, 'Destination', t.dest_effective, t.sources_present)

  const projectedDohLeaves = [...destEffLeaves, destDemand, destLeadTime]
  const projectedDoh = node({
    id: `${destEntity}:projected_doh`,
    label: 'Projected DOH',
    value: t.projected_doh,                  // unrounded trace value
    unit: 'days',
    formula_id: 'projected_doh',
    // Name the transfer "stock" as effective_stock so every variable maps to a drillable node here.
    formula_human: '(effective_stock − avg_daily × lead_time) / avg_daily',
    inputs: [
      { role: 'effective_stock', node_id: destEff.id },
      { role: 'avg_daily', node_id: destDemand.id },
      { role: 'lead_time', node_id: destLeadTime.id },
    ],
    trust: subtreeTrust(projectedDohLeaves),
  })

  const shortfallLeaves = [...projectedDohLeaves, destNorm]
  const shortfall = node({
    id: `${destEntity}:shortfall_qty`,
    label: 'Shortfall Qty',
    value: t.shortfall_qty,
    unit: 'units',
    // transfer_shortfall_qty is the rebalancer def ceil((norm_doh − projected_doh) × avg_daily) —
    // its own registry entry, distinct from the buy-side shortfall_qty (max(0, norm_units − stock)).
    formula_id: 'transfer_shortfall_qty',
    inputs: [
      { role: 'projected_doh', node_id: projectedDoh.id },
      { role: 'norm_doh', node_id: destNorm.id },
      { role: 'avg_daily', node_id: destDemand.id },
    ],
    trust: subtreeTrust(shortfallLeaves),
  })

  // ── Source leaves ──
  const sourceDemand = buildRawLeaf(`${sourceEntity}:avg_daily_demand`, 'Source Avg Daily Demand', { source_file: 'forecast.csv' }, t.source_avg_daily)
  const sourceNorm = buildRawLeaf(`${sourceEntity}:norm_doh`, 'Source Norm DOH', { source_file: 'holding_norms.csv' }, t.source_norm_doh, 'days')
  const { node: sourceEff, leaves: sourceEffLeaves } = buildEffectiveStockNode(sourceEntity, 'Source', t.source_effective, t.sources_present)

  const sourceSurplusLeaves = [...sourceEffLeaves, sourceDemand, sourceNorm]
  const sourceSurplus = node({
    id: `${sourceEntity}:source_surplus`,
    label: 'Source Surplus',
    value: t.source_surplus,
    unit: 'units',
    formula_id: 'source_surplus',
    inputs: [
      { role: 'effective_stock', node_id: sourceEff.id },
      { role: 'avg_daily', node_id: sourceDemand.id },
      { role: 'norm_doh', node_id: sourceNorm.id },
    ],
    trust: subtreeTrust(sourceSurplusLeaves),
  })

  const minTransfer = buildMinTransferQtyLeaf(t.min_transfer_qty)

  // ── Explanation byproducts ──
  const allLeaves = [minTransfer, ...shortfallLeaves, ...sourceSurplusLeaves]
  const alternatives = brief?.alternatives ?? []
  const decision_path = brief
    ? [`chosen_source:${brief.inputs_snapshot.chosen_source ?? rec.source_node}`, `bound_by:${brief.binding_constraint}`, ...brief.drivers]
    : [`chosen_source:${rec.source_node}`]
  const counterfactual = {
    if_no_action: {
      description: `${rec.dest_node_name || rec.dest_node} projected to ${round1(t.projected_doh)}d cover vs ${t.dest_norm_doh}d norm` +
        (t.shortfall_qty > 0 ? `; ${t.shortfall_qty}u short` : ''),
      severity: t.projected_doh < 1 ? 'critical' : 'high',
    },
  }
  // confidence: reuse the brief's already-capped value when present (never double-cap); else worst-leaf.
  const confidence = rec.confidence ?? minChildConfidence(allLeaves)

  const root = node({
    id: `${destEntity}:transfer_qty`,
    label: 'Transfer Qty',
    value: rec.transfer_qty,                 // engine output, passed through — never recomputed
    unit: 'units',
    formula_id: 'transfer_qty',
    inputs: [
      { role: 'min_transfer_qty', node_id: minTransfer.id },
      { role: 'shortfall_qty', node_id: shortfall.id },
      { role: 'source_surplus', node_id: sourceSurplus.id },
    ],
    alternatives,
    decision_path,
    counterfactual,
    trust: {
      freshness: 'unknown',
      completeness: 'derived',
      anomaly_flags: aggregateAnomalyFlags(allLeaves),
      confidence,
    },
  })

  const nodes: Record<string, ValueNode> = {}
  ;[
    root, minTransfer, shortfall, projectedDoh, destEff, ...destEffLeaves, destDemand, destNorm, destLeadTime,
    sourceSurplus, sourceEff, ...sourceEffLeaves, sourceDemand, sourceNorm,
  ].forEach(n => { nodes[n.id] = n })
  return { root, nodes, degraded: false }   // trace-backed: full intermediate chain
}

/**
 * Full transfer tree. New runs carry a Chunk-1 engine_trace → real intermediate drill-down
 * (buildRealTransferTree). Trace-less legacy recs fall back to the flat 4-leaf tree below — still
 * value-preserving at the root, just without the intermediate chain.
 */
export function buildPoDecisionTree(ctx: PoDecisionNodeContext): PoDecisionTree {
  if (ctx.rec.engine_trace) return buildRealTransferTree(ctx)
  return buildFlatTransferTree(ctx)
}

/**
 * Legacy FLAT transfer tree — root (value === rec.transfer_qty) over the 4 raw leaves, no real
 * intermediate chain. Used only for trace-less recs (persisted before the Chunk-1 engine_trace).
 */
function buildFlatTransferTree(ctx: PoDecisionNodeContext): PoDecisionTree {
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
      ctx.destAnomalyFlags,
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
  return { root, nodes, degraded: true }   // flat fallback: trace-less legacy rec, no intermediate chain
}

/** Transfer decision node (root); value === rec.transfer_qty. */
export function buildPoDecisionNode(ctx: PoDecisionNodeContext): ValueNode {
  return buildPoDecisionTree(ctx).root
}

// ── B. Buy-side (raise_po) decision node ─────────────────────────────────────

export interface RaisePoNodeContext {
  input: ActionInput
  action: ActionResult
  /** Entity for stable ids + the demand leaf; defaults are generic placeholders. */
  nodeId?: string
  sku?: string
  /** Persisted 4-leaf effective-stock decomposition (NodeState.effective_stock_breakdown). Its
   *  effective_stock MUST equal input.effectiveStock (the value planAction used). Absent on legacy
   *  NodeStates → falls back to a single effective leaf so value-preservation still holds. */
  effective?: EffectiveStockTrace
  /** Which optional effective-stock source files were present (NodeState.sources_present); honest leaves. */
  sourcesPresent?: SourcePresence
  prov?: {
    onHand?: InputProvenance
    onOrder?: InputProvenance
    demand?: InputProvenance
    normDays?: InputProvenance
  }
  destDataQualityFlag?: DataQualityFlagType
  destOutlierCtx?: ForecastOutlierContext
  /** Persisted demand anomaly_flags (Step 3) for the buy-side (node,sku) demand leaf — used verbatim. */
  destAnomalyFlags?: AnomalyFlag[]
}

/**
 * Full buy-side Raise-PO tree (X-Ray Chunk 4) — value === action.qty, drilling the real chain:
 *
 *   raise_po_qty = max(0, order_up_to_level − effective_stock − open_po_qty)
 *    ├─ order_up_to_level = min((norm_days + review_freq_days) × avg_daily, 2 × norm_units)
 *    │   ├─ Norm Days          (holding_norms.csv)
 *    │   ├─ Review Period      (config)
 *    │   ├─ Avg Daily Demand   (forecast.csv)
 *    │   └─ norm_units = norm_doh × avg_daily   (derived → Norm Days + Avg Daily Demand)
 *    ├─ Effective Stock        (4 leaves: on_hand + in_transit + scheduled_po_inbound + returns)
 *    └─ open_po_qty            (open-status PO from the unified ledger; subtracted ONCE)
 *
 * order_up_to_level / norm_units recompute via the SAME metrics calls planAction used, so they cannot
 * drift; the effective node's leaves sum to input.effectiveStock by construction.
 */
export function buildRaisePoTree(ctx: RaisePoNodeContext): PoDecisionTree {
  const { input, action } = ctx
  if (action.action !== 'raise_po') {
    throw new Error(`buildRaisePoTree expects a raise_po action, got "${action.action}"`)
  }
  const nodeId = ctx.nodeId ?? 'node'
  const sku = ctx.sku ?? 'sku'
  const entity = `${nodeId}@${sku}`

  // ── Leaves for the order-up-to sub-tree ──
  const reviewPeriod = reId(buildReviewPeriodLeaf(input.reviewFreqDays), `${entity}:review_freq_days`)
  const demand = reId(
    buildForecastLeaf(
      nodeId, sku,
      ctx.prov?.demand ?? { source_file: 'forecast.csv' },
      input.avgDailyDemand,
      ctx.destDataQualityFlag,
      ctx.destOutlierCtx,
      ctx.destAnomalyFlags,
    ),
    `${entity}:avg_daily_demand`,
  )
  const normDays = buildRawLeaf(`${entity}:norm_doh`, 'Norm Days', ctx.prov?.normDays ?? { source_file: 'holding_norms.csv' }, input.normDoh, 'days')

  // norm_units = norm_doh × avg_daily — derived (same metrics call), referenced by order_up_to_level's cap.
  const normUnitsNode = node({
    id: `${entity}:norm_units`,
    label: 'Norm Units',
    value: normUnits(input.normDoh, input.avgDailyDemand),
    unit: 'units',
    formula_id: 'norm_units',
    inputs: [
      { role: 'norm_doh', node_id: normDays.id },
      { role: 'avg_daily', node_id: demand.id },
    ],
    trust: subtreeTrust([normDays, demand]),
  })

  // S — recomputed via the SAME orderUpToLevel call planAction used, so it cannot drift.
  const sNode = node({
    id: `${entity}:order_up_to_level`,
    label: 'Order-Up-To Level',
    value: orderUpToLevel(input.normDoh, input.reviewFreqDays, input.avgDailyDemand),
    unit: 'units',
    formula_id: 'order_up_to_level',
    inputs: [
      { role: 'norm_days', node_id: normDays.id },
      { role: 'review_freq_days', node_id: reviewPeriod.id },
      { role: 'avg_daily', node_id: demand.id },
      { role: 'norm_units', node_id: normUnitsNode.id },
    ],
    trust: subtreeTrust([normDays, reviewPeriod, demand]),
  })

  // ── Effective stock: 4-leaf decomposition (sums to input.effectiveStock) when persisted; else a
  //    single value-preserving leaf for legacy NodeStates without a breakdown. ──
  let effNode: ValueNode
  let effLeaves: ValueNode[]
  if (ctx.effective) {
    const built = buildEffectiveStockNode(entity, '', ctx.effective, ctx.sourcesPresent)
    effNode = built.node
    effLeaves = built.leaves
  } else {
    const single = reId(
      buildOnHandLeaf(ctx.prov?.onHand ?? { source_file: 'inventory.csv' }, input.effectiveStock),
      `${entity}:effective_stock`,
    )
    effNode = single
    effLeaves = [single]
  }

  // open_po_qty — open-status POs from the unified ledger; subtracted ONCE (confirmed inbound already
  // sits inside effective_stock, so a PO is never double-counted).
  const openPoQty = reId(
    buildOnOrderLeaf(ctx.prov?.onOrder ?? { source_file: 'purchase_orders.csv' }, input.openPoQty),
    `${entity}:open_po_qty`,
  )

  const orderUpToLeaves = [normDays, reviewPeriod, demand]
  const allLeaves = [...orderUpToLeaves, ...effLeaves, openPoQty]
  const inputs: ValueNodeRef[] = [
    { role: 'order_up_to_level', node_id: sNode.id },
    { role: 'effective_stock', node_id: effNode.id },
    { role: 'open_po_qty', node_id: openPoQty.id },
  ]

  // Buy-side has no DecisionBrief, so confidence is leaf-derived (worst-leaf), not re-capped.
  const root = node({
    id: `${entity}:raise_po`,
    label: 'Raise PO Qty',
    value: action.qty, // engine output (planAction), passed through — never recomputed
    unit: 'units',
    formula_id: 'raise_po_qty',
    inputs,
    decision_path: [
      `band:${input.band}`,
      `national_sufficient:${input.nationalSufficient}`,
      `viable_transfer:${input.viableTransfer}`,
      `action:raise_po`,
    ],
    trust: {
      freshness: 'unknown',
      completeness: 'derived',
      anomaly_flags: aggregateAnomalyFlags(allLeaves),
      confidence: minChildConfidence(allLeaves),
    },
  })

  const nodes: Record<string, ValueNode> = {}
  ;[root, sNode, normUnitsNode, normDays, reviewPeriod, demand, effNode, ...effLeaves, openPoQty]
    .forEach(n => { nodes[n.id] = n })
  // Degraded when there is no persisted 4-leaf breakdown → the effective node is a single value-preserving
  // leaf rather than the full on_hand/in_transit/scheduled/returns decomposition.
  return { root, nodes, degraded: !ctx.effective }
}

/** Buy-side raise_po decision node (root); value === action.qty. */
export function buildRaisePoNode(ctx: RaisePoNodeContext): ValueNode {
  return buildRaisePoTree(ctx).root
}
