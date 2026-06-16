'use client'

/**
 * Coverage Monitor — dedicated coverage drill-down (Workstream B).
 * Computes norm & safety-stock coverage from nodeStates so that BU / Category / Vertical
 * filters produce correct numbers at every slice, using the same per-SKU capping logic
 * as lib/fulfillment.ts groupCoverage().
 * Zone slice additionally shows cluster sub-rows using the pre-computed per_cluster_coverage.
 */

import React, { useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ChevronDown, ChevronRight, Layers } from 'lucide-react'
import { fmtPct, fmtNum, coverageClass } from './commandCenter'

type LocalFilters = { zone: string; bu: string; category: string; vertical: string }
const EMPTY_LOCAL: LocalFilters = { zone: 'all', bu: 'all', category: 'all', vertical: 'all' }

type SliceKey = 'zone' | 'bu' | 'category' | 'vertical'
const SLICES: Array<{ key: SliceKey; label: string }> = [
  { key: 'zone', label: 'Zone' },
  { key: 'bu', label: 'Business Unit' },
  { key: 'category', label: 'Category' },
  { key: 'vertical', label: 'Vertical' },
]

interface CoverageRow {
  key: string
  stock: number
  norm_units: number
  ss_units: number
  norm_coverage_pct: number
  ss_coverage_pct: number
  node_count: number
}

/** Compute capped coverage rows from raw nodeStates, grouped by dimension value.
 *  Capping happens per (group, sku) to prevent one SKU's surplus masking another's shortfall.
 */
function computeGroupCoverage(nodes: any[], getKey: (n: any) => string | undefined): CoverageRow[] {
  // Step 1: accumulate (groupKey__sku) → { stock, norm, ss }
  const skuMap = new Map<string, { stock: number; norm: number; ss: number }>()
  const nodeIdMap = new Map<string, Set<string>>()

  nodes.forEach(n => {
    const group = getKey(n)
    if (!group || !n.sku) return
    const mapKey = `${group}__${n.sku}`
    const cur = skuMap.get(mapKey) || { stock: 0, norm: 0, ss: 0 }
    cur.stock += n.current_stock || 0
    cur.norm += n.norm_units || 0
    cur.ss += n.safety_stock_units || 0
    skuMap.set(mapKey, cur)

    if (!nodeIdMap.has(group)) nodeIdMap.set(group, new Set())
    nodeIdMap.get(group)!.add(n.node_id || `${n.sku}_${group}`)
  })

  // Step 2: aggregate per group with per-SKU capping
  const groupMap = new Map<string, { metNorm: number; totNorm: number; metSs: number; totSs: number; stock: number; norm: number; ss: number }>()

  skuMap.forEach((v, mapKey) => {
    const sep = mapKey.indexOf('__')
    const group = mapKey.slice(0, sep)
    const cur = groupMap.get(group) || { metNorm: 0, totNorm: 0, metSs: 0, totSs: 0, stock: 0, norm: 0, ss: 0 }
    if (v.norm > 0) { cur.metNorm += Math.min(v.stock, v.norm); cur.totNorm += v.norm }
    if (v.ss > 0) { cur.metSs += Math.min(v.stock, v.ss); cur.totSs += v.ss }
    cur.stock += v.stock
    cur.norm += v.norm
    cur.ss += v.ss
    groupMap.set(group, cur)
  })

  return Array.from(groupMap.entries())
    .map(([key, v]) => ({
      key,
      stock: Math.round(v.stock),
      norm_units: Math.round(v.norm),
      ss_units: Math.round(v.ss),
      norm_coverage_pct: v.totNorm > 0 ? Math.min(100, Math.round((v.metNorm / v.totNorm) * 1000) / 10) : 100,
      ss_coverage_pct: v.totSs > 0 ? Math.min(100, Math.round((v.metSs / v.totSs) * 1000) / 10) : 100,
      node_count: nodeIdMap.get(key)?.size || 0,
    }))
    .sort((a, b) => a.norm_coverage_pct - b.norm_coverage_pct) // worst first
}

function SummaryTile({ label, value, valueClass, sub }: { label: string; value: string; valueClass?: string; sub?: string }) {
  return (
    <Card className="border shadow-none rounded-sm">
      <CardContent className="p-4">
        <div className="text-[11px] text-muted-foreground mb-1">{label}</div>
        <div className={`text-2xl font-semibold leading-tight ${valueClass || ''}`}>{value}</div>
        {sub && <div className="text-[11px] text-muted-foreground mt-1">{sub}</div>}
      </CardContent>
    </Card>
  )
}

export default function CoverageSection({
  run,
  nodeStates = [],
  onNavigate,
}: {
  run: any
  nodeStates: any[]
  onNavigate: (screen: string) => void
}) {
  const [localFilters, setLocalFilters] = useState<LocalFilters>(EMPTY_LOCAL)
  const [slice, setSlice] = useState<SliceKey>('zone')
  const [expandedKey, setExpandedKey] = useState<string | null>(null)

  // Derive available options from all nodeStates (not pre-filtered)
  const filterOptions = useMemo(() => {
    const zone = new Set<string>(), bu = new Set<string>(), category = new Set<string>(), vertical = new Set<string>()
    nodeStates.forEach(n => {
      if (n.zone) zone.add(n.zone)
      if (n.bu) bu.add(n.bu)
      if (n.category) category.add(n.category)
      if (n.vertical) vertical.add(n.vertical)
    })
    return {
      zone: Array.from(zone).sort(),
      bu: Array.from(bu).sort(),
      category: Array.from(category).sort(),
      vertical: Array.from(vertical).sort(),
    }
  }, [nodeStates])

  // Apply local filters to nodeStates
  const filteredNodes = useMemo(() => {
    return nodeStates.filter(n => {
      if (localFilters.zone !== 'all' && n.zone !== localFilters.zone) return false
      if (localFilters.bu !== 'all' && n.bu !== localFilters.bu) return false
      if (localFilters.category !== 'all' && n.category !== localFilters.category) return false
      if (localFilters.vertical !== 'all' && n.vertical !== localFilters.vertical) return false
      return true
    })
  }, [nodeStates, localFilters])

  // Summary tiles — capped per node-SKU
  const summary = useMemo(() => {
    let metNorm = 0, totNorm = 0, metSs = 0, totSs = 0
    let belowSs = 0, belowNorm = 0, healthy = 0, excess = 0
    filteredNodes.forEach(n => {
      const norm = n.norm_units || 0
      const ss = n.safety_stock_units || 0
      const stock = n.current_stock || 0
      if (norm > 0) { metNorm += Math.min(stock, norm); totNorm += norm }
      if (ss > 0) { metSs += Math.min(stock, ss); totSs += ss }
      if (n.position === 'below_ss') belowSs++
      else if (n.position === 'below_norm') belowNorm++
      else if (n.position === 'excess') excess++
      else healthy++
    })
    return {
      normCov: totNorm > 0 ? Math.min(100, Math.round((metNorm / totNorm) * 1000) / 10) : 100,
      ssCov: totSs > 0 ? Math.min(100, Math.round((metSs / totSs) * 1000) / 10) : 100,
      belowSs, belowNorm, healthy, excess,
      total: filteredNodes.length,
    }
  }, [filteredNodes])

  // Slice table rows — computed from filtered nodes
  const sliceRows = useMemo(() => {
    return computeGroupCoverage(filteredNodes, n => n[slice] as string | undefined)
  }, [filteredNodes, slice])

  // Pre-computed cluster coverage for zone drill-down (from run object)
  const perClusterCoverage: any[] = run?.zone_rollups?.per_cluster_coverage || []

  const setFilter = (key: keyof LocalFilters, val: string) => {
    setLocalFilters(f => ({ ...f, [key]: val }))
    setExpandedKey(null)
  }
  const clearFilters = () => { setLocalFilters(EMPTY_LOCAL); setExpandedKey(null) }
  const activeCount = Object.values(localFilters).filter(v => v !== 'all').length

  const noData = nodeStates.length === 0

  const sliceLabel = SLICES.find(s => s.key === slice)?.label ?? slice

  return (
    <div className="p-6 space-y-5">
      {/* Page header */}
      <div className="flex items-center gap-2">
        <Layers className="w-4 h-4 text-muted-foreground" />
        <div>
          <h2 className="text-base font-semibold">Coverage Monitor</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Norm &amp; safety-stock coverage sliced by geography and SKU dimensions — capped per SKU to prevent overstock masking shortfalls</p>
        </div>
      </div>

      {/* Local filter bar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 bg-muted/30 rounded-sm border border-border">
        <span className="text-[11px] font-medium text-muted-foreground">Filter</span>
        {(['zone', 'bu', 'category', 'vertical'] as const).map(dim => {
          const opts = filterOptions[dim]
          if (!opts || opts.length === 0) return null
          const dimLabel = { zone: 'Zone', bu: 'Business Unit', category: 'Category', vertical: 'Vertical' }[dim]
          return (
            <Select key={dim} value={localFilters[dim]} onValueChange={v => setFilter(dim, v)}>
              <SelectTrigger className="h-7 text-xs w-auto min-w-[110px] rounded-sm">
                <SelectValue placeholder={dimLabel} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{dimLabel}: All</SelectItem>
                {opts.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
              </SelectContent>
            </Select>
          )
        })}
        {activeCount > 0 && (
          <button onClick={clearFilters} className="text-[11px] text-primary hover:underline ml-1">
            Clear ({activeCount})
          </button>
        )}
      </div>

      {noData ? (
        <div className="text-center py-16 text-sm text-muted-foreground">
          No run data loaded. Upload CSVs in Data &amp; Run and generate a plan first.
        </div>
      ) : (
        <>
          {/* Summary tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <SummaryTile
              label="Norm Coverage"
              value={fmtPct(summary.normCov)}
              valueClass={coverageClass(summary.normCov, 'norm')}
              sub="stock vs ROP target"
            />
            <SummaryTile
              label="SS Coverage"
              value={fmtPct(summary.ssCov)}
              valueClass={coverageClass(summary.ssCov, 'ss')}
              sub="stock vs safety stock"
            />
            <SummaryTile
              label="Critical (below SS)"
              value={fmtNum(summary.belowSs)}
              valueClass={summary.belowSs > 0 ? 'text-red-600' : 'text-emerald-600'}
              sub={`of ${fmtNum(summary.total)} node-SKUs`}
            />
            <SummaryTile
              label="Replenish (below norm)"
              value={fmtNum(summary.belowNorm)}
              valueClass={summary.belowNorm > 0 ? 'text-amber-600' : 'text-emerald-600'}
              sub="above SS, below ROP"
            />
            <SummaryTile
              label="Healthy + Excess"
              value={fmtNum(summary.healthy + summary.excess)}
              valueClass="text-emerald-600"
              sub={summary.excess > 0 ? `incl. ${fmtNum(summary.excess)} excess` : 'at or above norm'}
            />
          </div>

          {/* Slice selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground mr-1">Slice by</span>
            {SLICES.map(s => (
              <button
                key={s.key}
                onClick={() => { setSlice(s.key); setExpandedKey(null) }}
                className={`px-3 py-1 text-xs rounded-sm border transition-colors ${
                  slice === s.key
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Coverage breakdown table */}
          <Card className="border shadow-none rounded-sm">
            <CardHeader className="py-3 px-4 border-b">
              <CardTitle className="text-sm font-medium">
                Coverage by {sliceLabel}
                {slice === 'zone' && <span className="text-[11px] font-normal text-muted-foreground ml-2">— click a zone row to expand clusters</span>}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {sliceRows.length === 0 ? (
                <div className="p-8 text-sm text-muted-foreground text-center">
                  {filteredNodes.length === 0
                    ? 'No node-SKU rows match the active filters.'
                    : `No ${sliceLabel.toLowerCase()} dimension found on node rows — check your input data.`}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b bg-muted/30">
                        <th className="text-left px-4 py-2 font-medium text-muted-foreground">{sliceLabel}</th>
                        <th className="text-right px-4 py-2 font-medium text-muted-foreground">Norm Cov</th>
                        <th className="text-right px-4 py-2 font-medium text-muted-foreground">SS Cov</th>
                        <th className="text-right px-4 py-2 font-medium text-muted-foreground">Stock</th>
                        <th className="text-right px-4 py-2 font-medium text-muted-foreground">Norm Target</th>
                        <th className="text-right px-4 py-2 font-medium text-muted-foreground">SS Target</th>
                        <th className="text-right px-4 py-2 font-medium text-muted-foreground">Nodes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sliceRows.map(row => {
                        const isExpanded = expandedKey === row.key
                        const clusterRows: any[] = slice === 'zone'
                          ? perClusterCoverage
                              .filter((c: any) => c.zone === row.key)
                              .map((c: any) => ({ ...c, norm_coverage_pct: Math.min(100, c.norm_coverage_pct ?? 0), ss_coverage_pct: Math.min(100, c.ss_coverage_pct ?? 0) }))
                              .sort((a: any, b: any) => a.norm_coverage_pct - b.norm_coverage_pct)
                          : []
                        const expandable = clusterRows.length > 0

                        return (
                          <React.Fragment key={row.key}>
                            <tr
                              className={`border-b transition-colors ${expandable ? 'cursor-pointer hover:bg-muted/25' : 'hover:bg-muted/10'}`}
                              onClick={() => expandable && setExpandedKey(isExpanded ? null : row.key)}
                            >
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-1.5 font-medium">
                                  {expandable && (
                                    isExpanded
                                      ? <ChevronDown className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                                      : <ChevronRight className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                                  )}
                                  {row.key}
                                </div>
                              </td>
                              <td className={`px-4 py-2.5 text-right font-semibold ${coverageClass(row.norm_coverage_pct, 'norm')}`}>
                                {fmtPct(row.norm_coverage_pct)}
                              </td>
                              <td className={`px-4 py-2.5 text-right font-semibold ${coverageClass(row.ss_coverage_pct, 'ss')}`}>
                                {fmtPct(row.ss_coverage_pct)}
                              </td>
                              <td className="px-4 py-2.5 text-right text-muted-foreground">{fmtNum(row.stock)}</td>
                              <td className="px-4 py-2.5 text-right text-muted-foreground">{fmtNum(row.norm_units)}</td>
                              <td className="px-4 py-2.5 text-right text-muted-foreground">{fmtNum(row.ss_units)}</td>
                              <td className="px-4 py-2.5 text-right text-muted-foreground">{row.node_count}</td>
                            </tr>

                            {/* Cluster sub-rows (zone drill-down) */}
                            {isExpanded && clusterRows.map((c: any) => (
                              <tr key={c.key} className="border-b bg-muted/10 hover:bg-muted/20">
                                <td className="px-4 py-2 pl-10">
                                  <div className="flex items-center gap-1.5 text-muted-foreground">
                                    <span className="text-[9px] uppercase tracking-wide opacity-60">cluster</span>
                                    <span className="font-medium text-foreground">{c.key}</span>
                                  </div>
                                </td>
                                <td className={`px-4 py-2 text-right font-medium ${coverageClass(c.norm_coverage_pct, 'norm')}`}>
                                  {fmtPct(c.norm_coverage_pct)}
                                </td>
                                <td className={`px-4 py-2 text-right font-medium ${coverageClass(c.ss_coverage_pct, 'ss')}`}>
                                  {fmtPct(c.ss_coverage_pct)}
                                </td>
                                <td className="px-4 py-2 text-right text-muted-foreground">{fmtNum(c.stock)}</td>
                                <td className="px-4 py-2 text-right text-muted-foreground">{fmtNum(c.norm_units)}</td>
                                <td className="px-4 py-2 text-right text-muted-foreground">{fmtNum(c.ss_units)}</td>
                                <td className="px-4 py-2 text-right text-muted-foreground">{c.node_count ?? '—'}</td>
                              </tr>
                            ))}
                          </React.Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Coverage gap bar chart — worst performers at a glance */}
          {sliceRows.length > 0 && (
            <Card className="border shadow-none rounded-sm">
              <CardHeader className="py-3 px-4 border-b">
                <CardTitle className="text-sm font-medium">Norm Coverage Gap — {sliceLabel}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-2.5">
                {sliceRows.map(row => (
                  <div key={row.key} className="flex items-center gap-3">
                    <div className="w-28 text-xs text-muted-foreground truncate flex-shrink-0" title={row.key}>{row.key}</div>
                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          row.norm_coverage_pct >= 95 ? 'bg-emerald-500' : row.norm_coverage_pct >= 80 ? 'bg-amber-500' : 'bg-red-500'
                        }`}
                        style={{ width: `${Math.min(100, row.norm_coverage_pct)}%` }}
                      />
                    </div>
                    <div className={`text-xs font-semibold w-12 text-right flex-shrink-0 ${coverageClass(row.norm_coverage_pct, 'norm')}`}>
                      {fmtPct(row.norm_coverage_pct, 0)}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
