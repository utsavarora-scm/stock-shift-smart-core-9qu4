/**
 * Metric registry — the SINGLE governed definition of every planning metric (PRD §7.9).
 *
 * Every screen and engine module MUST import metric math from here. Do not re-derive
 * DOH / availability / surplus / fulfillment / risk-value / confidence anywhere else —
 * that is the definition drift this module exists to prevent.
 */

import type { NodePosition } from './types'
export { FORMULA_REGISTRY } from './formulaRegistry'

// ── Tunable thresholds (one place) ─────────────────────────────────────────
export const HIGH_RISK_DOH = 1.0          // projected DOH below this = stockout imminent
export const EXCESS_NORM_MULTIPLIER = 2   // effective stock > norm × this = excess (PRD remediation)
export const COVER_WINDOWS_DAYS = [3, 7, 14] as const
/** National stock cover (vs aggregate norm) at/above which buying more is wasteful → prefer transfer. */
export const NATIONAL_SUFFICIENCY_MULTIPLIER = 1.5
/** Review-frequency selector options (days) for the periodic-review order-up-to level. */
export const REVIEW_FREQUENCY_OPTIONS: Array<{ label: string; days: number }> = [
  { label: 'Daily', days: 1 },
  { label: 'Weekly', days: 7 },
  { label: 'Fortnightly', days: 14 },
  { label: 'Monthly', days: 30 },
]
export const DEFAULT_REVIEW_FREQ_DAYS = 7
/** Healthy rows within this many days above norm are persisted as PO-review-eligible (volume guard). */
export const MAX_REVIEW_FREQ_DAYS = 30
/** When safety_stock.csv has no row, SS falls back to this fraction of the norm (so a Replenish band still exists). */
export const SS_FALLBACK_FRACTION = 0.5

/** Service-tier → z-value for safety-stock (PRD §7.2, used when uncertainty-lite lands). */
export const SERVICE_TIER_Z: Record<string, number> = { A: 1.65, B: 1.28, C: 1.04 }

// ── Core scalar metrics ─────────────────────────────────────────────────────

/** Days-on-hand after waiting out the replenishment lead time. */
export function projectedDoh(stock: number, avgDailyDemand: number, leadTimeDays: number): number {
  if (avgDailyDemand <= 0) return Infinity
  return (stock - avgDailyDemand * leadTimeDays) / avgDailyDemand
}

/** Plain days-on-hand (no lead-time projection). */
export function doh(stock: number, avgDailyDemand: number): number {
  if (avgDailyDemand <= 0) return Infinity
  return stock / avgDailyDemand
}

/** Target stock implied by the holding norm, in units. */
export function normUnits(normDoh: number, avgDailyDemand: number): number {
  return Math.max(0, normDoh * avgDailyDemand)
}

/** Stock above the holding norm (can be negative = below norm). */
export function surplusQty(stock: number, avgDailyDemand: number, normDoh: number): number {
  return stock - normUnits(normDoh, avgDailyDemand)
}

/** Units short of the norm target (0 when at/above norm). */
export function shortfallQty(stock: number, avgDailyDemand: number, normDoh: number): number {
  return Math.max(0, normUnits(normDoh, avgDailyDemand) - stock)
}

/**
 * Availability vs norm, capped at 100%. 1.0 = exactly at norm target, <1 = under-stocked.
 * Returned as a percentage (0–100, capped).
 */
export function availabilityPct(stock: number, avgDailyDemand: number, normDoh: number): number {
  const target = normUnits(normDoh, avgDailyDemand)
  if (target <= 0) return 100
  return Math.min(100, Math.max(0, (stock / target) * 100))
}

/**
 * Norm coverage = stock vs the holding-norm target (ROP = norm), as a percentage.
 * Unlike availabilityPct this is UNCAPPED so over-coverage (>100%) is visible. 100% = at norm.
 */
export function normCoverage(stock: number, normTargetUnits: number): number {
  if (normTargetUnits <= 0) return 100
  return Math.max(0, (stock / normTargetUnits) * 100)
}

/**
 * Norm coverage capped at 100%, for use in rollup contexts where over-coverage in one SKU must
 * not compensate for under-coverage in another. Use normCoverage() when over-stock visibility matters.
 */
export function cappedNormCoverage(stock: number, normTargetUnits: number): number {
  return Math.min(100, normCoverage(stock, normTargetUnits))
}

/**
 * Safety-stock coverage = stock vs the safety-stock floor, as a percentage (uncapped).
 * <100% means the node is below safety stock (critical). 100% = exactly at SS.
 */
export function ssCoverage(stock: number, ssUnits: number): number {
  if (ssUnits <= 0) return 100
  return Math.max(0, (stock / ssUnits) * 100)
}

/**
 * Weighted Mean Absolute Percentage Error over forecast-vs-actual pairs (PRD §7.2/§7.7):
 * WMAPE = Σ|actual − forecast| / Σactual × 100. Returns 0 when there is no realized demand.
 */
export function wmape(pairs: Array<{ forecast: number; actual: number }>): number {
  let absErr = 0, totalActual = 0
  for (const p of pairs) { absErr += Math.abs(p.actual - p.forecast); totalActual += p.actual }
  if (totalActual <= 0) return 0
  return (absErr / totalActual) * 100
}

/**
 * Forecast bias = Σ(forecast − actual) / Σactual × 100. Positive = over-forecasting,
 * negative = under-forecasting. Returns 0 when there is no realized demand.
 */
export function bias(pairs: Array<{ forecast: number; actual: number }>): number {
  let signedErr = 0, totalActual = 0
  for (const p of pairs) { signedErr += p.forecast - p.actual; totalActual += p.actual }
  if (totalActual <= 0) return 0
  return (signedErr / totalActual) * 100
}

/** Capital tied up in overstock. */
export function excessValue(surplus: number, asp?: number): number {
  if (asp === undefined || surplus <= 0) return 0
  return surplus * asp
}

/** Revenue at risk from a shortfall. */
export function riskValue(shortfall: number, asp?: number): number {
  if (asp === undefined || shortfall <= 0) return 0
  return shortfall * asp
}

/** Safety-stock units from the days input (or norm-days fallback). */
export function safetyStockUnits(ssDays: number, avgDailyDemand: number): number {
  return Math.max(0, ssDays * avgDailyDemand)
}

/**
 * Order-up-to level S = (norm_days + review_freq_days) × demand (PRD remediation §1),
 * capped at the excess ceiling so a top-up never targets a level that is itself "excess"
 * (matters when review_freq_days > norm_days, e.g. short-norm SKUs on a monthly review).
 */
export function orderUpToLevel(normDoh: number, reviewFreqDays: number, avgDailyDemand: number): number {
  const raw = (normDoh + reviewFreqDays) * avgDailyDemand
  const ceiling = EXCESS_NORM_MULTIPLIER * normUnits(normDoh, avgDailyDemand)
  return Math.max(0, Math.min(raw, ceiling))
}

/** Top-up quantity toward S, not double-counting an open PO. */
export function topUpQty(orderUpTo: number, effectiveStock: number, openPoQty: number): number {
  return Math.max(0, Math.round(orderUpTo - effectiveStock - openPoQty))
}

/**
 * Transfer-side shortfall in units = ceil((norm_doh − projected_doh) × avg_daily). The SINGLE
 * definition of the rebalancer's shortfall (distinct from the buy-side shortfallQty above, which is
 * max(0, norm_units − stock)). Reused by the rebalancer and the X-Ray recompute so neither re-derives it.
 */
export function transferShortfallQty(normDoh: number, projectedDoh: number, avgDaily: number): number {
  return Math.ceil((normDoh - projectedDoh) * avgDaily)
}

/**
 * The transfer-quantity clamp: at least the min-transfer floor, capped at the smaller of the
 * destination shortfall and the source surplus. This is the EXACT clamp the rebalancer applies to
 * produce transfer_qty — defined once here and reused by the X-Ray recompute path so the recomputed
 * wedge can never drift from the engine number (never a parallel formula).
 */
export function clampTransferQty(minTransferQty: number, shortfallQty: number, sourceSurplus: number): number {
  return Math.max(minTransferQty, Math.min(shortfallQty, sourceSurplus))
}

/** Is the network holding enough of this SKU that buying more would just tie up working capital? */
export function nationalSufficient(nationalEffectiveStock: number, nationalNormUnits: number): boolean {
  if (nationalNormUnits <= 0) return nationalEffectiveStock > 0
  return nationalEffectiveStock >= NATIONAL_SUFFICIENCY_MULTIPLIER * nationalNormUnits
}

/**
 * Inventory band on EFFECTIVE stock (on-hand + scheduled inbound + initiated transfer-in),
 * the single governed classifier (PRD remediation §1). Strict priority so it's robust even
 * if SS ≥ norm by misconfiguration. ROP = norm.
 */
export function classifyBand(
  effectiveStock: number,
  ssUnits: number,
  normTargetUnits: number,
  avgDailyDemand: number,
  excessMultiplier: number = EXCESS_NORM_MULTIPLIER,
): NodePosition {
  if (avgDailyDemand <= 0 || normTargetUnits <= 0) return 'healthy' // cannot assess
  if (effectiveStock < ssUnits) return 'below_ss'
  if (effectiveStock < normTargetUnits) return 'below_norm'
  if (effectiveStock > normTargetUnits * excessMultiplier) return 'excess'
  return 'healthy'
}

// ── Confidence (PRD §7.5) ────────────────────────────────────────────────────

export interface ConfidenceInputs {
  /** 0–1: how far below norm (clearer/deeper shortfall → higher). */
  shortfallSeverity: number
  /** 0–1: chosen source's surplus headroom relative to the transfer. */
  sourceSurplusMargin: number
  /** 0–1: lead-time slack vs the cover window. */
  leadTimeSlack: number
  /** 0–1: completeness of master/economics/hierarchy data for this rec. */
  dataCompleteness: number
  /** When set, hard-caps confidence (data-quality flag, derived hierarchy, etc.). */
  cappedByFlag?: string
}

/** Confidence above which a data-quality flag is not allowed to read. */
export const FLAGGED_CONFIDENCE_CAP = 0.5

/**
 * Documented, bounded [0,1] confidence: a weighted, monotonic blend of decision-clarity
 * signals, scaled by data completeness. ANY data-quality flag hard-caps the result so
 * confidence can never read "high" on flagged data (PRD §7.5).
 */
export function computeConfidence(c: ConfidenceInputs): number {
  const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
  const sev = clamp01(c.shortfallSeverity)
  const margin = clamp01(c.sourceSurplusMargin)
  const slack = clamp01(c.leadTimeSlack)
  const completeness = clamp01(c.dataCompleteness)
  // Decision clarity: severity and source margin matter most, lead-time slack least.
  const clarity = 0.45 * sev + 0.35 * margin + 0.20 * slack
  let confidence = clarity * completeness
  if (c.cappedByFlag) confidence = Math.min(confidence, FLAGGED_CONFIDENCE_CAP)
  return Math.round(confidence * 100) / 100
}

export function confidenceLabel(confidence: number): 'high' | 'medium' | 'low' {
  if (confidence >= 0.66) return 'high'
  if (confidence >= 0.33) return 'medium'
  return 'low'
}
