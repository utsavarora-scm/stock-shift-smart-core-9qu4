'use client'

/**
 * Step 4 — the always-on inline trust marker (§8.1). A small dot next to any number whose inputs carry
 * a warn/block anomaly flag, shown on the main rows REGARDLESS of any X-Ray toggle so the planner knows
 * which numbers to distrust without drilling in. The distrust decision lives in the pure markerKind()
 * predicate (lib/xrayFormat) — this is just its rendering. Clean / info-only numbers render nothing.
 */

import React from 'react'
import { markerKind } from '@/lib/xrayFormat'
import type { AnomalyFlag } from '@/lib/types'

export function TrustMarker({ flags, className = '' }: { flags?: AnomalyFlag[]; className?: string }) {
  const kind = markerKind(flags)
  if (!kind) return null
  const tone = kind === 'block' ? 'bg-red-500' : 'bg-amber-500'
  const title = (flags ?? [])
    .filter(f => f.severity === 'warn' || f.severity === 'block')
    .map(f => `${f.kind}: ${f.detail}`)
    .join(' · ')
  return (
    <span
      role="img"
      aria-label={`trust ${kind}`}
      title={title || `trust ${kind}`}
      className={`inline-block w-1.5 h-1.5 rounded-full align-middle ${tone} ${className}`}
    />
  )
}
