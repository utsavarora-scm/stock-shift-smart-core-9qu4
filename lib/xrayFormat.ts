/**
 * Step 5A — pure value-source helpers for the X-Ray panel (X-Ray Vision §8).
 *
 * HARD GUARDRAIL (invariant 1): the panel renders a number by reading `node.value` — never by
 * recomputing it. These helpers are the ONLY value path the UI uses, and they perform NO arithmetic:
 * `nodeValue` is the identity on `node.value`; `formatNodeValue` only appends a unit string. A Jest test
 * asserts both preserve `node.value` exactly, and that a freshly built tree's `root.value` equals the
 * engine number (rec.transfer_qty / action.qty). No React here so the guardrail is testable in isolation.
 */

import type { ValueNode } from './types'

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
