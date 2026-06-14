'use client'

/**
 * Morning Briefing (PRD §6.1) — situation-awareness landing screen. Loads the last run's
 * aggregates + NodeState + recs/insights (passed in by page.tsx) and presents: health tiles,
 * today's action queue, zone×tier availability heatmap, per-zone fulfillment, top exceptions.
 * Loss-Attribution and Inbound are placeholder previews (Phase 1 / deferred screen — PRD §6.1).
 */

import React, { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ArrowRight, TrendingUp, TrendingDown, Minus, PackageX, ShoppingCart, Ban, RefreshCw, Boxes, AlertTriangle, Truck, Layers } from 'lucide-react'
import {
  type GlobalFilters, matchesFilters, fmtCurrency, fmtNum, fmtPct, healthClass, healthBg, FULFILLMENT_TARGET_PCT, isLegacyRun, LegacyRunBanner,
} from './commandCenter'

interface BriefingProps {
  run: any | null
  prevRun: any | null
  recommendations: any[]
  exceptions: any[]
  nodeStates: any[]
  filters: GlobalFilters
  onNavigate: (screen: string) => void
}

function Delta({ value, suffix = 'pp' }: { value?: number; suffix?: string }) {
  if (value === undefined || value === null || !isFinite(value) || Math.abs(value) < 0.05) {
    return <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground"><Minus className="w-3 h-3" />flat</span>
  }
  const up = value > 0
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] ${up ? 'text-emerald-600' : 'text-red-600'}`}>
      <Icon className="w-3 h-3" />{up ? '+' : ''}{value.toFixed(1)}{suffix}
    </span>
  )
}

function Tile({ label, value, sub, delta, valueClass }: { label: string; value: string; sub?: React.ReactNode; delta?: React.ReactNode; valueClass?: string }) {
  return (
    <Card className="border shadow-none rounded-sm">
      <CardContent className="p-4">
        <div className="text-[11px] text-muted-foreground mb-1">{label}</div>
        <div className={`text-2xl font-semibold leading-tight ${valueClass || ''}`}>{value}</div>
        <div className="flex items-center gap-2 mt-1">{delta}{sub}</div>
      </CardContent>
    </Card>
  )
}

export default function BriefingSection({ run, prevRun, recommendations, exceptions, nodeStates, filters, onNavigate }: BriefingProps) {
  const fRecs = useMemo(() => recommendations.filter(r => matchesFilters(r, filters)), [recommendations, filters])
  const fNodes = useMemo(() => nodeStates.filter(n => matchesFilters(n, filters)), [nodeStates, filters])
  const fExceptions = useMemo(() => exceptions.filter(e => matchesFilters(e, filters)), [exceptions, filters])
  const filtered = useMemo(() => Object.values(filters).some(v => v !== 'all'), [filters])

  // Tiles recomputed from NodeState so filters apply; fulfillment stays network-level (PRD §6.1).
  const criticalNodes = useMemo(() => fNodes.filter(n => n.position === 'below_ss'), [fNodes])
  const reorderNodes = useMemo(() => fNodes.filter(n => n.position === 'below_norm'), [fNodes])
  const excessNodes = useMemo(() => fNodes.filter(n => n.position === 'excess'), [fNodes])
  const excessValue = useMemo(() => excessNodes.reduce((s, n) => s + (n.excess_value || 0), 0), [excessNodes])
  const riskValue = useMemo(() => [...criticalNodes, ...reorderNodes].reduce((s, n) => s + (n.risk_value || 0), 0), [criticalNodes, reorderNodes])
  const avgAvailability = useMemo(() => {
    if (filtered) {
      // Norm-weighted availability across filtered nodes (falls back to run aggregate when unfiltered).
      const tot = fNodes.reduce((a, n) => { const w = (n.norm_doh || 0) * (n.avg_daily_demand || 0); return { w: a.w + w, x: a.x + (n.availability_pct || 0) * w } }, { w: 0, x: 0 })
      return tot.w > 0 ? tot.x / tot.w : (run?.availability_pct ?? 0)
    }
    return run?.availability_pct ?? 0
  }, [fNodes, filtered, run])

  const queue = useMemo(() => {
    const transfers = fRecs.length
    const pos = fRecs.filter(r => (r.candidate_actions || []).some((c: any) => c.action_type === 'vendor_replenishment')).length
    const noSource = fExceptions.filter(e => (e.exception_type || e.insight_type) === 'no_feasible_source').length
    const circular = fExceptions.filter(e => (e.exception_type || e.insight_type) === 'circular_risk').length
    return { transfers, pos, noSource, circular }
  }, [fRecs, fExceptions])

  const zoneTier = run?.zone_rollups?.zone_tier_availability || []
  const perZone = run?.zone_rollups?.per_zone || []
  const zones: string[] = useMemo(() => Array.from(new Set(zoneTier.map((z: any) => z.zone))).sort() as string[], [zoneTier])

  const topExceptions = useMemo(() => {
    const sev = (s: string) => ({ critical: 0, high: 1, medium: 2, low: 3 }[String(s).toLowerCase()] ?? 4)
    return [...fExceptions].sort((a, b) => sev(a.severity) - sev(b.severity)).slice(0, 10)
  }, [fExceptions])

  if (!run) {
    return (
      <div className="p-6">
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-10 text-center">
            <Boxes className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <h2 className="text-base font-semibold mb-1">No run yet</h2>
            <p className="text-sm text-muted-foreground mb-4">Upload your data and run the engine to populate the command center.</p>
            <Button size="sm" onClick={() => onNavigate('dashboard')}>Go to Data &amp; Run <ArrowRight className="w-4 h-4 ml-1" /></Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const cf = run.cluster_fulfillment_pct ?? 0
  const zf = run.zonal_fulfillment_pct ?? 0

  const ActionRow = ({ icon: Icon, label, count, screen, tone }: { icon: any; label: string; count: number; screen: string; tone: string }) => (
    <button onClick={() => onNavigate(screen)} className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-muted/50 rounded-sm transition-colors text-left">
      <span className="flex items-center gap-2 text-sm"><Icon className={`w-4 h-4 ${tone}`} />{label}</span>
      <span className="flex items-center gap-2"><span className="text-sm font-semibold tabular-nums">{count}</span><ArrowRight className="w-3.5 h-3.5 text-muted-foreground" /></span>
    </button>
  )

  return (
    <div className="p-6 space-y-5">
      {isLegacyRun(run, nodeStates) && <LegacyRunBanner onNavigate={onNavigate} />}
      {/* Health tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Tile label="Availability vs Norm" value={fmtPct(avgAvailability)} valueClass={healthClass(avgAvailability)}
          sub={filtered ? <span className="text-[11px] text-muted-foreground">filtered</span> : undefined} />
        <Tile label="Critical (below SS)" value={fmtNum(criticalNodes.length)} valueClass={criticalNodes.length > 0 ? 'text-red-600' : ''}
          sub={<span className="text-[11px] text-muted-foreground">{fmtNum(reorderNodes.length)} replenish · {fmtCurrency(riskValue)} at risk</span>} />
        <Tile label="Excess Value" value={fmtCurrency(excessValue)}
          sub={<span className="text-[11px] text-muted-foreground">{excessNodes.length} nodes</span>} />
        <Tile label="Cluster Fulfillment" value={fmtPct(cf)} valueClass={healthClass(cf)}
          delta={<Delta value={prevRun ? cf - (prevRun.cluster_fulfillment_pct ?? 0) : undefined} />}
          sub={<span className="text-[11px] text-muted-foreground">target {FULFILLMENT_TARGET_PCT}%</span>} />
        <Tile label="Zonal Fulfillment" value={fmtPct(zf)} valueClass={healthClass(zf)}
          delta={<Delta value={prevRun ? zf - (prevRun.zonal_fulfillment_pct ?? 0) : undefined} />}
          sub={<span className="text-[11px] text-muted-foreground">target {FULFILLMENT_TARGET_PCT}%</span>} />
      </div>

      {run.hierarchy_derived && (
        <div className="flex items-center gap-2 text-[11px] text-amber-600 bg-amber-50 border border-amber-200 rounded-sm px-3 py-1.5">
          <AlertTriangle className="w-3.5 h-3.5" /> Network hierarchy was partly derived (missing zone/tier/parent in cluster_definition) — fulfillment metrics are best-effort.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Action queue */}
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-1"><CardTitle className="text-sm font-semibold">Today's Action Queue</CardTitle></CardHeader>
          <CardContent className="p-2">
            <ActionRow icon={PackageX} label="Transfers recommended" count={queue.transfers} screen="actions" tone="text-primary" />
            <ActionRow icon={ShoppingCart} label="POs to plan" count={queue.pos} screen="actions" tone="text-blue-600" />
            <ActionRow icon={Ban} label="No feasible source" count={queue.noSource} screen="actions" tone="text-red-600" />
            <ActionRow icon={RefreshCw} label="Circular-risk flags" count={queue.circular} screen="recommendations" tone="text-amber-600" />
          </CardContent>
        </Card>

        {/* Inbound preview (deferred screen) */}
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-1"><CardTitle className="text-sm font-semibold flex items-center gap-2"><Truck className="w-4 h-4" />Inbound Today</CardTitle></CardHeader>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Inbound appointments &amp; receiving-capacity utilization are part of the <span className="font-medium">Inbound &amp; Capacity</span> screen (deferred). Pipeline inputs (scheduled POs / in-transit) are consumed by the engine but not yet persisted for the morning view.</p>
          </CardContent>
        </Card>
      </div>

      {/* Zone × Tier availability heatmap + per-zone fulfillment */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold flex items-center gap-2"><Layers className="w-4 h-4" />Availability vs Norm — Zone × Tier</CardTitle></CardHeader>
        <CardContent className="p-4 pt-0">
          {zones.length === 0 ? (
            <p className="text-xs text-muted-foreground">No zone hierarchy available in this run.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="text-xs w-full">
                <thead>
                  <tr className="text-muted-foreground border-b border-border">
                    <th className="text-left font-medium py-1.5 pr-4">Zone</th>
                    <th className="text-center font-medium py-1.5 px-3">Deep</th>
                    <th className="text-center font-medium py-1.5 px-3">Forward</th>
                    <th className="text-right font-medium py-1.5 pl-3">Zonal Fulfillment</th>
                  </tr>
                </thead>
                <tbody>
                  {zones.map(z => {
                    const deep = zoneTier.find((x: any) => x.zone === z && x.tier === 'deep')
                    const fwd = zoneTier.find((x: any) => x.zone === z && x.tier === 'forward')
                    const zoneFill = perZone.find((x: any) => x.zone === z)?.zonal_fulfillment_pct
                    const cell = (v?: any) => v === undefined ? <span className="text-muted-foreground">—</span> : (
                      <span className={`inline-block min-w-[3rem] rounded-sm px-2 py-0.5 text-white text-[11px] ${healthBg(v.availability_pct)}`}>{fmtPct(v.availability_pct, 0)}</span>
                    )
                    return (
                      <tr key={z} className="border-b border-border/50">
                        <td className="py-1.5 pr-4 font-medium">{z}</td>
                        <td className="text-center py-1.5 px-3">{cell(deep)}</td>
                        <td className="text-center py-1.5 px-3">{cell(fwd)}</td>
                        <td className={`text-right py-1.5 pl-3 font-medium ${zoneFill !== undefined ? healthClass(zoneFill) : ''}`}>{fmtPct(zoneFill)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Loss-attribution placeholder (Phase 1, §7.4) */}
      <Card className="border shadow-none rounded-sm border-dashed">
        <CardHeader className="pb-1"><CardTitle className="text-sm font-semibold text-muted-foreground">Loss Attribution — why demand was missed</CardTitle></CardHeader>
        <CardContent className="p-4 pt-0">
          <p className="text-xs text-muted-foreground">Deterministic RCA waterfall (forecast error / PO delay / vendor unavailable / capacity block / no source) — highest-ROI Phase 1 item (PRD §7.4). Placeholder until the attribution module lands.</p>
        </CardContent>
      </Card>

      {/* Top exceptions */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold">Top Exceptions Needing a Decision</CardTitle>
          <button onClick={() => onNavigate('actions')} className="text-[11px] text-primary hover:underline">Open Action Center</button>
        </CardHeader>
        <CardContent className="p-0">
          {topExceptions.length === 0 ? (
            <p className="text-xs text-muted-foreground px-4 pb-4">No exceptions for the current filter.</p>
          ) : (
            <table className="text-xs w-full">
              <thead>
                <tr className="text-muted-foreground border-y border-border">
                  <th className="text-left font-medium py-1.5 px-4">SKU</th>
                  <th className="text-left font-medium py-1.5 px-2">Node</th>
                  <th className="text-left font-medium py-1.5 px-2">Type</th>
                  <th className="text-left font-medium py-1.5 px-2">Severity</th>
                  <th className="text-left font-medium py-1.5 px-4">Why</th>
                </tr>
              </thead>
              <tbody>
                {topExceptions.map((e, i) => (
                  <tr key={e._id || i} className="border-b border-border/50 hover:bg-muted/30">
                    <td className="py-1.5 px-4 font-mono text-[11px]">{e.sku || '—'}</td>
                    <td className="py-1.5 px-2">{e.node || '—'}</td>
                    <td className="py-1.5 px-2">{(e.exception_type || e.insight_type || '').replace(/_/g, ' ')}</td>
                    <td className="py-1.5 px-2">
                      <Badge variant="outline" className={`text-[10px] ${String(e.severity).toLowerCase() === 'critical' ? 'border-red-300 text-red-600' : String(e.severity).toLowerCase() === 'high' ? 'border-amber-300 text-amber-600' : ''}`}>{e.severity || 'info'}</Badge>
                    </td>
                    <td className="py-1.5 px-4 text-muted-foreground max-w-md truncate">{e.description || e.suggested_action || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
