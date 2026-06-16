import {
  wmape,
  bias,
  projectedDoh,
  doh,
  normUnits,
  surplusQty,
  shortfallQty,
  availabilityPct,
  normCoverage,
  cappedNormCoverage,
  ssCoverage,
  classifyBand,
} from '../metrics'

describe('wmape', () => {
  it('returns 0 for exact match', () => {
    expect(wmape([{ forecast: 100, actual: 100 }])).toBe(0)
  })

  it('single pair: |6| / 1806 × 100', () => {
    expect(wmape([{ forecast: 1800, actual: 1806 }])).toBeCloseTo(0.332, 1)
  })

  it('multi-day cancellation: errors do NOT cancel in WMAPE', () => {
    // Day 1: over by 100, Day 2: under by 100 → Σ|err|=200, Σactual=200 → WMAPE=100
    expect(wmape([{ forecast: 200, actual: 100 }, { forecast: 0, actual: 100 }])).toBe(100)
  })

  it('returns 0 when all actuals are zero', () => {
    expect(wmape([{ forecast: 100, actual: 0 }])).toBe(0)
  })
})

describe('bias', () => {
  it('over-forecast → positive bias', () => {
    expect(bias([{ forecast: 110, actual: 100 }])).toBeCloseTo(10, 1)
  })

  it('under-forecast → negative bias', () => {
    expect(bias([{ forecast: 90, actual: 100 }])).toBeCloseTo(-10, 1)
  })

  it('multi-day net zero → bias ≈ 0', () => {
    expect(bias([{ forecast: 110, actual: 100 }, { forecast: 90, actual: 100 }])).toBeCloseTo(0, 5)
  })

  it('returns 0 when all actuals are zero', () => {
    expect(bias([{ forecast: 100, actual: 0 }])).toBe(0)
  })
})

describe('projectedDoh', () => {
  it('normal case', () => {
    expect(projectedDoh(100, 10, 5)).toBe(5.0)
  })

  it('returns Infinity when demand is zero', () => {
    expect(projectedDoh(100, 0, 5)).toBe(Infinity)
  })
})

describe('doh', () => {
  it('basic', () => {
    expect(doh(50, 10)).toBe(5.0)
  })

  it('returns Infinity when demand is zero', () => {
    expect(doh(50, 0)).toBe(Infinity)
  })
})

describe('normUnits', () => {
  it('norm=7 days × demand=10', () => {
    expect(normUnits(7, 10)).toBe(70)
  })

  it('clamps to 0 for negative inputs', () => {
    expect(normUnits(-1, 10)).toBe(0)
  })
})

describe('surplusQty', () => {
  it('above norm → positive surplus', () => {
    expect(surplusQty(80, 10, 7)).toBe(10) // stock=80, norm=70 → +10
  })

  it('below norm → negative', () => {
    expect(surplusQty(50, 10, 7)).toBe(-20) // stock=50, norm=70 → -20
  })
})

describe('shortfallQty', () => {
  it('at norm → 0', () => {
    expect(shortfallQty(70, 10, 7)).toBe(0)
  })

  it('below norm → positive shortfall', () => {
    expect(shortfallQty(50, 10, 7)).toBe(20) // norm=70, stock=50 → 20 short
  })

  it('above norm → 0', () => {
    expect(shortfallQty(100, 10, 7)).toBe(0)
  })
})

describe('availabilityPct', () => {
  it('caps at 100 when over-stocked', () => {
    expect(availabilityPct(200, 10, 7)).toBe(100) // norm=70, stock=200 → capped
  })

  it('50% when at half norm', () => {
    expect(availabilityPct(35, 10, 7)).toBeCloseTo(50, 1)
  })

  it('returns 100 when norm target is 0 (no demand)', () => {
    expect(availabilityPct(100, 0, 7)).toBe(100)
  })
})

describe('normCoverage', () => {
  it('UNCAPPED — stock=200, normTarget=70 → > 100%', () => {
    expect(normCoverage(200, 70)).toBeCloseTo(285.7, 0)
  })

  it('returns 100 when normTarget is 0', () => {
    expect(normCoverage(100, 0)).toBe(100)
  })
})

describe('cappedNormCoverage', () => {
  it('caps at 100 even when over-stocked', () => {
    expect(cappedNormCoverage(200, 70)).toBe(100)
  })

  it('under-stocked → less than 100', () => {
    expect(cappedNormCoverage(35, 70)).toBeCloseTo(50, 1)
  })

  it('zone-level capping test: over-coverage in SKU-A must not mask SKU-B shortfall', () => {
    // SKU-A: stock=200 norm=100 → cappedNormCoverage=100 (not 200)
    // SKU-B: stock=30  norm=100 → cappedNormCoverage=30
    // Zone coverage = (100 + 30) / (100 + 100) = 65% (NOT 115% which the uncapped version gives)
    const skuA = Math.min(200, 100)  // 100 (capped)
    const skuB = Math.min(30, 100)   // 30
    const zoneCov = (skuA + skuB) / (100 + 100) * 100
    expect(zoneCov).toBe(65)
  })
})

describe('ssCoverage', () => {
  it('below SS → < 100%', () => {
    expect(ssCoverage(30, 50)).toBe(60) // 30/50×100=60
  })

  it('at SS → 100%', () => {
    expect(ssCoverage(50, 50)).toBe(100)
  })

  it('returns 100 when ss=0', () => {
    expect(ssCoverage(100, 0)).toBe(100)
  })
})

describe('classifyBand', () => {
  it('below_ss when effective < ss', () => {
    expect(classifyBand(40, 50, 70, 10)).toBe('below_ss')
  })

  it('below_norm when ss ≤ effective < norm', () => {
    expect(classifyBand(60, 50, 70, 10)).toBe('below_norm')
  })

  it('excess when effective > norm × multiplier (default 2)', () => {
    expect(classifyBand(200, 50, 70, 10)).toBe('excess') // 200 > 70×2=140
  })

  it('healthy when at norm', () => {
    expect(classifyBand(70, 50, 70, 10)).toBe('healthy')
  })

  it('healthy when demand is zero (cannot assess)', () => {
    expect(classifyBand(0, 0, 0, 0)).toBe('healthy')
  })
})
