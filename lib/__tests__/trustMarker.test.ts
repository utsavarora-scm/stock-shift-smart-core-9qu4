/**
 * Step 4 (X-Ray 5B) — the always-on trust-marker predicate (§8.1).
 *
 * The marker fires only on a real distrust signal (warn/block). A clean number shows nothing, and an
 * info-only flag (e.g. default_used — honest provenance, not distrust) must NOT raise the marker.
 */

import { hasTrustWarning, markerKind } from '../xrayFormat'
import type { AnomalyFlag } from '../types'

const warn: AnomalyFlag = { kind: 'outlier', severity: 'warn', detail: '3.1× trailing avg' }
const block: AnomalyFlag = { kind: 'missing_window', severity: 'block', detail: 'no SOH window' }
const info: AnomalyFlag = { kind: 'default_used', severity: 'info', detail: 'system default' }

describe('hasTrustWarning / markerKind', () => {
  it('fires on a warn flag', () => {
    expect(hasTrustWarning([warn])).toBe(true)
    expect(markerKind([warn])).toBe('warn')
  })

  it('fires on a block flag', () => {
    expect(hasTrustWarning([block])).toBe(true)
    expect(markerKind([block])).toBe('block')
  })

  it('block dominates warn', () => {
    expect(markerKind([warn, block])).toBe('block')
  })

  it('hidden when clean (empty or undefined)', () => {
    expect(hasTrustWarning([])).toBe(false)
    expect(markerKind([])).toBeNull()
    expect(hasTrustWarning(undefined)).toBe(false)
    expect(markerKind(undefined)).toBeNull()
  })

  it('defaulted-only (info) does NOT raise the distrust marker', () => {
    expect(hasTrustWarning([info])).toBe(false)
    expect(markerKind([info])).toBeNull()
  })

  it('an info flag alongside a warn still fires (warn)', () => {
    expect(hasTrustWarning([info, warn])).toBe(true)
    expect(markerKind([info, warn])).toBe('warn')
  })
})
