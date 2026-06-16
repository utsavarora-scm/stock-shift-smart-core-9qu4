/**
 * Forecast accuracy (PRD §7.2/§7.7) — WMAPE & bias from forecast vs realized (actual) demand.
 *
 * Matches forecast to actuals at (node, sku, date) over the window PRESENT IN actuals.csv, then
 * rolls up to network WMAPE/bias plus worst-offenders breakdowns by zone, category, and SKU.
 * Pure, deterministic, no LLM. All accuracy math comes from lib/metrics.ts (PRD §7.9).
 */

import type {
  AccuracyBreakdownRow,
  ForecastAccuracyResult,
  ParsedInputs,
  PlanningInputV2,
} from './types'
import { wmape, bias } from './metrics'
import { buildSkuDimensionLookup } from './planningV2'

interface Pair { forecast: number; actual: number }

function buildRow(key: string, pairs: Pair[]): AccuracyBreakdownRow {
  let f = 0, a = 0, absErr = 0
  for (const p of pairs) { f += p.forecast; a += p.actual; absErr += Math.abs(p.actual - p.forecast) }
  return {
    key,
    forecast_qty: Math.round(f),
    actual_qty: Math.round(a),
    net_error: Math.round(a - f),
    abs_error: Math.round(absErr),
    wmape_pct: Math.round(wmape(pairs) * 10) / 10,
    bias_pct: Math.round(bias(pairs) * 10) / 10,
  }
}

const EMPTY: ForecastAccuracyResult = {
  wmape_pct: 0, bias_pct: 0, total_forecast_qty: 0, total_actual_qty: 0,
  matched_node_sku_count: 0, date_window: {}, by_zone: [], by_category: [], by_sku: [],
}

export function computeForecastAccuracy(inputs: ParsedInputs, planning: PlanningInputV2): ForecastAccuracyResult {
  const actuals = planning.actuals || []
  if (actuals.length === 0) return { ...EMPTY }

  // node → zone (same derivation as buildNodeMeta, sans tier).
  const nodeZone = new Map<string, string>()
  inputs.clusters.forEach(c => nodeZone.set(c.node_id, (c.zone || '').trim() || c.cluster_id || 'Unzoned'))
  const dimsFor = buildSkuDimensionLookup(planning)

  // Forecast at (node, sku, date).
  const fcMap = new Map<string, number>()
  inputs.forecast.forEach(f => { const k = `${f.node_id}__${f.sku}__${f.date}`; fcMap.set(k, (fcMap.get(k) || 0) + Number(f.forecast_qty || 0)) })

  // Actuals at (node, sku, date) — sum dupes; collect the matched window.
  const acMap = new Map<string, number>()
  const dates: string[] = []
  actuals.forEach(a => { const k = `${a.node_id}__${a.sku}__${a.date}`; acMap.set(k, (acMap.get(k) || 0) + a.actual_qty); dates.push(a.date) })

  const rows: Array<{ sku: string; zone: string; category: string; forecast: number; actual: number }> = []
  const nodeSkuSet = new Set<string>()
  acMap.forEach((actual, k) => {
    const [node, sku] = k.split('__')
    const forecast = fcMap.get(k) ?? 0
    rows.push({ sku, zone: nodeZone.get(node) || 'Unzoned', category: dimsFor(sku).category || 'Unmapped', forecast, actual })
    nodeSkuSet.add(`${node}__${sku}`)
  })

  const flat: Pair[] = rows.map(r => ({ forecast: r.forecast, actual: r.actual }))
  const totalF = flat.reduce((s, p) => s + p.forecast, 0)
  const totalA = flat.reduce((s, p) => s + p.actual, 0)

  const group = (keyFn: (r: typeof rows[number]) => string): AccuracyBreakdownRow[] => {
    const m = new Map<string, Pair[]>()
    rows.forEach(r => { const key = keyFn(r); if (!m.has(key)) m.set(key, []); m.get(key)!.push({ forecast: r.forecast, actual: r.actual }) })
    return Array.from(m.entries()).map(([key, ps]) => buildRow(key, ps)).sort((a, b) => b.abs_error - a.abs_error)
  }

  const sortedDates = dates.slice().sort()
  return {
    wmape_pct: Math.round(wmape(flat) * 10) / 10,
    bias_pct: Math.round(bias(flat) * 10) / 10,
    total_forecast_qty: Math.round(totalF),
    total_actual_qty: Math.round(totalA),
    matched_node_sku_count: nodeSkuSet.size,
    date_window: { start: sortedDates[0], end: sortedDates[sortedDates.length - 1] },
    by_zone: group(r => r.zone),
    by_category: group(r => r.category),
    by_sku: group(r => r.sku),
  }
}
