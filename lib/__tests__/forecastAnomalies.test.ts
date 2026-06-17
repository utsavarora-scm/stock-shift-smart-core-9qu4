import {
  buildForecastOutlierContext, detectForecastOutlier,
  OUTLIER_RATIO_THRESHOLD, OUTLIER_MIN_ACTUAL_PERIODS,
} from '../forecastAnomalies'
import type { ParsedInputs, PlanningInputV2 } from '../types'

function makeInputs(forecastQty: number, nodeId = 'W1', sku = 'SKU-A'): ParsedInputs {
  return {
    clusters: [],
    inventory: [],
    norms: [],
    forecast: [{ node_id: nodeId, sku, date: '2026-01-01', forecast_qty: String(forecastQty) }],
    leadTimes: [],
  }
}

function makePlanning(actuals: Array<{ node_id: string; sku: string; date: string; actual_qty: number }>): PlanningInputV2 {
  return {
    scheduled_pos: [], in_transit_transfers: [], adjustment_assumptions: [],
    sku_economics: [], warehouse_capacity: [], category_mix_constraints: [],
    lane_overrides: [], sku_master: [], safety_stock: [], open_pos: [],
    actuals,
    data_quality_flags: [], validation_issues: [],
  }
}

function actualsForNode(nodeId: string, sku: string, dailyQty: number, periods: number) {
  return Array.from({ length: periods }, (_, i) => ({
    node_id: nodeId, sku, date: `2026-01-${String(i + 1).padStart(2, '0')}`, actual_qty: dailyQty,
  }))
}

describe('detectForecastOutlier — actuals baseline', () => {
  it('returns outlier flag when forecast is 3× trailing actual (above threshold)', () => {
    const inputs = makeInputs(0) // forecast not used for trailing-actual path
    const planning = makePlanning(actualsForNode('W1', 'SKU-A', 10, OUTLIER_MIN_ACTUAL_PERIODS))
    const ctx = buildForecastOutlierContext(inputs, planning)
    const flag = detectForecastOutlier('W1', 'SKU-A', 30, ctx) // 30 / 10 = 3× > 2.0
    expect(flag).not.toBeNull()
    expect(flag!.kind).toBe('outlier')
  })

  it('returns null when forecast is within threshold (1.5× trailing actual)', () => {
    const inputs = makeInputs(0)
    const planning = makePlanning(actualsForNode('W1', 'SKU-A', 20, OUTLIER_MIN_ACTUAL_PERIODS))
    const ctx = buildForecastOutlierContext(inputs, planning)
    const flag = detectForecastOutlier('W1', 'SKU-A', 30, ctx) // 30 / 20 = 1.5× < 2.0
    expect(flag).toBeNull()
  })

  it('sets severity "warn" when backed by actuals', () => {
    const inputs = makeInputs(0)
    const planning = makePlanning(actualsForNode('W1', 'SKU-A', 5, OUTLIER_MIN_ACTUAL_PERIODS))
    const ctx = buildForecastOutlierContext(inputs, planning)
    const flag = detectForecastOutlier('W1', 'SKU-A', 50, ctx)
    expect(flag?.severity).toBe('warn')
  })

  it('returns null when actuals period count is below OUTLIER_MIN_ACTUAL_PERIODS', () => {
    const inputs = makeInputs(0)
    const planning = makePlanning(actualsForNode('W1', 'SKU-A', 5, OUTLIER_MIN_ACTUAL_PERIODS - 1))
    const ctx = buildForecastOutlierContext(inputs, planning)
    // Even though forecast would be 10× the actual, too few periods → falls back to peer
    // With no peer forecast data, should return null
    const ctx2 = buildForecastOutlierContext(makeInputs(0), planning)
    const flag = detectForecastOutlier('W1', 'SKU-A', 50, ctx2)
    // trailingActual not populated for W1/SKU-A (too few periods), peerAvgForecast has no data → null
    expect(flag).toBeNull()
  })
})

describe('detectForecastOutlier — peer fallback', () => {
  it('returns outlier with severity "info" when no actuals but forecast > 2× peer avg', () => {
    // 3 nodes for SKU-B, peer avg = (10+10+10)/1 day / 3 nodes = 10/day
    const inputs: ParsedInputs = {
      clusters: [], inventory: [], norms: [],
      forecast: [
        { node_id: 'W1', sku: 'SKU-B', date: '2026-01-01', forecast_qty: '10' },
        { node_id: 'W2', sku: 'SKU-B', date: '2026-01-01', forecast_qty: '10' },
        { node_id: 'W3', sku: 'SKU-B', date: '2026-01-01', forecast_qty: '10' },
      ],
      leadTimes: [],
    }
    const planning = makePlanning([]) // no actuals
    const ctx = buildForecastOutlierContext(inputs, planning)
    const flag = detectForecastOutlier('W1', 'SKU-B', 30, ctx) // 30 > peer 10 = 3×
    expect(flag).not.toBeNull()
    expect(flag!.severity).toBe('info')
  })
})

describe('buildForecastOutlierContext', () => {
  it('trailingActual contains correct avg/day for a node-sku with enough periods', () => {
    const inputs = makeInputs(0)
    const planning = makePlanning(actualsForNode('W1', 'SKU-A', 20, OUTLIER_MIN_ACTUAL_PERIODS))
    const ctx = buildForecastOutlierContext(inputs, planning)
    expect(ctx.trailingActual.get('W1__SKU-A')).toBe(20)
  })

  it('peerAvgForecast computed correctly when no actuals', () => {
    // 2 nodes, 1 forecast day each, 40 units total → peer avg = 40/1/2 = 20/day
    const inputs: ParsedInputs = {
      clusters: [], inventory: [], norms: [],
      forecast: [
        { node_id: 'W1', sku: 'SKU-C', date: '2026-01-01', forecast_qty: '30' },
        { node_id: 'W2', sku: 'SKU-C', date: '2026-01-01', forecast_qty: '10' },
      ],
      leadTimes: [],
    }
    const ctx = buildForecastOutlierContext(inputs, makePlanning([]))
    expect(ctx.peerAvgForecast.get('SKU-C')).toBe(20)
  })
})
