import { projectedDoh } from '../metrics'
import { FORMULA_REGISTRY } from '../formulaRegistry'
import { FLAGGED_CONFIDENCE_CAP } from '../metrics'
import {
  node, leafNode, anomalyScan, freshnessOf, completenessOf, capConfidenceByFlags,
} from '../valueNode'
import type { InputProvenance } from '../types'

const baseProv: InputProvenance = { source_file: 'inventory.csv', row: 2 }
const baseTrust = { freshness: 'unknown' as const, completeness: 'real' as const, anomaly_flags: [], confidence: 0.8 }

describe('value-preservation invariant', () => {
  it('node() preserves value — equals the same projectedDoh() call the UI uses', () => {
    const v = projectedDoh(100, 10, 3)
    const n = node({
      id: 'W1@SKU-A:projected_doh', label: 'Projected DOH',
      value: v, unit: 'days',
      formula_id: 'projected_doh',
      trust: baseTrust,
    })
    expect(n.value).toBe(v)
  })

  it('leafNode() preserves value exactly', () => {
    const n = leafNode({ id: 'W1@SKU-A:current_stock', label: 'On Hand', value: 42, unit: 'units', provenance: baseProv, trust: baseTrust })
    expect(n.value).toBe(42)
  })
})

describe('freshnessOf', () => {
  it('always returns "unknown"', () => {
    expect(freshnessOf()).toBe('unknown')
  })
})

describe('completenessOf', () => {
  it('returns "unmapped" when prov is undefined', () => {
    expect(completenessOf(undefined)).toBe('unmapped')
  })

  it('returns "defaulted" when is_default=true', () => {
    expect(completenessOf({ source_file: 'config', is_default: true })).toBe('defaulted')
  })

  it('returns "real" for a normal CSV provenance', () => {
    expect(completenessOf({ source_file: 'inventory.csv', row: 2 })).toBe('real')
  })

  it('returns "derived" when semanticOverride="derived"', () => {
    expect(completenessOf({ source_file: 'inventory.csv', row: 2 }, 'derived')).toBe('derived')
  })
})

describe('anomalyScan', () => {
  it('maps lost_sales_suspected → missing_window/warn', () => {
    const flags = anomalyScan('lost_sales_suspected', 'detail')
    expect(flags).toHaveLength(1)
    expect(flags[0].kind).toBe('missing_window')
    expect(flags[0].severity).toBe('warn')
  })

  it('maps missing_soh_window → missing_window/block', () => {
    const flags = anomalyScan('missing_soh_window', 'detail')
    expect(flags[0].severity).toBe('block')
  })

  it('maps zero_demand_with_stock → config_suspect/info', () => {
    const flags = anomalyScan('zero_demand_with_stock', 'detail')
    expect(flags[0].kind).toBe('config_suspect')
    expect(flags[0].severity).toBe('info')
  })

  it('returns [] for undefined flagType', () => {
    expect(anomalyScan(undefined)).toHaveLength(0)
  })
})

describe('capConfidenceByFlags', () => {
  it('caps at FLAGGED_CONFIDENCE_CAP when a block flag is present', () => {
    const result = capConfidenceByFlags(0.8, [{ kind: 'missing_window', severity: 'block', detail: '' }])
    expect(result).toBe(FLAGGED_CONFIDENCE_CAP)
  })

  it('leaves confidence unchanged when no block flags', () => {
    const result = capConfidenceByFlags(0.8, [{ kind: 'default_used', severity: 'info', detail: '' }])
    expect(result).toBe(0.8)
  })
})

describe('FORMULA_REGISTRY', () => {
  it('projected_doh formula_human matches the canonical formula string', () => {
    expect(FORMULA_REGISTRY.projected_doh.formula_human).toBe('(stock − avg_daily × lead_time) / avg_daily')
  })

  it('node() resolves formula_human from FORMULA_REGISTRY when not provided', () => {
    const n = node({ id: 'W1@SKU-A:projected_doh', label: 'Projected DOH', value: 7, formula_id: 'projected_doh', trust: baseTrust })
    expect(n.formula_human).toBe('(stock − avg_daily × lead_time) / avg_daily')
  })
})
