import type { AnomalyFlag, ParsedInputs, PlanningInputV2 } from './types'

export const OUTLIER_RATIO_THRESHOLD = 2.0
export const OUTLIER_MIN_ACTUAL_PERIODS = 3

export interface ForecastOutlierContext {
  /** key: `${nodeId}__${sku}` → trailing average actual/day (only entries with ≥ OUTLIER_MIN_ACTUAL_PERIODS date-periods) */
  trailingActual: Map<string, number>
  /** key: sku → cross-sectional average forecast/day across all nodes (peer fallback) */
  peerAvgForecast: Map<string, number>
}

/**
 * Builds the context needed to detect forecast outliers.
 * Primary baseline: trailing average actual demand per (node, sku) from planning.actuals.
 * Fallback:         cross-sectional peer average forecast per sku from inputs.forecast.
 */
export function buildForecastOutlierContext(inputs: ParsedInputs, planning: PlanningInputV2): ForecastOutlierContext {
  // Primary: aggregate actuals per (node, sku)
  const actualTotal = new Map<string, number>()
  const actualDates = new Map<string, Set<string>>()
  for (const row of planning.actuals) {
    const k = `${row.node_id}__${row.sku}`
    actualTotal.set(k, (actualTotal.get(k) ?? 0) + row.actual_qty)
    if (!actualDates.has(k)) actualDates.set(k, new Set())
    actualDates.get(k)!.add(row.date)
  }
  const trailingActual = new Map<string, number>()
  for (const [k, total] of Array.from(actualTotal)) {
    const dateCount = actualDates.get(k)!.size
    if (dateCount >= OUTLIER_MIN_ACTUAL_PERIODS) {
      trailingActual.set(k, total / dateCount)
    }
  }

  // Fallback: cross-sectional forecast avg per sku
  const forecastTotal = new Map<string, number>()
  const forecastDates = new Map<string, Set<string>>()
  const forecastNodes = new Map<string, Set<string>>()
  for (const row of inputs.forecast) {
    const sku = row.sku
    forecastTotal.set(sku, (forecastTotal.get(sku) ?? 0) + parseFloat(row.forecast_qty || '0'))
    if (!forecastDates.has(sku)) forecastDates.set(sku, new Set())
    forecastDates.get(sku)!.add(row.date)
    if (!forecastNodes.has(sku)) forecastNodes.set(sku, new Set())
    forecastNodes.get(sku)!.add(row.node_id)
  }
  const peerAvgForecast = new Map<string, number>()
  for (const [sku, total] of Array.from(forecastTotal)) {
    const days = forecastDates.get(sku)!.size || 1
    const nodeCount = forecastNodes.get(sku)!.size || 1
    peerAvgForecast.set(sku, total / days / nodeCount)
  }

  return { trailingActual, peerAvgForecast }
}

/**
 * Detects whether avgDailyForecast is an outlier for (nodeId, sku).
 * Returns an AnomalyFlag if ratio > OUTLIER_RATIO_THRESHOLD, else null.
 * Severity 'warn' when backed by actuals (strong evidence); 'info' for peer fallback (weaker).
 * Neither is 'block' — an outlier alone does not hard-cap confidence.
 */
export function detectForecastOutlier(
  nodeId: string,
  sku: string,
  avgDailyForecast: number,
  ctx: ForecastOutlierContext,
): AnomalyFlag | null {
  const nodeSkuKey = `${nodeId}__${sku}`

  const trailingAvg = ctx.trailingActual.get(nodeSkuKey)
  if (trailingAvg !== undefined && trailingAvg > 0) {
    const ratio = avgDailyForecast / trailingAvg
    if (ratio > OUTLIER_RATIO_THRESHOLD) {
      return {
        kind: 'outlier',
        severity: 'warn',
        detail: `${ratio.toFixed(1)}× trailing avg (${trailingAvg.toFixed(1)}/day)`,
      }
    }
    return null
  }

  const peerAvg = ctx.peerAvgForecast.get(sku)
  if (peerAvg !== undefined && peerAvg > 0) {
    const ratio = avgDailyForecast / peerAvg
    if (ratio > OUTLIER_RATIO_THRESHOLD) {
      return {
        kind: 'outlier',
        severity: 'info',
        detail: `${ratio.toFixed(1)}× SKU peer avg (${peerAvg.toFixed(1)}/day); no actuals for stronger signal`,
      }
    }
  }

  return null
}
