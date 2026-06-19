/**
 * Step 3 (X-Ray 5B) — light up anomaly flags on live run data.
 *
 * `demandAnomalyFlags` is the SINGLE composition of the demand-leaf trust flags (censored-demand from
 * detectDataQualityFlags + fat-finger from detectForecastOutlier). buildForecastLeaf uses it at
 * tree-build time; `stampDemandAnomalies` uses it at GENERATION time to persist a compact summary onto
 * each rec / NodeState so the flags survive reload and are readable on the main rows (STEP 4 marker) —
 * not only inside the panel. Because the persisted flags equal what the leaf would compute live (same
 * avg-daily, same detectors), feeding them back as the leaf's override can never drift.
 */

import type { AnomalyFlag, DataQualityFlagType, NodeStateRow, ParsedInputs, PlanningInputV2, Recommendation } from './types'
import { anomalyScan } from './valueNode'
import { buildForecastOutlierContext, detectForecastOutlier, type ForecastOutlierContext } from './forecastAnomalies'

/**
 * The demand leaf's anomaly flags = censored-demand (DataQualityFlagType → AnomalyFlag) plus, when an
 * outlier context is supplied, the cross-sectional/trailing fat-finger flag. The one place this is
 * composed; everything else (the leaf builder, the generation stamper) calls through here.
 */
export function demandAnomalyFlags(
  nodeId: string, sku: string, avgDaily: number,
  dqFlag?: DataQualityFlagType, outlierCtx?: ForecastOutlierContext,
): AnomalyFlag[] {
  const flags: AnomalyFlag[] = [...anomalyScan(dqFlag, dqFlag)]
  if (outlierCtx) {
    const outlier = detectForecastOutlier(nodeId, sku, avgDaily, outlierCtx)
    if (outlier) flags.push(outlier)
  }
  return flags
}

/**
 * Generation-side: stamp `anomaly_flags` onto each rec (its destination demand) and NodeState (its own
 * demand), computed ONCE here from the run's data-quality flags + forecast-outlier context. Mutates in
 * place; only non-empty summaries are attached (a clean leaf carries no field).
 */
export function stampDemandAnomalies(
  recs: Recommendation[], nodeStates: NodeStateRow[], inputs: ParsedInputs, planning: PlanningInputV2,
): void {
  const outlierCtx = buildForecastOutlierContext(inputs, planning)
  const dqByKey = new Map<string, DataQualityFlagType>(
    planning.data_quality_flags.map(f => [`${f.node_id}__${f.sku}`, f.flag_type]),
  )
  for (const r of recs) {
    const avg = r.engine_trace?.dest_avg_daily ?? r.dest_forecast_qty ?? 0
    const flags = demandAnomalyFlags(r.dest_node, r.sku, avg, dqByKey.get(`${r.dest_node}__${r.sku}`), outlierCtx)
    if (flags.length) r.anomaly_flags = flags
  }
  for (const n of nodeStates) {
    const flags = demandAnomalyFlags(n.node_id, n.sku, n.avg_daily_demand, dqByKey.get(`${n.node_id}__${n.sku}`), outlierCtx)
    if (flags.length) n.anomaly_flags = flags
  }
}
