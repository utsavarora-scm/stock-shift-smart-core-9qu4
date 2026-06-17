import type { AnomalyFlag, DataQualityFlagType, InputProvenance, ValueNode, ValueNodeRef, ValueNodeTrust } from './types'
import { FLAGGED_CONFIDENCE_CAP } from './metrics'
import { FORMULA_REGISTRY } from './formulaRegistry'

/** Build an internal (formula) or decision node. No provenance — formula nodes are not trust terminals. */
export function node(opts: {
  id: string
  label: string
  value: number | string
  unit?: string
  formula_id: string
  formula_human?: string
  thresholds?: Record<string, number>
  inputs?: ValueNodeRef[]
  alternatives?: ValueNode['alternatives']
  decision_path?: string[]
  counterfactual?: ValueNode['counterfactual']
  trust: ValueNodeTrust
}): ValueNode {
  const entry = FORMULA_REGISTRY[opts.formula_id]
  return {
    id: opts.id,
    label: opts.label,
    value: opts.value,
    unit: opts.unit,
    formula_id: opts.formula_id,
    formula_human: opts.formula_human ?? entry?.formula_human,
    formula_ref: opts.formula_id,
    thresholds: opts.thresholds,
    inputs: opts.inputs,
    alternatives: opts.alternatives,
    decision_path: opts.decision_path,
    counterfactual: opts.counterfactual,
    trust: opts.trust,
  }
}

/** Build a leaf (raw input) node. No formula_id, no inputs — leaves are the trust terminals. */
export function leafNode(opts: {
  id: string
  label: string
  value: number | string
  unit?: string
  provenance: InputProvenance
  trust: ValueNodeTrust
}): ValueNode {
  return {
    id: opts.id,
    label: opts.label,
    value: opts.value,
    unit: opts.unit,
    provenance: opts.provenance,
    trust: opts.trust,
  }
}

/**
 * Maps the existing DataQualityFlagType taxonomy → AnomalyFlag[].
 * DataQualityFlagType IS the censored-demand anomaly system — no parallel system.
 */
export function anomalyScan(flagType?: DataQualityFlagType, detail?: string): AnomalyFlag[] {
  if (!flagType) return []
  const d = detail ?? flagType
  switch (flagType) {
    case 'lost_sales_suspected':
      return [{ kind: 'missing_window', severity: 'warn', detail: d }]
    case 'missing_soh_window':
      return [{ kind: 'missing_window', severity: 'block', detail: d }]
    case 'zero_demand_with_stock':
      return [{ kind: 'config_suspect', severity: 'info', detail: d }]
    default:
      return []
  }
}

/** Always "unknown" — invariant: never fabricate freshness without run-over-run history. */
export function freshnessOf(): 'unknown' {
  return 'unknown'
}

/**
 * Derives completeness from provenance:
 *   undefined → 'unmapped'  (no provenance at all)
 *   is_default=true → 'defaulted'
 *   semanticOverride='derived' → 'derived'
 *   else → 'real'
 */
export function completenessOf(prov?: InputProvenance, semanticOverride?: 'derived'): 'real' | 'derived' | 'defaulted' | 'unmapped' {
  if (!prov) return 'unmapped'
  if (prov.is_default) return 'defaulted'
  if (semanticOverride === 'derived') return 'derived'
  return 'real'
}

/** Wraps InputProvenance into ValueNode['provenance'] — identity for now; safe extension point. */
export function provenanceOf(prov: InputProvenance): InputProvenance {
  return prov
}

/**
 * The single enforcement point for FLAGGED_CONFIDENCE_CAP.
 * If any flag.severity === 'block' → cap at FLAGGED_CONFIDENCE_CAP; else return confidence unchanged.
 * All callers use this; nothing else applies the cap.
 */
export function capConfidenceByFlags(confidence: number, flags: AnomalyFlag[]): number {
  if (flags.some(f => f.severity === 'block')) {
    return Math.min(confidence, FLAGGED_CONFIDENCE_CAP)
  }
  return confidence
}
