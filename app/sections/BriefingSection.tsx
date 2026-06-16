'use client'

/**
 * Morning Briefing (PRD §6.1) — situation-awareness landing screen. Loads the last run's
 * aggregates + NodeState + recs/insights (passed in by page.tsx) and presents: health tiles,
 * today's action queue, zone×tier availability heatmap, per-zone fulfillment, top exceptions.
 * Loss-Attribution and Inbound are placeholder previews (Phase 1 / deferred screen — PRD §6.1).
 */

import React, { useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ArrowRight, TrendingUp, TrendingDown, Minus, PackageX, ShoppingCart, Ban, RefreshCw, Boxes, AlertTriangle, Truck, Layers, BarChart2, Gauge, Target, Sparkles, Loader2 } from 'lucide-react'
import {
  type GlobalFilters, matchesFilters, fmtCurrency, fmtNum, fmtPct, healthClass, coverageClass, wmapeClass, biasClass, Sparkline, FULFILLMENT_TARGET_PCT, isLegacyRun, LegacyRunBanner,
} from './commandCenter'
import { computeLossAttribution, type LossAttributionDriver } from '@/lib/lossAttribution'
import { explainLossAttribution, type LossAttributionExplanation } from '@/lib/agenticHelpers'

interface BriefingProps {
  run: any | null
  prevRun: any | null
  runs?: any[]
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

function Tile({ label, value, sub, delta, valueClass, spark, onClick }: { label: string; value: string; sub?: React.ReactNode; delta?: React.ReactNode; valueClass?: string; spark?: number[]; onClick?: () => void }) {
  const inner = (
    <Card className={`border shadow-none rounded-sm${onClick ? ' hover:bg-muted/30 transition-colors' : ''}`}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[11px] text-muted-foreground mb-1">{label}</div>
          {spark && spark.length >= 2 && <Sparkline values={spark} className="mt-0.5 flex-shrink-0" />}
        </div>
        <div className={`text-2xl font-semibold leading-tight ${valueClass || ''}`}>{value}</div>
        <div className="flex items-center gap-2 mt-1">{delta}{sub}</div>
      </CardContent>
    </Card>
  )
  if (onClick) return <button onClick={onClick} className="text-left w-full">{inner}</button>
  return inner
}

function GroupHeader({ icon: Icon, title, hint, action }: { icon: any; title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-2">
      <div className="flex items-center gap-2">
        <Icon className="w-4 h-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-[11px] text-muted-foreground">· {hint}</span>
      </div>
      {action}
    </div>
  )
}

function CoverageTable({ title, rows }: { title: string; rows: any[] }) {
  const sorted = [...rows].sort((a, b) => (a.norm_coverage_pct ?? 0) - (b.norm_coverage_pct ?? 0))
  return (
    <div>
      <div className="text-[11px] font-medium text-muted-foreground mb-1.5">{title}</div>
      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">No rows.</p>
      ) : (
        <table className="text-xs w-full">
          <thead>
            <tr className="text-muted-foreground border-b border-border">
              <th className="text-left font-medium py-1.5 pr-3">{title === 'By Zone' ? 'Zone' : 'Cluster'}</th>
              <th className="text-right font-medium py-1.5 px-3">Norm Cov.</th>
              <th className="text-right font-medium py-1.5 px-3">SS Cov.</th>
              <th className="text-right font-medium py-1.5 pl-3">Nodes</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(r => {
              const normPct = Math.min(100, r.norm_coverage_pct ?? 0)
              const ssPct = Math.min(100, r.ss_coverage_pct ?? 0)
              return (
              <tr key={r.key} className="border-b border-border/50">
                <td className="py-1.5 pr-3 font-medium truncate max-w-[10rem]">{r.key}</td>
                <td className={`text-right py-1.5 px-3 font-medium tabular-nums ${coverageClass(normPct, 'norm')}`}>{fmtPct(normPct, 0)}</td>
                <td className={`text-right py-1.5 px-3 font-medium tabular-nums ${coverageClass(ssPct, 'ss')}`}>{fmtPct(ssPct, 0)}</td>
                <td className="text-right py-1.5 pl-3 text-muted-foreground tabular-nums">{r.node_count ?? '—'}</td>
              </tr>
            )})}
          </tbody>
        </table>
      )}
    </div>
  )
}

function AwaitingActuals({ onNavigate }: { onNavigate: (s: string) => void }) {
  return (
    <Card className="border border-dashed shadow-none rounded-sm">
      <CardContent className="p-5 flex items-center gap-3">
        <Target className="w-5 h-5 text-muted-foreground flex-shrink-0" />
        <div className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Awaiting actuals.</span> Sales fulfillment and forecast accuracy (WMAPE / bias) are post-hoc — they need realized demand.{' '}
          Upload <span className="font-medium">actuals.csv</span> on <button onClick={() => onNavigate('dashboard')} className="text-primary hover:underline">Data &amp; Run</button> to populate these outcome metrics.
        </div>
      </CardContent>
    </Card>
  )
}

export default function BriefingSection({ run, prevRun, runs = [], recommendations, exceptions, nodeStates, filters, onNavigate }: BriefingProps) {
  // Run-over-run trend series for sparklines: oldest→newest, last ~8 runs (runs come in newest-first).
  const trend = (field: string) => [...runs].slice(0, 8).map((r: any) => r?.[field]).filter((v: any) => typeof v === 'number' && isFinite(v)).reverse()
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

  const queue = useMemo(() => {
    const transfers = fRecs.length
    const pos = fRecs.filter(r => (r.candidate_actions || []).some((c: any) => c.action_type === 'vendor_replenishment')).length
    const noSource = fExceptions.filter(e => (e.exception_type || e.insight_type) === 'no_feasible_source').length
    const circular = fExceptions.filter(e => (e.exception_type || e.insight_type) === 'circular_risk').length
    return { transfers, pos, noSource, circular }
  }, [fRecs, fExceptions])

  const zoneTier = run?.zone_rollups?.zone_tier_availability || []
  const perZoneCoverage = run?.zone_rollups?.per_zone_coverage || []
  const perClusterCoverage = run?.zone_rollups?.per_cluster_coverage || []
  const zones: string[] = useMemo(() => Array.from(new Set(zoneTier.map((z: any) => z.zone))).sort() as string[], [zoneTier])

  const topExceptions = useMemo(() => {
    const sev = (s: string) => ({ critical: 0, high: 1, medium: 2, low: 3 }[String(s).toLowerCase()] ?? 4)
    return [...fExceptions].sort((a, b) => sev(a.severity) - sev(b.severity)).slice(0, 10)
  }, [fExceptions])

  const lossAttribution = useMemo(() => computeLossAttribution(fNodes, fExceptions, fRecs), [fNodes, fExceptions, fRecs])

  const [lossExplanation, setLossExplanation] = useState<LossAttributionExplanation | null>(null)
  const [lossExplanationLoading, setLossExplanationLoading] = useState(false)

  const handleExplainLossAttribution = async () => {
    if (lossExplanationLoading || lossAttribution.drivers.length === 0) return
    setLossExplanationLoading(true)
    const explanation = await explainLossAttribution(lossAttribution, fNodes, fExceptions)
    if (explanation) setLossExplanation(explanation)
    setLossExplanationLoading(false)
  }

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

  // Coverage tiles — filter-reactive: zone filter uses pre-computed per-zone rows (SKU-capped);
  // other filters fall back to node-level capping from fNodes (approximate — excludes healthy
  // nodes above the volume-guard threshold; prefixed with "~" in the sub-label).
  const nodeCoverage = (nodes: any[], field: 'norm' | 'ss') => {
    let met = 0, tot = 0
    nodes.forEach(n => {
      const target = field === 'norm' ? (n.norm_units || 0) : (n.safety_stock_units || 0)
      if (target > 0) { met += Math.min(n.current_stock || 0, target); tot += target }
    })
    return tot > 0 ? Math.round((met / tot) * 1000) / 10 : 0
  }
  const coverageSource: 'network' | 'zone' | 'approx' = !filtered ? 'network' : filters.zone !== 'all' ? 'zone' : 'approx'
  const znc = Math.min(100, coverageSource === 'zone'
    ? (perZoneCoverage.find((r: any) => r.key === filters.zone)?.norm_coverage_pct ?? nodeCoverage(fNodes, 'norm'))
    : coverageSource === 'approx' ? nodeCoverage(fNodes, 'norm') : (run.zonal_norm_coverage_pct ?? 0))
  const cnc = Math.min(100, coverageSource === 'zone'
    ? (() => { const cs = perClusterCoverage.filter((r: any) => r.zone === filters.zone); if (!cs.length) return nodeCoverage(fNodes, 'norm'); return Math.round(cs.reduce((s: number, r: any) => s + (r.norm_coverage_pct ?? 0), 0) / cs.length * 10) / 10 })()
    : coverageSource === 'approx' ? nodeCoverage(fNodes, 'norm') : (run.cluster_norm_coverage_pct ?? 0))
  const zsc = Math.min(100, coverageSource === 'zone'
    ? (perZoneCoverage.find((r: any) => r.key === filters.zone)?.ss_coverage_pct ?? nodeCoverage(fNodes, 'ss'))
    : coverageSource === 'approx' ? nodeCoverage(fNodes, 'ss') : (run.zonal_ss_coverage_pct ?? 0))
  const csc = Math.min(100, coverageSource === 'zone'
    ? (() => { const cs = perClusterCoverage.filter((r: any) => r.zone === filters.zone); if (!cs.length) return nodeCoverage(fNodes, 'ss'); return Math.round(cs.reduce((s: number, r: any) => s + (r.ss_coverage_pct ?? 0), 0) / cs.length * 10) / 10 })()
    : coverageSource === 'approx' ? nodeCoverage(fNodes, 'ss') : (run.cluster_ss_coverage_pct ?? 0))
  const coverageSub = coverageSource === 'zone' ? `zone: ${filters.zone}` : coverageSource === 'approx' ? '~ approx · excl. healthy' : undefined

  // Post-hoc outcomes (only when actuals.csv was uploaded for this run).
  // No per-zone/category breakdown is stored — these are network-level aggregates.
  const hasActuals = !!run.has_actuals
  const salesCf = run.sales_cluster_fulfillment_pct ?? 0
  const salesZf = run.sales_zonal_fulfillment_pct ?? 0
  const wmapeVal = run.wmape_pct ?? 0
  const biasVal = run.bias_pct ?? 0

  const ActionRow = ({ icon: Icon, label, count, screen, tone }: { icon: any; label: string; count: number; screen: string; tone: string }) => (
    <button onClick={() => onNavigate(screen)} className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-muted/50 rounded-sm transition-colors text-left">
      <span className="flex items-center gap-2 text-sm"><Icon className={`w-4 h-4 ${tone}`} />{label}</span>
      <span className="flex items-center gap-2"><span className="text-sm font-semibold tabular-nums">{count}</span><ArrowRight className="w-3.5 h-3.5 text-muted-foreground" /></span>
    </button>
  )

  return (
    <div className="p-6 space-y-5">
      {isLegacyRun(run, nodeStates) && <LegacyRunBanner onNavigate={onNavigate} />}

      {/* ── Inventory Position (now): coverage vs ROP & safety stock ──────────── */}
      <div>
        <GroupHeader icon={Gauge} title="Inventory Position" hint={coverageSource === 'network' ? 'stock vs ROP & safety stock · network, now' : coverageSource === 'zone' ? `stock vs ROP & safety stock · zone: ${filters.zone}` : 'stock vs ROP & safety stock · filtered (approx)'} />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Tile label="Zonal Norm Coverage" value={fmtPct(znc)} valueClass={coverageClass(znc, 'norm')} spark={coverageSource === 'network' ? trend('zonal_norm_coverage_pct') : undefined}
            delta={coverageSource === 'network' ? <Delta value={prevRun ? znc - (prevRun.zonal_norm_coverage_pct ?? 0) : undefined} /> : undefined}
            sub={<span className="text-[11px] text-muted-foreground">{coverageSub ?? 'vs ROP · zonal pooling'}</span>} />
          <Tile label="Cluster Norm Coverage" value={fmtPct(cnc)} valueClass={coverageClass(cnc, 'norm')} spark={coverageSource === 'network' ? trend('cluster_norm_coverage_pct') : undefined}
            delta={coverageSource === 'network' ? <Delta value={prevRun ? cnc - (prevRun.cluster_norm_coverage_pct ?? 0) : undefined} /> : undefined}
            sub={<span className="text-[11px] text-muted-foreground">{coverageSub ?? 'vs ROP · cluster-local'}</span>} />
          <Tile label="Zonal SS Coverage" value={fmtPct(zsc)} valueClass={coverageClass(zsc, 'ss')} spark={coverageSource === 'network' ? trend('zonal_ss_coverage_pct') : undefined}
            delta={coverageSource === 'network' ? <Delta value={prevRun ? zsc - (prevRun.zonal_ss_coverage_pct ?? 0) : undefined} /> : undefined}
            sub={<span className="text-[11px] text-muted-foreground">{coverageSub ?? 'vs safety stock'}</span>} />
          <Tile label="Cluster SS Coverage" value={fmtPct(csc)} valueClass={coverageClass(csc, 'ss')} spark={coverageSource === 'network' ? trend('cluster_ss_coverage_pct') : undefined}
            delta={coverageSource === 'network' ? <Delta value={prevRun ? csc - (prevRun.cluster_ss_coverage_pct ?? 0) : undefined} /> : undefined}
            sub={<span className="text-[11px] text-muted-foreground">{coverageSub ?? 'vs safety stock'}</span>} />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
          <Tile label="Critical (below SS)" value={fmtNum(criticalNodes.length)} valueClass={criticalNodes.length > 0 ? 'text-red-600' : ''}
            sub={<span className="text-[11px] text-muted-foreground">{fmtNum(reorderNodes.length)} replenish</span>}
            onClick={() => onNavigate('actions')} />
          <Tile label="Excess Value" value={fmtCurrency(excessValue)}
            sub={<span className="text-[11px] text-muted-foreground">{excessNodes.length} nodes</span>}
            onClick={() => onNavigate('excess')} />
          <Tile label="At-Risk Value" value={fmtCurrency(riskValue)}
            sub={<span className="text-[11px] text-muted-foreground">critical + replenish nodes</span>}
            onClick={() => onNavigate('actions')} />
        </div>
      </div>

      {run.hierarchy_derived && (
        <div className="flex items-center gap-2 text-[11px] text-amber-600 bg-amber-50 border border-amber-200 rounded-sm px-3 py-1.5">
          <AlertTriangle className="w-3.5 h-3.5" /> Network hierarchy was partly derived (missing zone/tier/parent in cluster_definition) — coverage &amp; fulfillment metrics are best-effort.
        </div>
      )}

      {/* ── Outcomes (post-hoc): realized sales fulfillment + forecast accuracy ── */}
      <div>
        <GroupHeader icon={Target} title="Outcomes" hint="post-hoc · from realized demand"
          action={<button onClick={() => onNavigate('accuracy')} className="text-[11px] text-primary hover:underline flex items-center gap-0.5">Forecast Accuracy <ArrowRight className="w-3 h-3" /></button>} />
        {hasActuals ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tile label="Cluster Sales Fulfillment" value={fmtPct(salesCf)} valueClass={healthClass(salesCf)} spark={trend('sales_cluster_fulfillment_pct')}
              delta={<Delta value={prevRun ? salesCf - (prevRun.sales_cluster_fulfillment_pct ?? 0) : undefined} />}
              sub={<span className="text-[11px] text-muted-foreground">{filtered ? 'network · unfiltered' : 'demand met same-cluster'}</span>} />
            <Tile label="Zonal Sales Fulfillment" value={fmtPct(salesZf)} valueClass={healthClass(salesZf)} spark={trend('sales_zonal_fulfillment_pct')}
              delta={<Delta value={prevRun ? salesZf - (prevRun.sales_zonal_fulfillment_pct ?? 0) : undefined} />}
              sub={<span className="text-[11px] text-muted-foreground">{filtered ? 'network · unfiltered' : `target ${FULFILLMENT_TARGET_PCT}%`}</span>} />
            <Tile label="Forecast WMAPE" value={fmtPct(wmapeVal)} valueClass={wmapeClass(wmapeVal)} spark={trend('wmape_pct')}
              delta={<Delta value={prevRun?.has_actuals ? wmapeVal - (prevRun.wmape_pct ?? 0) : undefined} />}
              sub={<span className="text-[11px] text-muted-foreground">{filtered ? 'network · unfiltered' : 'lower is better'}</span>} />
            <Tile label="Forecast Bias" value={`${biasVal > 0 ? '+' : ''}${biasVal.toFixed(1)}%`} valueClass={biasClass(biasVal)} spark={trend('bias_pct')}
              sub={<span className="text-[11px] text-muted-foreground">{filtered ? 'network · unfiltered' : biasVal > 0.5 ? 'over-forecasting' : biasVal < -0.5 ? 'under-forecasting' : 'well-calibrated'}</span>} />
          </div>
        ) : (
          <AwaitingActuals onNavigate={onNavigate} />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Action queue */}
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-1"><CardTitle className="text-sm font-semibold">Today&apos;s Action Queue</CardTitle></CardHeader>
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

      {/* Inventory coverage by zone & cluster (norm = ROP, and safety stock) */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold flex items-center gap-2"><Layers className="w-4 h-4" />Inventory Coverage — stock vs ROP &amp; safety stock</CardTitle></CardHeader>
        <CardContent className="p-4 pt-0">
          {perZoneCoverage.length === 0 && perClusterCoverage.length === 0 ? (
            <p className="text-xs text-muted-foreground">No coverage rollup in this run — re-run in Data &amp; Run to populate.</p>
          ) : (() => {
            const filteredZoneCoverage = filters.zone !== 'all'
              ? perZoneCoverage.filter((r: any) => r.key === filters.zone || r.zone === filters.zone)
              : perZoneCoverage
            const filteredClusterCoverage = filters.zone !== 'all'
              ? perClusterCoverage.filter((r: any) => r.zone === filters.zone)
              : perClusterCoverage
            return (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <CoverageTable title="By Zone" rows={filteredZoneCoverage} />
                <CoverageTable title="By Cluster" rows={filteredClusterCoverage} />
              </div>
            )
          })()}
          {zones.length > 0 && (
            <p className="text-[11px] text-muted-foreground mt-3">Norm coverage = stock ÷ ROP (holding norm). Safety-stock coverage = stock ÷ safety stock; below 100% means a node is under its safety floor. Headline tiles pool surplus within the scope (zonal ≥ cluster).</p>
          )}
        </CardContent>
      </Card>

      {/* Loss-attribution waterfall (PRD §7.4) */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <BarChart2 className="w-4 h-4" />Loss Attribution — why demand was missed
            </CardTitle>
            {lossAttribution.drivers.length > 0 && (
              <button
                onClick={handleExplainLossAttribution}
                disabled={lossExplanationLoading}
                className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline disabled:opacity-50"
              >
                {lossExplanationLoading ? <><Loader2 className="w-3 h-3 animate-spin" />Analyzing...</> : <><Sparkles className="w-3 h-3" />Explain drivers</>}
              </button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {lossAttribution.drivers.length === 0 ? (
            <p className="text-xs text-muted-foreground">{lossAttribution.coverage_note}</p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-4 text-xs text-muted-foreground mb-1">
                <span>Total shortfall: <span className="font-medium text-foreground">{fmtNum(lossAttribution.total_miss_qty)} units</span></span>
                <span>At risk: <span className="font-medium text-foreground">{fmtCurrency(lossAttribution.total_risk_value)}</span></span>
              </div>
              <div className="space-y-2">
                {lossAttribution.drivers.map((d: LossAttributionDriver) => (
                  <div key={d.type} className="space-y-0.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{d.label}</span>
                      <span className="tabular-nums text-muted-foreground">{fmtNum(d.qty_lost)} u · {fmtCurrency(d.value_at_risk)} · {d.affected_sku_nodes} SKU-nodes</span>
                    </div>
                    <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${d.type === 'transfer_feasible' ? 'bg-emerald-500' : d.type === 'buy_required' ? 'bg-red-500' : d.type === 'schedule_pending' ? 'bg-blue-500' : d.type === 'capacity_blocked' ? 'bg-amber-500' : 'bg-muted-foreground/40'}`}
                        style={{ width: `${Math.min(100, d.pct_of_miss)}%` }}
                      />
                    </div>
                    <div className="text-[10px] text-muted-foreground text-right">{d.pct_of_miss.toFixed(1)}% of shortfall</div>
                  </div>
                ))}
              </div>
              {lossExplanation && (
                <div className="border rounded-sm bg-muted/30 p-3 space-y-2">
                  <p className="text-xs leading-relaxed">{lossExplanation.summary}</p>
                  {lossExplanation.drivers.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-medium text-muted-foreground">Probable drivers</p>
                      {lossExplanation.drivers.map((d, i) => (
                        <div key={i} className="flex items-start gap-2 text-xs">
                          <span className="text-muted-foreground">{Math.round((d.probability || 0) * 100)}%</span>
                          <span>{d.description}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {lossExplanation.ranked_fixes.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-medium text-muted-foreground">Top fixes</p>
                      <ol className="text-xs list-decimal ml-4 space-y-0.5">
                        {lossExplanation.ranked_fixes.map((f, i) => (
                          <li key={i}><span className="font-medium">{f.action}</span> <span className="text-muted-foreground">({f.expected_impact}) — {f.rationale}</span></li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              )}
              <p className="text-[10px] text-muted-foreground border-t border-border pt-2">{lossAttribution.coverage_note}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Decision Queue — top exceptions mapped to required planner decisions */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold">Decision Queue</CardTitle>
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
                  <th className="text-left font-medium py-1.5 px-2">Severity</th>
                  <th className="text-left font-medium py-1.5 px-2">Signal</th>
                  <th className="text-left font-medium py-1.5 px-2">Decision Required</th>
                  <th className="text-left font-medium py-1.5 px-4">Action</th>
                </tr>
              </thead>
              <tbody>
                {topExceptions.map((e, i) => {
                  const exType = e.exception_type || e.insight_type || ''
                  const hasRec = fRecs.some((r: any) => r.dest_node === e.node && r.sku === e.sku)
                  const hasOpenPo = (e.open_po_qty || 0) > 0
                  // Map exception type → planner decision
                  let decision = 'Escalate'
                  let decisionClass = 'text-muted-foreground'
                  let actionScreen = 'actions'
                  if (exType === 'no_feasible_source' && !hasOpenPo && !hasRec) {
                    decision = 'Raise PO'; decisionClass = 'text-red-600 font-medium'; actionScreen = 'actions'
                  } else if (exType === 'no_feasible_source' && hasRec) {
                    decision = 'Initiate Transfer'; decisionClass = 'text-primary font-medium'; actionScreen = 'actions'
                  } else if (exType === 'high_risk_sku' && hasRec) {
                    decision = 'Initiate Transfer'; decisionClass = 'text-primary font-medium'; actionScreen = 'actions'
                  } else if (exType === 'high_risk_sku') {
                    decision = 'Raise PO'; decisionClass = 'text-red-600 font-medium'; actionScreen = 'actions'
                  } else if (hasOpenPo) {
                    decision = 'Schedule Appointment'; decisionClass = 'text-blue-600 font-medium'; actionScreen = 'actions'
                  } else if (exType === 'circular_risk') {
                    decision = 'Review Routing'; decisionClass = 'text-amber-600 font-medium'; actionScreen = 'recommendations'
                  } else if (exType === 'excess_transfer') {
                    decision = 'Redeploy'; decisionClass = 'text-emerald-600 font-medium'; actionScreen = 'excess'
                  }
                  return (
                    <tr key={e._id || i} className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-1.5 px-4 font-mono text-[11px]">{e.sku || '—'}</td>
                      <td className="py-1.5 px-2">{e.node || '—'}</td>
                      <td className="py-1.5 px-2">
                        <Badge variant="outline" className={`text-[10px] ${String(e.severity).toLowerCase() === 'critical' ? 'border-red-300 text-red-600' : String(e.severity).toLowerCase() === 'high' ? 'border-amber-300 text-amber-600' : ''}`}>{e.severity || 'info'}</Badge>
                      </td>
                      <td className="py-1.5 px-2 text-muted-foreground">{exType.replace(/_/g, ' ')}</td>
                      <td className={`py-1.5 px-2 ${decisionClass}`}>{decision}</td>
                      <td className="py-1.5 px-4">
                        <button onClick={() => onNavigate(actionScreen)} className="text-[10px] text-primary hover:underline flex items-center gap-1">
                          Go <ArrowRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
