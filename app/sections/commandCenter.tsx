'use client'

/**
 * Shared building blocks for the Command Center screens (Briefing, Stockout Watch, Excess Radar).
 * Global filter state, option derivation, row matching, and formatting all live here so the
 * three screens stay consistent (PRD §5). Metric definitions come from lib/metrics.ts.
 */

import React from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AlertTriangle } from 'lucide-react'
import { briefToProse } from '@/lib/decisionBrief'

export interface GlobalFilters {
  bu: string
  vertical: string
  category: string
  seller_type: string
  zone: string
}

export const EMPTY_FILTERS: GlobalFilters = { bu: 'all', vertical: 'all', category: 'all', seller_type: 'all', zone: 'all' }

const FILTER_DIMS: Array<{ key: keyof GlobalFilters; label: string; rowKeys: string[] }> = [
  { key: 'bu', label: 'Business Unit', rowKeys: ['bu'] },
  { key: 'vertical', label: 'Vertical', rowKeys: ['vertical'] },
  { key: 'category', label: 'Category', rowKeys: ['category'] },
  { key: 'seller_type', label: 'Seller Type', rowKeys: ['seller_type'] },
  // Zone can live on different keys depending on the row type (NodeState vs Recommendation).
  { key: 'zone', label: 'Zone', rowKeys: ['zone', 'dest_zone'] },
]

/** Derive the available option list for each dimension from whatever rows we have. */
export function deriveFilterOptions(rows: any[]): Record<keyof GlobalFilters, string[]> {
  const out: Record<keyof GlobalFilters, Set<string>> = {
    bu: new Set(), vertical: new Set(), category: new Set(), seller_type: new Set(), zone: new Set(),
  }
  rows.forEach(r => {
    FILTER_DIMS.forEach(dim => {
      for (const rk of dim.rowKeys) {
        const v = r?.[rk]
        if (v !== undefined && v !== null && String(v).trim() !== '') { out[dim.key].add(String(v)); break }
      }
    })
  })
  return {
    bu: Array.from(out.bu).sort(), vertical: Array.from(out.vertical).sort(),
    category: Array.from(out.category).sort(), seller_type: Array.from(out.seller_type).sort(),
    zone: Array.from(out.zone).sort(),
  }
}

/** Does a row pass the active filters? Unknown dimension on the row = passes (don't hide). */
export function matchesFilters(row: any, filters: GlobalFilters): boolean {
  for (const dim of FILTER_DIMS) {
    const sel = filters[dim.key]
    if (sel === 'all') continue
    let val: string | undefined
    for (const rk of dim.rowKeys) {
      if (row?.[rk] !== undefined && String(row[rk]).trim() !== '') { val = String(row[rk]); break }
    }
    if (val !== undefined && val !== sel) return false
  }
  return true
}

export function activeFilterCount(filters: GlobalFilters): number {
  return Object.values(filters).filter(v => v !== 'all').length
}

export function GlobalFilterBar({ filters, setFilters, options }: {
  filters: GlobalFilters
  setFilters: (f: GlobalFilters) => void
  options: Record<keyof GlobalFilters, string[]>
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-6 py-2.5 border-b border-border bg-card/50">
      <span className="text-[11px] font-medium text-muted-foreground mr-1">Filter</span>
      {FILTER_DIMS.map(dim => {
        const opts = options[dim.key]
        if (!opts || opts.length === 0) return null // hide dimensions with no data — never fake
        return (
          <Select key={dim.key} value={filters[dim.key]} onValueChange={v => setFilters({ ...filters, [dim.key]: v })}>
            <SelectTrigger className="h-7 text-xs w-auto min-w-[110px] rounded-sm">
              <SelectValue placeholder={dim.label} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{dim.label}: All</SelectItem>
              {opts.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
            </SelectContent>
          </Select>
        )
      })}
      {activeFilterCount(filters) > 0 && (
        <button onClick={() => setFilters(EMPTY_FILTERS)} className="text-[11px] text-primary hover:underline ml-1">
          Clear ({activeFilterCount(filters)})
        </button>
      )}
    </div>
  )
}

// ── Formatting (shared) ──────────────────────────────────────────────────────

/** Indian-style currency abbreviation: ₹1.4Cr, ₹8.9L, ₹4,200. */
export function fmtCurrency(n?: number): string {
  if (n === undefined || n === null || !isFinite(n)) return '—'
  const abs = Math.abs(n)
  if (abs >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`
  if (abs >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}

export function fmtNum(n?: number): string {
  if (n === undefined || n === null || !isFinite(n)) return '—'
  return Math.round(n).toLocaleString('en-IN')
}

export function fmtPct(n?: number, digits = 1): string {
  if (n === undefined || n === null || !isFinite(n)) return '—'
  return `${n.toFixed(digits)}%`
}

/** Health color for an availability/fulfillment percentage. */
export function healthClass(pct: number): string {
  if (pct >= 95) return 'text-emerald-600'
  if (pct >= 80) return 'text-amber-600'
  return 'text-red-600'
}

export function healthBg(pct: number): string {
  if (pct >= 95) return 'bg-emerald-500'
  if (pct >= 80) return 'bg-amber-500'
  return 'bg-red-500'
}

export function confidenceClass(c?: number): string {
  if (c === undefined) return 'text-muted-foreground'
  if (c >= 0.66) return 'text-emerald-600'
  if (c >= 0.33) return 'text-amber-600'
  return 'text-red-600'
}

/** Service-target reference line for the fulfillment metric strip (PRD §5). */
export const FULFILLMENT_TARGET_PCT = 95

/**
 * Color for an inventory-coverage percentage. Norm coverage targets ~100% (at ROP); safety-stock
 * coverage below 100% means the node is below its safety floor (critical).
 */
export function coverageClass(pct: number, kind: 'norm' | 'ss' = 'norm'): string {
  if (kind === 'ss') {
    if (pct >= 100) return 'text-emerald-600'
    if (pct >= 85) return 'text-amber-600'
    return 'text-red-600'
  }
  if (pct >= 95) return 'text-emerald-600'
  if (pct >= 80) return 'text-amber-600'
  return 'text-red-600'
}

/** WMAPE color (lower is better). */
export function wmapeClass(pct: number): string {
  if (pct <= 15) return 'text-emerald-600'
  if (pct <= 30) return 'text-amber-600'
  return 'text-red-600'
}

/** Forecast-bias color (closer to zero is better; sign shown separately). */
export function biasClass(pct: number): string {
  const a = Math.abs(pct)
  if (a <= 5) return 'text-emerald-600'
  if (a <= 15) return 'text-amber-600'
  return 'text-red-600'
}

/**
 * Tiny inline trend sparkline. `values` must be in chronological order (oldest first); the line is
 * green when the latest value is ≥ the first, red otherwise. Renders a dash when there's <2 points.
 */
export function Sparkline({ values, width = 64, height = 18, className }: { values: number[]; width?: number; height?: number; className?: string }) {
  const pts = (values || []).filter(v => typeof v === 'number' && isFinite(v))
  if (pts.length < 2) return <span className="text-[10px] text-muted-foreground">—</span>
  const min = Math.min(...pts), max = Math.max(...pts)
  const range = max - min || 1
  const stepX = pts.length > 1 ? width / (pts.length - 1) : width
  const coords = pts.map((v, i) => `${(i * stepX).toFixed(1)},${(height - ((v - min) / range) * height).toFixed(1)}`)
  const up = pts[pts.length - 1] >= pts[0]
  const stroke = up ? '#10b981' : '#ef4444'
  const lastX = ((pts.length - 1) * stepX).toFixed(1)
  const lastY = (height - ((pts[pts.length - 1] - min) / range) * height).toFixed(1)
  return (
    <svg width={width} height={height} className={className} aria-hidden>
      <polyline points={coords.join(' ')} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r={1.8} fill={stroke} />
    </svg>
  )
}

/**
 * A run predates the current engine if its NodeState rows lack the action fields / use the old
 * position enum (PRD §4 back-compat). The command-center screens can't classify those rows.
 */
export function isLegacyRun(run: any | null, nodeStates: any[]): boolean {
  if (!run) return false
  if ((run.total_nodestates ?? 0) > 0 && nodeStates.length === 0) return true
  return nodeStates.some(n => n.recommended_action === undefined || n.position === 'shortfall')
}

export function LegacyRunBanner({ onNavigate }: { onNavigate?: (screen: string) => void }) {
  return (
    <div className="flex items-center gap-2 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-sm px-3 py-2">
      <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
      <span>This run predates the current planning engine, so it can&apos;t be classified into bands/actions.{' '}
        {onNavigate ? <button onClick={() => onNavigate('dashboard')} className="underline font-medium">Re-run in Data &amp; Run</button> : 'Re-run in Data & Run'} to populate the command center.</span>
    </div>
  )
}

/** Grounded DecisionBrief detail (PRD §7.5/§7.6) — shared by Action Center row expanders. */
export function BriefView({ brief }: { brief: any }) {
  const f = brief.confidence_factors || {}
  return (
    <div className="space-y-2 text-xs">
      <p className="font-medium">{briefToProse(brief)}</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">Drivers</div>
          <ul className="list-disc list-inside space-y-0.5">{(brief.drivers || []).map((d: string, i: number) => <li key={i}>{d}</li>)}</ul>
          <div className="mt-2 text-[11px]"><span className="text-muted-foreground">Binding constraint:</span> {brief.binding_constraint}</div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">Alternatives considered</div>
          {(brief.alternatives || []).length === 0 ? <span className="text-muted-foreground">none</span> : (
            <ul className="space-y-0.5">{brief.alternatives.map((a: any, i: number) => (
              <li key={i} className="flex justify-between"><span>{a.action_type.replace(/_/g, ' ')}</span><span className="text-muted-foreground">{a.feasible_qty ? `${fmtNum(a.feasible_qty)}u` : ''}{a.net_benefit !== undefined ? ` · net ${fmtCurrency(a.net_benefit)}` : ''}</span></li>
            ))}</ul>
          )}
          <div className="mt-2 text-[11px] text-muted-foreground">Confidence — severity {f.shortfall_severity}, source margin {f.source_surplus_margin}, lead-time slack {f.lead_time_slack}, data {f.data_completeness}{f.capped_by_flag ? ` · capped: ${f.capped_by_flag}` : ''}</div>
        </div>
      </div>
    </div>
  )
}
