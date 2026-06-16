'use client'

/**
 * Forecast Accuracy (PRD §7.2/§7.7) — post-hoc forecast-vs-actual quality.
 * Headline WMAPE & bias + run trend, Projected-vs-Realized fulfillment, and worst-offender
 * breakdowns by zone / category / SKU. All numbers come from the run's persisted accuracy
 * rollup (computed in lib/forecastAccuracy.ts); this screen only presents them.
 */

import React, { useMemo, useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Target, ArrowRight, Boxes, TrendingUp, TrendingDown, Minus, Sparkles, Loader2 } from 'lucide-react'
import {
  type GlobalFilters, fmtPct, fmtNum, healthClass, wmapeClass, biasClass, Sparkline,
} from './commandCenter'
import { explainForecastAccuracy, type ForecastDiagnostics } from '@/lib/agenticHelpers'

interface ForecastAccuracyProps {
  run: any | null
  runs?: any[]
  nodeStates?: any[]
  filters: GlobalFilters
  onNavigate: (screen: string) => void
  model?: string
}

type Grain = 'by_zone' | 'by_category' | 'by_sku'
const GRAIN_LABEL: Record<Grain, string> = { by_zone: 'Zone', by_category: 'Category', by_sku: 'SKU' }

function Tile({ label, value, valueClass, sub, spark }: { label: string; value: string; valueClass?: string; sub?: React.ReactNode; spark?: number[] }) {
  return (
    <Card className="border shadow-none rounded-sm">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[11px] text-muted-foreground mb-1">{label}</div>
          {spark && spark.length >= 2 && <Sparkline values={spark} className="mt-0.5 flex-shrink-0" />}
        </div>
        <div className={`text-2xl font-semibold leading-tight ${valueClass || ''}`}>{value}</div>
        {sub && <div className="text-[11px] text-muted-foreground mt-1">{sub}</div>}
      </CardContent>
    </Card>
  )
}

function GapBadge({ projected, realized }: { projected: number; realized: number }) {
  const gap = realized - projected
  if (!isFinite(gap) || Math.abs(gap) < 0.05) return <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground"><Minus className="w-3 h-3" />on plan</span>
  const up = gap > 0
  const Icon = up ? TrendingUp : TrendingDown
  return <span className={`inline-flex items-center gap-0.5 text-[11px] ${up ? 'text-emerald-600' : 'text-red-600'}`}><Icon className="w-3 h-3" />{up ? '+' : ''}{gap.toFixed(1)}pp vs projected</span>
}

export default function ForecastAccuracySection({ run, runs = [], nodeStates = [], filters, onNavigate, model }: ForecastAccuracyProps) {
  const [grain, setGrain] = useState<Grain>('by_zone')
  const [diagnostics, setDiagnostics] = useState<ForecastDiagnostics | null>(null)
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false)

  const handleDiagnose = async () => {
    const accuracy = run?.zone_rollups?.accuracy
    if (!accuracy || diagnosticsLoading) return
    setDiagnosticsLoading(true)
    const result = await explainForecastAccuracy(accuracy, nodeStates, { model })
    if (result) setDiagnostics(result)
    setDiagnosticsLoading(false)
  }

  // Reset diagnostics when the run changes.
  useEffect(() => { setDiagnostics(null) }, [run?._id])

  // WMAPE/bias trend over runs that actually have actuals (oldest→newest, last 8).
  const trend = (field: string) => [...runs].filter((r: any) => r?.has_actuals).slice(0, 8).map((r: any) => r?.[field]).filter((v: any) => typeof v === 'number' && isFinite(v)).reverse()

  const accuracy = run?.zone_rollups?.accuracy || null

  const breakdown = useMemo(() => {
    const rows: any[] = accuracy?.[grain] || []
    // Apply the global filter where the grain matches a filter dimension.
    if (grain === 'by_zone' && filters.zone !== 'all') return rows.filter(r => r.key === filters.zone)
    if (grain === 'by_category' && filters.category !== 'all') return rows.filter(r => r.key === filters.category)
    return rows
  }, [accuracy, grain, filters])

  if (!run) {
    return (
      <div className="p-6">
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-10 text-center">
            <Boxes className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <h2 className="text-base font-semibold mb-1">No run yet</h2>
            <p className="text-sm text-muted-foreground mb-4">Upload data and run the engine to populate forecast accuracy.</p>
            <Button size="sm" onClick={() => onNavigate('dashboard')}>Go to Data &amp; Run <ArrowRight className="w-4 h-4 ml-1" /></Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (!run.has_actuals || !accuracy) {
    return (
      <div className="p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold">Forecast Accuracy</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Forecast vs actual — WMAPE &amp; bias</p>
        </div>
        <Card className="border border-dashed shadow-none rounded-sm">
          <CardContent className="p-10 text-center">
            <Target className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <h3 className="text-sm font-semibold mb-1">Awaiting actuals</h3>
            <p className="text-sm text-muted-foreground mb-4 max-w-md mx-auto">WMAPE and bias compare the forecast to realized demand. Upload <span className="font-medium">actuals.csv</span> (node_id, sku, date, actual_qty) on Data &amp; Run and re-run to populate this screen.</p>
            <Button size="sm" variant="outline" onClick={() => onNavigate('dashboard')}>Go to Data &amp; Run <ArrowRight className="w-4 h-4 ml-1" /></Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const wmapeVal = run.wmape_pct ?? 0
  const biasVal = run.bias_pct ?? 0
  const window = accuracy.date_window || {}
  // Projected (forecast-based) vs Realized (actuals-based) fulfillment.
  const projCf = run.cluster_fulfillment_pct ?? 0
  const projZf = run.zonal_fulfillment_pct ?? 0
  const realCf = run.sales_cluster_fulfillment_pct ?? 0
  const realZf = run.sales_zonal_fulfillment_pct ?? 0

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">Forecast Accuracy</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {window.start && window.end ? <>Window {window.start} → {window.end} · </> : null}
            {fmtNum(accuracy.matched_node_sku_count)} node-SKUs · {fmtNum(accuracy.total_actual_qty)} units realized
          </p>
        </div>
        <button
          onClick={handleDiagnose}
          disabled={diagnosticsLoading}
          className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline disabled:opacity-50"
        >
          {diagnosticsLoading ? <><Loader2 className="w-3 h-3 animate-spin" />Diagnosing...</> : <><Sparkles className="w-3 h-3" />Diagnose</>}
        </button>
      </div>

      {/* Headline accuracy */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="WMAPE" value={fmtPct(wmapeVal)} valueClass={wmapeClass(wmapeVal)} spark={trend('wmape_pct')}
          sub="Σ|actual−forecast| ÷ Σactual · lower is better" />
        <Tile label="Bias" value={`${biasVal > 0 ? '+' : ''}${biasVal.toFixed(1)}%`} valueClass={biasClass(biasVal)} spark={trend('bias_pct')}
          sub={biasVal > 0.5 ? 'over-forecasting' : biasVal < -0.5 ? 'under-forecasting' : 'well-calibrated'} />
        <Tile label="Forecast units" value={fmtNum(accuracy.total_forecast_qty)} sub="over the matched window" />
        <Tile label="Actual units" value={fmtNum(accuracy.total_actual_qty)} sub="realized demand" />
      </div>

      {/* LLM diagnostic commentary */}
      {diagnostics && (
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2"><Sparkles className="w-4 h-4" />Diagnostic Commentary</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 space-y-3">
            <p className="text-xs leading-relaxed">{diagnostics.summary}</p>
            {diagnostics.findings.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-medium text-muted-foreground">Findings</p>
                {diagnostics.findings.map((f, i) => (
                  <div key={i} className="border rounded-sm bg-muted/30 p-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium capitalize">{f.dimension}</span>
                      <span className="text-[10px] text-muted-foreground">({f.likely_cause.replace(/_/g, ' ')})</span>
                    </div>
                    <p className="mt-0.5">{f.finding}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5"><span className="font-medium">Action:</span> {f.recommended_action}</p>
                  </div>
                ))}
              </div>
            )}
            {diagnostics.watch_list.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-medium text-muted-foreground">Watch list</p>
                <div className="overflow-auto">
                  <table className="text-[11px] w-full">
                    <thead>
                      <tr className="text-muted-foreground border-b border-border">
                        <th className="text-left font-medium py-1 px-2">Dimension</th>
                        <th className="text-left font-medium py-1 px-2">Key</th>
                        <th className="text-right font-medium py-1 px-2">WMAPE</th>
                        <th className="text-right font-medium py-1 px-2">Bias</th>
                        <th className="text-left font-medium py-1 px-2">Why</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diagnostics.watch_list.map((w, i) => (
                        <tr key={i} className="border-b border-border/50">
                          <td className="py-1 px-2 capitalize">{w.dimension}</td>
                          <td className="py-1 px-2">{w.key}</td>
                          <td className="text-right py-1 px-2 tabular-nums">{fmtPct(w.wmape_pct, 0)}</td>
                          <td className="text-right py-1 px-2 tabular-nums">{w.bias_pct > 0 ? '+' : ''}{fmtPct(w.bias_pct, 0)}</td>
                          <td className="py-1 px-2 text-muted-foreground">{w.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Projected vs realized fulfillment */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">Projected vs Realized Fulfillment</CardTitle></CardHeader>
        <CardContent className="p-4 pt-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              { label: 'Cluster Fulfillment', proj: projCf, real: realCf },
              { label: 'Zonal Fulfillment', proj: projZf, real: realZf },
            ].map(row => (
              <div key={row.label} className="border border-border rounded-sm p-3">
                <div className="text-[11px] text-muted-foreground mb-2">{row.label}</div>
                <div className="flex items-end gap-6">
                  <div>
                    <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Projected</div>
                    <div className="text-xl font-semibold text-muted-foreground">{fmtPct(row.proj)}</div>
                    <div className="text-[10px] text-muted-foreground">from forecast</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Realized</div>
                    <div className={`text-xl font-semibold ${healthClass(row.real)}`}>{fmtPct(row.real)}</div>
                    <div className="text-[10px] text-muted-foreground">from actuals</div>
                  </div>
                  <div className="ml-auto"><GapBadge projected={row.proj} realized={row.real} /></div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Breakdown */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold">Worst-offender breakdown</CardTitle>
            <div className="flex items-center gap-1">
              {(['by_zone', 'by_category', 'by_sku'] as Grain[]).map(g => (
                <button key={g} onClick={() => setGrain(g)}
                  className={`text-[11px] px-2 py-1 rounded-sm border ${grain === g ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:bg-muted/50'}`}>
                  {GRAIN_LABEL[g]}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {breakdown.length === 0 ? (
            <p className="text-xs text-muted-foreground p-4">No rows for this grain / filter.</p>
          ) : (
            <table className="text-xs w-full">
              <thead>
                <tr className="text-muted-foreground border-y border-border">
                  <th className="text-left font-medium py-1.5 px-4">{GRAIN_LABEL[grain]}</th>
                  <th className="text-right font-medium py-1.5 px-3">Forecast</th>
                  <th className="text-right font-medium py-1.5 px-3">Actual</th>
                  <th className="text-right font-medium py-1.5 px-3" title="actual − forecast (net signed difference)">Net Δ</th>
                  <th className="text-right font-medium py-1.5 px-3" title="Σ|actual_t − forecast_t| per day/node — WMAPE numerator; can be large even when Net Δ ≈ 0 due to daily cancellation">Σ|daily Δ|</th>
                  <th className="text-right font-medium py-1.5 px-3">WMAPE</th>
                  <th className="text-right font-medium py-1.5 px-4">Bias</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.slice(0, 30).map((r: any) => {
                  const netErr = r.net_error ?? (r.actual_qty - r.forecast_qty)
                  return (
                  <tr key={r.key} className="border-b border-border/50 hover:bg-muted/30">
                    <td className="py-1.5 px-4 font-medium truncate max-w-[14rem]">{r.key}</td>
                    <td className="text-right py-1.5 px-3 tabular-nums text-muted-foreground">{fmtNum(r.forecast_qty)}</td>
                    <td className="text-right py-1.5 px-3 tabular-nums">{fmtNum(r.actual_qty)}</td>
                    <td className={`text-right py-1.5 px-3 tabular-nums ${netErr > 0 ? 'text-emerald-600' : netErr < 0 ? 'text-red-600' : 'text-muted-foreground'}`}>{netErr > 0 ? '+' : ''}{fmtNum(netErr)}</td>
                    <td className="text-right py-1.5 px-3 tabular-nums text-muted-foreground">{fmtNum(r.abs_error)}</td>
                    <td className={`text-right py-1.5 px-3 tabular-nums font-medium ${wmapeClass(r.wmape_pct ?? 0)}`}>{fmtPct(r.wmape_pct, 0)}</td>
                    <td className={`text-right py-1.5 px-4 tabular-nums font-medium ${biasClass(r.bias_pct ?? 0)}`}>{r.bias_pct > 0 ? '+' : ''}{fmtPct(r.bias_pct, 0)}</td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          {breakdown.length > 30 && <p className="text-[11px] text-muted-foreground p-3">Showing top 30 of {breakdown.length} by absolute error.</p>}
        </CardContent>
      </Card>
    </div>
  )
}
