/**
 * Tests for buildRow (via computeForecastAccuracy internals) — documents the abs_error vs
 * net_error distinction that caused user confusion (Issue 7).
 *
 * Key insight: abs_error = Σ|actual_t − forecast_t| across all node-date pairs.
 * It can be LARGE even when net_error ≈ 0 because daily errors that overshoot-then-undershoot
 * don't cancel in the absolute-value sum (which is exactly what WMAPE needs).
 *
 * net_error = actual_qty − forecast_qty (signed net total). This is the number you'd expect
 * to see when looking at aggregate totals: forecast=1800, actual=1806 → net_error=+6.
 */

// buildRow is not exported — test via the exported computeForecastAccuracy function
// by constructing minimal ParsedInputs + PlanningInputV2 fixtures.

import { computeForecastAccuracy } from '../forecastAccuracy'
import type { ParsedInputs, PlanningInputV2 } from '../types'

function makeInputs(pairs: Array<{ forecast: number; actual: number }>): { inputs: ParsedInputs; planning: PlanningInputV2 } {
  const inputs: ParsedInputs = {
    clusters: [{ node_id: 'N1', node_name: 'Node 1', node_type: 'forward', cluster_id: 'C1', zone: 'Zone1' }],
    inventory: [],
    norms: [],
    forecast: pairs.map((p, i) => ({ node_id: 'N1', sku: 'SKU-A', date: `2026-01-0${i + 1}`, forecast_qty: String(p.forecast) })),
    leadTimes: [],
  }
  const planning: PlanningInputV2 = {
    actuals: pairs.map((p, i) => ({ node_id: 'N1', sku: 'SKU-A', date: `2026-01-0${i + 1}`, actual_qty: p.actual })),
    safety_stock: [], open_pos: [], sku_economics: [], lane_overrides: [], warehouse_capacity: [],
    sku_master: [], in_transit_transfers: [], adjustment_assumptions: [], scheduled_pos: [],
    category_mix_constraints: [], data_quality_flags: [], validation_issues: [],
  }
  return { inputs, planning }
}

describe('forecastAccuracy buildRow — net_error vs abs_error', () => {
  it('single pair: net_error = actual − forecast, abs_error = |actual − forecast|', () => {
    const { inputs, planning } = makeInputs([{ forecast: 1800, actual: 1806 }])
    const result = computeForecastAccuracy(inputs, planning)
    const row = result.by_sku[0]
    expect(row.forecast_qty).toBe(1800)
    expect(row.actual_qty).toBe(1806)
    expect(row.net_error).toBe(6)
    expect(row.abs_error).toBe(6)
    expect(row.wmape_pct).toBeCloseTo(0.3, 1)
    expect(row.bias_pct).toBeCloseTo(-0.3, 1)
  })

  it('multi-day: net_error ≈ 0, abs_error LARGE when daily errors cancel', () => {
    // Day 1: over by 100, Day 2: under by 100 → net=0, but abs=200
    const { inputs, planning } = makeInputs([{ forecast: 200, actual: 100 }, { forecast: 0, actual: 100 }])
    const result = computeForecastAccuracy(inputs, planning)
    const row = result.by_sku[0]
    expect(row.net_error).toBe(0)    // totals cancel
    expect(row.abs_error).toBe(200)  // daily errors do NOT cancel
    expect(row.wmape_pct).toBe(100)  // 200/200×100
    expect(row.bias_pct).toBe(0)     // balanced
  })

  it('over-forecast → negative net_error (more forecasted than sold), positive bias', () => {
    const { inputs, planning } = makeInputs([{ forecast: 110, actual: 100 }])
    const result = computeForecastAccuracy(inputs, planning)
    const row = result.by_sku[0]
    expect(row.net_error).toBe(-10)  // actual(100) - forecast(110) = -10
    expect(row.bias_pct).toBeCloseTo(10, 1)
  })

  it('abs_error ≠ net_error when daily errors partially cancel', () => {
    // Over by 10 day 1, under by 10 day 2 → net=0 but abs=20
    const { inputs, planning } = makeInputs([{ forecast: 110, actual: 100 }, { forecast: 90, actual: 100 }])
    const result = computeForecastAccuracy(inputs, planning)
    const row = result.by_sku[0]
    expect(row.abs_error).toBe(20)
    expect(row.net_error).toBe(0)
  })
})
