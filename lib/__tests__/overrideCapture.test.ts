import { buildDispositionRecord } from '../overrideCapture'
import { OVERRIDE_REASON_CODES, OverrideReasonCode } from '../overrideReasons'
import type { InputCorrection } from '../types'

const base = {
  run_id: 'run-1',
  recommendation_id: 'rec-1',
  sku: 'SKU-123',
  node: 'LKO',
  system_value: 320,
}

describe('buildDispositionRecord — valid dispositions', () => {
  it('builds a plain approve (no reason_code), preserves system_value, no recomputed_value', () => {
    const rec = buildDispositionRecord({ ...base, disposition: 'approved' })
    expect(rec.disposition).toBe('approved')
    expect(rec.system_value).toBe(320)
    expect(rec.reason_code).toBeUndefined()
    expect(rec.recomputed_value).toBeUndefined()
    expect(rec.disposed_at).toBeDefined()
  })

  it('builds an override with override_value and a valid reason_code', () => {
    const rec = buildDispositionRecord({
      ...base, disposition: 'overridden', override_value: 0, reason_code: 'forecast_too_high',
    })
    expect(rec.disposition).toBe('overridden')
    expect(rec.override_value).toBe(0)
    expect(rec.reason_code).toBe('forecast_too_high')
  })

  it('builds a drop with a reason_code', () => {
    const rec = buildDispositionRecord({ ...base, disposition: 'dropped', reason_code: 'business_judgment' })
    expect(rec.disposition).toBe('dropped')
    expect(rec.reason_code).toBe('business_judgment')
  })
})

describe('buildDispositionRecord — validation', () => {
  it("rejects 'overridden' without override_value", () => {
    expect(() => buildDispositionRecord({ ...base, disposition: 'overridden' })).toThrow(/override_value/)
  })

  it("rejects 'dropped' without a reason_code", () => {
    expect(() => buildDispositionRecord({ ...base, disposition: 'dropped' })).toThrow(/reason_code/)
  })

  it('rejects an unknown reason_code', () => {
    expect(() =>
      buildDispositionRecord({ ...base, disposition: 'approved', reason_code: 'made_up_code' as OverrideReasonCode }),
    ).toThrow(/reason_code/)
  })
})

describe('buildDispositionRecord — no recompute', () => {
  it('preserves system_value verbatim and stores recomputed_value only when passed', () => {
    const without = buildDispositionRecord({ ...base, disposition: 'approved' })
    expect(without.recomputed_value).toBeUndefined()

    const withVal = buildDispositionRecord({
      ...base, disposition: 'overridden', override_value: 12, reason_code: 'forecast_too_high', recomputed_value: 0,
    })
    expect(withVal.system_value).toBe(320)
    expect(withVal.recomputed_value).toBe(0)
  })
})

describe('buildDispositionRecord — input corrections', () => {
  it('round-trips a correction with a real Step-3 leaf id', () => {
    const correction: InputCorrection = {
      leaf_id: 'LKO@SKU-123:avg_daily_demand',
      role: 'avg_daily_demand',
      old_value: 40,
      new_value: 12.7,
      source: 'trailing_avg',
    }
    const rec = buildDispositionRecord({
      ...base, disposition: 'overridden', override_value: 0, reason_code: 'forecast_too_high',
      input_corrections: [correction],
    })
    expect(rec.input_corrections).toHaveLength(1)
    expect(rec.input_corrections![0]).toEqual(correction)
  })

  it('rejects a malformed leaf_id', () => {
    expect(() =>
      buildDispositionRecord({
        ...base, disposition: 'overridden', override_value: 0, reason_code: 'forecast_too_high',
        input_corrections: [{ leaf_id: 'not-a-leaf-id', role: 'avg_daily_demand', old_value: 40, new_value: 12.7 }],
      }),
    ).toThrow(/leaf_id/)
  })

  it('does not mutate the caller input array', () => {
    const corrections: InputCorrection[] = [
      { leaf_id: 'LKO@SKU-123:lead_time_days', role: 'lead_time_days', old_value: 5, new_value: 2 },
    ]
    const rec = buildDispositionRecord({
      ...base, disposition: 'overridden', override_value: 100, reason_code: 'lead_time_wrong',
      input_corrections: corrections,
    })
    expect(rec.input_corrections).not.toBe(corrections)
    expect(rec.input_corrections![0]).not.toBe(corrections[0])
    expect(rec.input_corrections![0]).toEqual(corrections[0])
  })
})

describe('OVERRIDE_REASON_CODES — taxonomy completeness', () => {
  const codes: OverrideReasonCode[] = [
    'forecast_too_high', 'forecast_too_low', 'on_hand_inaccurate', 'lead_time_wrong',
    'safety_stock_wrong', 'on_order_mismatch', 'business_judgment', 'capacity_constraint',
    'downstream_signal', 'other',
  ]

  it('has an entry with non-empty label + description for every code in the union', () => {
    for (const code of codes) {
      const def = OVERRIDE_REASON_CODES[code]
      expect(def).toBeDefined()
      expect(def.code).toBe(code)
      expect(def.label.length).toBeGreaterThan(0)
      expect(def.description.length).toBeGreaterThan(0)
    }
  })

  it('has no extra entries beyond the declared union', () => {
    expect(Object.keys(OVERRIDE_REASON_CODES).sort()).toEqual([...codes].sort())
  })
})
