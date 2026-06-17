import {
  buildForecastLeaf, buildLeadTimeLeaf, buildOnHandLeaf,
  buildSafetyStockLeaf, buildOnOrderLeaf, buildReviewPeriodLeaf,
} from '../planningLeaves'
import { buildForecastOutlierContext } from '../forecastAnomalies'
import { FLAGGED_CONFIDENCE_CAP } from '../metrics'
import { OUTLIER_MIN_ACTUAL_PERIODS } from '../forecastAnomalies'
import type { InputProvenance, ParsedInputs, PlanningInputV2 } from '../types'

const prov: InputProvenance = { source_file: 'inventory.csv', row: 2 }
const forecastProv: InputProvenance = { source_file: 'forecast.csv', row: 2 }

function emptyPlanning(): PlanningInputV2 {
  return {
    scheduled_pos: [], in_transit_transfers: [], adjustment_assumptions: [],
    sku_economics: [], warehouse_capacity: [], category_mix_constraints: [],
    lane_overrides: [], sku_master: [], safety_stock: [], open_pos: [],
    actuals: [], data_quality_flags: [], validation_issues: [],
  }
}

// ── Value-preservation (4 tests) ───────────────────────────────────────────

describe('value-preservation', () => {
  it('buildForecastLeaf preserves avgDailyDemand value exactly', () => {
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 40.5)
    expect(leaf.value).toBe(40.5)
  })

  it('buildLeadTimeLeaf preserves leadTimeDays value exactly', () => {
    const leaf = buildLeadTimeLeaf(prov, 3)
    expect(leaf.value).toBe(3)
  })

  it('buildOnHandLeaf preserves currentStock value exactly', () => {
    const leaf = buildOnHandLeaf(prov, 200)
    expect(leaf.value).toBe(200)
  })

  it('buildSafetyStockLeaf preserves ssDays value exactly', () => {
    const leaf = buildSafetyStockLeaf(prov, 5)
    expect(leaf.value).toBe(5)
  })
})

// ── Completeness (2 tests) ─────────────────────────────────────────────────

describe('completeness signals', () => {
  it('buildLeadTimeLeaf with isDefault=true → trust.completeness = "defaulted"', () => {
    const leaf = buildLeadTimeLeaf(prov, 1, true)
    expect(leaf.trust.completeness).toBe('defaulted')
  })

  it('buildLeadTimeLeaf without isDefault → trust.completeness = "real"', () => {
    const leaf = buildLeadTimeLeaf(prov, 3, false)
    expect(leaf.trust.completeness).toBe('real')
  })
})

// ── Anomaly flags (3 tests) ────────────────────────────────────────────────

describe('anomaly flags', () => {
  it('buildForecastLeaf with lost_sales_suspected → one missing_window flag', () => {
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 40, 'lost_sales_suspected')
    expect(leaf.trust.anomaly_flags).toHaveLength(1)
    expect(leaf.trust.anomaly_flags[0].kind).toBe('missing_window')
  })

  it('buildSafetyStockLeaf with isDefault=true → default_used flag', () => {
    const leaf = buildSafetyStockLeaf(prov, 5, true)
    const flag = leaf.trust.anomaly_flags.find(f => f.kind === 'default_used')
    expect(flag).toBeDefined()
  })

  it('buildForecastLeaf without dqFlag → no anomaly flags', () => {
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 40)
    expect(leaf.trust.anomaly_flags).toHaveLength(0)
  })
})

// ── Freshness invariant ────────────────────────────────────────────────────

describe('freshness invariant', () => {
  it('buildForecastLeaf always has trust.freshness = "unknown"', () => {
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 40)
    expect(leaf.trust.freshness).toBe('unknown')
  })
})

// ── Review period leaf ────────────────────────────────────────────────────

describe('buildReviewPeriodLeaf', () => {
  it('isDefault=true → trust.completeness = "defaulted"', () => {
    const leaf = buildReviewPeriodLeaf(7, true)
    expect(leaf.trust.completeness).toBe('defaulted')
  })
})

// ── Outlier wiring through buildForecastLeaf ──────────────────────────────

describe('outlier detector integration', () => {
  function makeCtx(dailyActual: number) {
    const inputs: ParsedInputs = { clusters: [], inventory: [], norms: [], forecast: [], leadTimes: [] }
    const actuals = Array.from({ length: OUTLIER_MIN_ACTUAL_PERIODS }, (_, i) => ({
      node_id: 'W1', sku: 'SKU-A',
      date: `2026-01-${String(i + 1).padStart(2, '0')}`,
      actual_qty: dailyActual,
    }))
    const planning = { ...emptyPlanning(), actuals }
    return buildForecastOutlierContext(inputs, planning)
  }

  it('outlier flag fires when forecast is 4× trailing actual', () => {
    const ctx = makeCtx(20)
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 80, undefined, ctx)
    const outlierFlag = leaf.trust.anomaly_flags.find(f => f.kind === 'outlier')
    expect(outlierFlag).toBeDefined()
  })

  it('no outlier flag when forecast is 1.3× trailing actual', () => {
    const ctx = makeCtx(60)
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 80, undefined, ctx)
    const outlierFlag = leaf.trust.anomaly_flags.find(f => f.kind === 'outlier')
    expect(outlierFlag).toBeUndefined()
  })
})

// ── Confidence cap on block flag ──────────────────────────────────────────

describe('confidence cap', () => {
  it('trust.confidence ≤ FLAGGED_CONFIDENCE_CAP when missing_soh_window (block) flag present', () => {
    const leaf = buildForecastLeaf('W1', 'SKU-A', forecastProv, 40, 'missing_soh_window')
    expect(leaf.trust.confidence).toBeLessThanOrEqual(FLAGGED_CONFIDENCE_CAP)
  })
})

// ── No formula on leaves ──────────────────────────────────────────────────

describe('leaf structural contract', () => {
  it('all leaf builders produce nodes with no formula_id and no inputs[]', () => {
    const leaves = [
      buildForecastLeaf('W1', 'SKU-A', forecastProv, 10),
      buildLeadTimeLeaf(prov, 2),
      buildOnHandLeaf(prov, 100),
      buildSafetyStockLeaf(prov, 3),
      buildOnOrderLeaf(prov, 50),
      buildReviewPeriodLeaf(7),
    ]
    for (const leaf of leaves) {
      expect(leaf.formula_id).toBeUndefined()
      expect(leaf.inputs).toBeUndefined()
    }
  })
})
