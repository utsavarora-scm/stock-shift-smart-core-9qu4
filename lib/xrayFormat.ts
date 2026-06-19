/**
 * Step 5A — pure value-source helpers for the X-Ray panel (X-Ray Vision §8).
 *
 * HARD GUARDRAIL (invariant 1): the panel renders a number by reading `node.value` — never by
 * recomputing it. These helpers are the ONLY value path the UI uses, and they perform NO arithmetic:
 * `nodeValue` is the identity on `node.value`; `formatNodeValue` only appends a unit string. A Jest test
 * asserts both preserve `node.value` exactly, and that a freshly built tree's `root.value` equals the
 * engine number (rec.transfer_qty / action.qty). No React here so the guardrail is testable in isolation.
 */

import type { AnomalyFlag, ValueNode } from './types'

/** The value the UI must render — passed through verbatim, never recomputed. */
export function nodeValue(n: ValueNode): number | string {
  return n.value
}

/** Display string for a node's value: the value verbatim, plus its unit when present. No math. */
export function formatNodeValue(n: ValueNode): string {
  return n.unit ? `${n.value} ${n.unit}` : `${n.value}`
}

/**
 * Leaf provenance label, honestly. Shows the source file, and appends `:row` ONLY when `row` is a real
 * number — leaves built without a `prov` override carry a default provenance with `row` undefined, and we
 * never render "inventory.csv:undefined" or ":0".
 */
export function formatProvenance(n: ValueNode): string {
  const p = n.provenance
  if (!p) return 'unmapped'
  return typeof p.row === 'number' && p.row > 0 ? `${p.source_file}:${p.row}` : p.source_file
}

/**
 * True when a leaf's value is a filled-in default rather than real uploaded data — completeness
 * 'defaulted' (source file absent, Chunk 3/4 honesty) or 'unmapped' (no provenance at all). The panel
 * mutes these rows so a planner can see at a glance which inputs are real vs default. No math.
 */
export function isDefaultedInput(n: ValueNode): boolean {
  const c = n.trust?.completeness
  return c === 'defaulted' || c === 'unmapped'
}

/**
 * Step 4 — the always-on distrust predicate (§8.1). A number earns a trust marker only when an input
 * is anomalous enough to distrust: severity 'warn' or 'block'. 'info' (e.g. default_used) is honest
 * provenance, NOT a distrust signal, so it never raises the marker. Pure (no React) so it is testable
 * in isolation and reused by the marker component on the main rows AND the panel.
 */
export function hasTrustWarning(flags?: AnomalyFlag[]): boolean {
  return !!flags?.some(f => f.severity === 'warn' || f.severity === 'block')
}

/** The marker tone for a set of flags: 'block' dominates 'warn'; 'info'-only or empty → null (no marker). */
export function markerKind(flags?: AnomalyFlag[]): 'block' | 'warn' | null {
  if (!flags || flags.length === 0) return null
  if (flags.some(f => f.severity === 'block')) return 'block'
  if (flags.some(f => f.severity === 'warn')) return 'warn'
  return null
}
