/**
 * Metric registry — the SINGLE governed definition of every planning metric (PRD §7.9).
 *
 * Every screen and engine module MUST import metric math from here. Do not re-derive
 * DOH / availability / surplus / fulfillment / risk-value / confidence anywhere else —
 * that is the definition drift this module exists to prevent.
 */

import type { NodePosition } from './types'

// ── Tunable thresholds (one place) ─────────────────────────────────────────
export const HIGH_RISK_DOH = 1.0          // projected DOH below this = stockout imminent
export const EXCESS_DOH_MULTIPLIER = 1.5  // holding > norm × this (default) = excess
export const COVER_WINDOWS_DAYS = [3, 7, 14] as const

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

/**
 * Current inventory position bucket used by NodeState / Excess Radar (PRD §4.3).
 * Based on CURRENT stock vs the norm target — consistent with surplus_qty/availability_pct.
 * Projected stockout RISK (after lead time) is a separate concern carried by recommendations
 * and Stockout Watch, so a node can be `healthy` here yet still generate a transfer rec.
 */
export function classifyPosition(
  stock: number,
  avgDailyDemand: number,
  normDoh: number,
  excessMultiplier: number = EXCESS_DOH_MULTIPLIER,
): NodePosition {
  const target = normUnits(normDoh, avgDailyDemand)
  if (avgDailyDemand <= 0 || normDoh <= 0) return 'healthy' // cannot assess without demand + norm
  if (stock < target) return 'shortfall'
  if (stock > target * excessMultiplier) return 'excess'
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
