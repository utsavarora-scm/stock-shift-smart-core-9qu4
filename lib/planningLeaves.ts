import type { AnomalyFlag, DataQualityFlagType, InputProvenance, ValueNode } from './types'
import { capConfidenceByFlags, completenessOf, freshnessOf, leafNode } from './valueNode'
import { type ForecastOutlierContext } from './forecastAnomalies'
import { demandAnomalyFlags } from './anomalySummary'

/**
 * Single base confidence for every `real` raw-input leaf. With freshness = 'unknown' (no run-over-run
 * history yet) and no anomaly flag, there is no defensible basis for one CSV input to read more/less
 * trustworthy than another — differentiated per-source priors (the old 0.95/0.85/0.9) were arbitrary.
 * Trust differences must come from real signals (anomaly flags, completeness), not a hard-coded prior.
 */
export const LEAF_BASE_CONFIDENCE = 0.9

function buildTrust(prov: InputProvenance | undefined, flags: AnomalyFlag[], rawConfidence: number = LEAF_BASE_CONFIDENCE) {
  return {
    freshness: freshnessOf() as 'unknown',
    completeness: completenessOf(prov),
    anomaly_flags: flags,
    confidence: capConfidenceByFlags(rawConfidence, flags),
  }
}

/**
 * Forecast leaf — avg daily demand.
 * nodeId + sku needed to run the outlier detector.
 * dqFlag: from detectDataQualityFlags() for this (node,sku).
 * outlierCtx: from buildForecastOutlierContext() — if provided, the fat-finger signal fires.
 * overrideFlags: persisted anomaly_flags (Step 3) — when supplied, used verbatim instead of recomputing
 *   (the run already stamped them; this is the reload path, where outlierCtx is unavailable).
 */
export function buildForecastLeaf(
  nodeId: string,
  sku: string,
  prov: InputProvenance,
  avgDailyDemand: number,
  dqFlag?: DataQualityFlagType,
  outlierCtx?: ForecastOutlierContext,
  overrideFlags?: AnomalyFlag[],
): ValueNode {
  const flags: AnomalyFlag[] = overrideFlags ?? demandAnomalyFlags(nodeId, sku, avgDailyDemand, dqFlag, outlierCtx)
  return leafNode({
    id: `${nodeId}@${sku}:avg_daily_demand`,
    label: 'Avg Daily Demand',
    value: avgDailyDemand,
    unit: 'units',
    provenance: prov,
    trust: buildTrust(prov, flags),
  })
}

/** Lead-time leaf. isDefault=true when no lane data was uploaded for this source→dest pair. */
export function buildLeadTimeLeaf(prov: InputProvenance, leadTimeDays: number, isDefault?: boolean): ValueNode {
  const effectiveProv: InputProvenance = isDefault ? { ...prov, is_default: true } : prov
  const flags: AnomalyFlag[] = isDefault
    ? [{ kind: 'default_used', severity: 'info', detail: 'System default — no configured value uploaded' }]
    : []
  return leafNode({
    id: `${effectiveProv.source_file}:lead_time_days`,
    label: 'Lead Time',
    value: leadTimeDays,
    unit: 'days',
    provenance: effectiveProv,
    trust: buildTrust(effectiveProv, flags),
  })
}

/** On-hand leaf. prov.row populated from InventoryRow._row after parseCsv stamps it. */
export function buildOnHandLeaf(prov: InputProvenance, currentStock: number): ValueNode {
  return leafNode({
    id: `${prov.source_file}:current_stock`,
    label: 'On Hand',
    value: currentStock,
    unit: 'units',
    provenance: prov,
    trust: buildTrust(prov, []),
  })
}

/** Safety-stock leaf. isDefault=true when SS_FALLBACK_FRACTION was applied (no safety_stock.csv row). */
export function buildSafetyStockLeaf(prov: InputProvenance, ssDays: number, isDefault?: boolean): ValueNode {
  const effectiveProv: InputProvenance = isDefault ? { ...prov, is_default: true } : prov
  const flags: AnomalyFlag[] = isDefault
    ? [{ kind: 'default_used', severity: 'info', detail: 'System default — no configured value uploaded' }]
    : []
  return leafNode({
    id: `${effectiveProv.source_file}:safety_stock_days`,
    label: 'Safety Stock',
    value: ssDays,
    unit: 'days',
    provenance: effectiveProv,
    trust: buildTrust(effectiveProv, flags),
  })
}

/** On-order leaf (scheduled POs + in-transit qty combined). */
export function buildOnOrderLeaf(prov: InputProvenance, onOrderQty: number): ValueNode {
  return leafNode({
    id: `${prov.source_file}:on_order_qty`,
    label: 'On Order',
    value: onOrderQty,
    unit: 'units',
    provenance: prov,
    trust: buildTrust(prov, []),
  })
}

/**
 * Generic raw-input leaf (trust terminal) for a provenance-backed value that has no specialised
 * builder — the X-Ray transfer/raise-PO drill-down uses it for effective-stock components and norm
 * leaves so each one points at its own source file and carries an honest "Destination …"/"Source …"
 * label. value is passed through (value-preserving).
 *
 * isDefault=true marks a value that is 0 only because its source file was never uploaded (e.g. an
 * effective-stock inbound component with no in_transit/PO/adjustment file): completeness → 'defaulted'
 * plus a default_used flag, NOT a fabricated 'real'. No anomaly flags otherwise (5B adds those).
 */
export function buildRawLeaf(
  id: string, label: string, prov: InputProvenance, value: number, unit: string = 'units', isDefault?: boolean,
): ValueNode {
  const effectiveProv: InputProvenance = isDefault ? { ...prov, is_default: true } : prov
  const flags: AnomalyFlag[] = isDefault
    ? [{ kind: 'default_used', severity: 'info', detail: 'Defaulted to 0 — source file not uploaded' }]
    : []
  return leafNode({ id, label, value, unit, provenance: effectiveProv, trust: buildTrust(effectiveProv, flags) })
}

/**
 * Min-transfer-qty leaf — the clamp floor on a transfer (config constant, default 10), not a CSV row.
 * isDefault=true when the system default was used (no configured override).
 */
export function buildMinTransferQtyLeaf(minTransferQty: number, isDefault?: boolean): ValueNode {
  const prov: InputProvenance = isDefault
    ? { source_file: 'config', is_default: true }
    : { source_file: 'config' }
  const flags: AnomalyFlag[] = isDefault
    ? [{ kind: 'default_used', severity: 'info', detail: 'System default — no configured value uploaded' }]
    : []
  // prov is always defined ({source_file:'config'}), so completenessOf reads 'real' when configured
  // and 'defaulted' when is_default — never the 'unmapped' that an undefined prov would yield.
  return leafNode({
    id: 'config:min_transfer_qty',
    label: 'Min Transfer Qty',
    value: minTransferQty,
    unit: 'units',
    provenance: prov,
    trust: buildTrust(prov, flags),
  })
}

/**
 * Review-period leaf. A configuration constant, not a CSV row — but it still has provenance
 * ({source_file:'config'}), so completeness reads 'real' when configured and 'defaulted' when the
 * system default was used. (Previously it passed an undefined prov to completenessOf when not default,
 * which wrongly read 'unmapped' for a value that IS configured.)
 */
export function buildReviewPeriodLeaf(reviewFreqDays: number, isDefault?: boolean): ValueNode {
  const flags: AnomalyFlag[] = isDefault
    ? [{ kind: 'default_used', severity: 'info', detail: 'System default — no configured value uploaded' }]
    : []
  const prov: InputProvenance = isDefault ? { source_file: 'config', is_default: true } : { source_file: 'config' }
  return leafNode({
    id: 'config:review_freq_days',
    label: 'Review Period',
    value: reviewFreqDays,
    unit: 'days',
    provenance: prov,
    trust: buildTrust(prov, flags),
  })
}
