/**
 * Step 4 — deterministic disposition builder (X-Ray Vision §7.7 learning-loop capture half).
 *
 * buildDispositionRecord() is pure assembly + validation. It NEVER recomputes the recommendation:
 * `system_value` is the engine number the caller passes through, and `recomputed_value` is stored
 * only when the caller (Step 5) supplies it. This module imports ONLY ./types and ./overrideReasons —
 * no engine/metrics/rebalancer/poDecisionNode — so the capture path cannot accidentally re-derive a
 * binding number.
 */

import type { DispositionRecord, InputCorrection } from './types'
import { isOverrideReasonCode, OverrideReasonCode } from './overrideReasons'

/** Step-3 leaf id shape: `${node}@${sku}:${role}` (e.g. "LKO@SKU-123:avg_daily_demand"). */
const LEAF_ID_RE = /^[^@:]+@[^@:]+:[A-Za-z0-9_]+$/

export interface BuildDispositionInput {
  run_id: string
  recommendation_id: string
  sku: string
  node?: string
  system_value: number
  disposition: 'approved' | 'overridden' | 'dropped'
  override_value?: number
  reason_code?: OverrideReasonCode
  note?: string
  input_corrections?: InputCorrection[]
  recomputed_value?: number
  disposed_by?: string
  /** ISO timestamp; defaults to now when absent. */
  disposed_at?: string
}

/**
 * Assemble + validate a DispositionRecord. Throws on invalid input; never mutates `input`.
 *   - reason_code, if present, must be in the taxonomy (undefined allowed for a plain 'approved');
 *   - 'overridden' requires override_value; 'dropped' requires a reason_code;
 *   - every input_corrections[].leaf_id must match `${node}@${sku}:${role}`.
 */
export function buildDispositionRecord(input: BuildDispositionInput): DispositionRecord {
  if (input.reason_code !== undefined && !isOverrideReasonCode(input.reason_code)) {
    throw new Error(`Unknown override reason_code: "${input.reason_code}"`)
  }

  if (input.disposition === 'overridden' && input.override_value === undefined) {
    throw new Error("disposition 'overridden' requires override_value")
  }

  if (input.disposition === 'dropped' && input.reason_code === undefined) {
    throw new Error("disposition 'dropped' requires a reason_code")
  }

  const corrections = input.input_corrections?.map((c) => {
    if (!LEAF_ID_RE.test(c.leaf_id)) {
      throw new Error(`InputCorrection.leaf_id "${c.leaf_id}" does not match \${node}@\${sku}:\${role}`)
    }
    return { ...c }
  })

  const record: DispositionRecord = {
    run_id: input.run_id,
    recommendation_id: input.recommendation_id,
    sku: input.sku,
    system_value: input.system_value, // engine number — passed through, never recomputed
    disposition: input.disposition,
    disposed_at: input.disposed_at ?? new Date().toISOString(),
  }

  if (input.node !== undefined) record.node = input.node
  if (input.override_value !== undefined) record.override_value = input.override_value
  if (input.reason_code !== undefined) record.reason_code = input.reason_code
  if (input.note !== undefined) record.note = input.note
  if (corrections !== undefined) record.input_corrections = corrections
  if (input.recomputed_value !== undefined) record.recomputed_value = input.recomputed_value
  if (input.disposed_by !== undefined) record.disposed_by = input.disposed_by

  return record
}
