'use client'

/**
 * Stockout Watch (PRD §6.2) — prioritized at-risk action list. Union of recommendations
 * (fixable shortfalls, with the engine's chosen action) and no_feasible_source / high_risk_sku
 * insights (unfixable). Ranked by revenue-at-risk (gmv_protected); each row opens its
 * grounded DecisionBrief (PRD §7.5/§7.6).
 */

import React, { useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ChevronDown, ChevronRight, Download, PackageX, ShoppingCart, Ban, ArrowRight } from 'lucide-react'
import { briefToProse } from '@/lib/decisionBrief'
import { type GlobalFilters, matchesFilters, fmtCurrency, fmtNum, fmtPct, confidenceClass } from './commandCenter'

interface StockoutProps {
  recommendations: any[]
  exceptions: any[]
  filters: GlobalFilters
  onNavigate: (screen: string) => void
}

type CoverWindow = 3 | 7 | 14 | 0 // 0 = all

interface Row {
  kind: 'rec' | 'insight'
  id: string
  sku: string
  node: string
  doh?: number
  demand?: number
  revAtRisk?: number
  action: string
  actionTone: string
  confidence?: number
  brief?: any
  raw: any
}

export default function StockoutWatchSection({ recommendations, exceptions, filters, onNavigate }: StockoutProps) {
  const [cover, setCover] = useState<CoverWindow>(7)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const rows: Row[] = useMemo(() => {
    const recRows: Row[] = recommendations
      .filter(r => matchesFilters(r, filters))
      .filter(r => cover === 0 || (r.dest_projected_doh_before ?? 0) <= cover)
      .map(r => {
        const cands = r.candidate_actions || []
        const hasBuy = cands.some((c: any) => c.action_type === 'vendor_replenishment')
        return {
          kind: 'rec' as const,
          id: r._id || r.shortfall_uid || `${r.sku}-${r.dest_node}`,
          sku: r.sku, node: r.dest_node_name || r.dest_node,
          doh: r.dest_projected_doh_before, demand: r.dest_forecast_qty,
          revAtRisk: r.gmv_protected,
          action: hasBuy
            ? `Transfer ${fmtNum(r.transfer_qty)} (buy alt available)`
            : `Transfer ${fmtNum(r.transfer_qty)} from ${r.source_node_name || r.source_node}`,
          actionTone: 'text-primary',
          confidence: r.confidence,
          brief: r.decision_brief,
          raw: r,
        }
      })
    const insightRows: Row[] = exceptions
      .filter(e => ['no_feasible_source', 'high_risk_sku'].includes(e.exception_type || e.insight_type))
      .filter(e => matchesFilters(e, filters))
      .map((e, i) => ({
        kind: 'insight' as const,
        id: e._id || `ins-${i}`,
        sku: e.sku, node: e.node,
        action: (e.exception_type || e.insight_type) === 'no_feasible_source' ? 'No feasible source — escalate' : 'High risk — expedite',
        actionTone: 'text-red-600',
        raw: e,
      }))
    // Rank: revenue-at-risk desc; rows without a value fall to the bottom but before nothing.
    return [...recRows, ...insightRows].sort((a, b) => (b.revAtRisk ?? -1) - (a.revAtRisk ?? -1))
  }, [recommendations, exceptions, filters, cover])

  const totalRisk = rows.reduce((s, r) => s + (r.revAtRisk || 0), 0)
  const fixable = rows.filter(r => r.kind === 'rec').length

  const toggle = (set: Set<string>, id: string, setter: (s: Set<string>) => void) => {
    const next = new Set(set); next.has(id) ? next.delete(id) : next.add(id); setter(next)
  }

  const exportCsv = () => {
    const sel = rows.filter(r => selected.size === 0 || selected.has(r.id))
    const header = ['sku', 'node', 'projected_doh', 'demand_per_day', 'revenue_at_risk', 'recommended_action', 'confidence']
    const lines = sel.map(r => [r.sku, r.node, r.doh ?? '', r.demand ?? '', r.revAtRisk ?? '', r.action.replace(/,/g, ';'), r.confidence ?? ''].join(','))
    const csv = [header.join(','), ...lines].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'stockout_watch.csv'
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(a.href), 100)
  }

  return (
    <div className="p-6 space-y-4">
      {/* Header / controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Stockout Watch</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {fmtNum(rows.length)} at-risk SKU-nodes · {fmtCurrency(totalRisk)} revenue at risk · {fmtNum(fixable)} fixable by transfer
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground mr-1">Cover window</span>
          {([3, 7, 14, 0] as CoverWindow[]).map(w => (
            <button key={w} onClick={() => setCover(w)}
              className={`text-xs px-2 py-1 rounded-sm border ${cover === w ? 'bg-primary text-primary-foreground border-primary' : 'border-border hover:bg-muted/50'}`}>
              {w === 0 ? 'All' : `<${w}d`}
            </button>
          ))}
        </div>
      </div>

      {/* Bulk bar */}
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground">{selected.size > 0 ? `${selected.size} selected` : 'Select rows for bulk actions'}</span>
        <Button size="sm" variant="outline" className="h-7 rounded-sm" onClick={exportCsv}><Download className="w-3.5 h-3.5 mr-1" />Export {selected.size > 0 ? 'selected' : 'all'}</Button>
        <Button size="sm" variant="outline" className="h-7 rounded-sm" disabled={selected.size === 0} title="Batches feed the deferred Decision Workbench"><PackageX className="w-3.5 h-3.5 mr-1" />Transfer batch</Button>
        <Button size="sm" variant="outline" className="h-7 rounded-sm" disabled={selected.size === 0} title="Batches feed the deferred Decision Workbench"><ShoppingCart className="w-3.5 h-3.5 mr-1" />PO batch</Button>
      </div>

      <Card className="border shadow-none rounded-sm">
        <CardContent className="p-0 overflow-x-auto">
          <table className="text-xs w-full">
            <thead>
              <tr className="text-muted-foreground border-b border-border">
                <th className="w-8 py-2 px-3"></th>
                <th className="w-8 py-2"></th>
                <th className="text-left font-medium py-2 px-2">SKU</th>
                <th className="text-left font-medium py-2 px-2">Node</th>
                <th className="text-right font-medium py-2 px-2">Proj. DOH</th>
                <th className="text-right font-medium py-2 px-2">Demand/d</th>
                <th className="text-right font-medium py-2 px-2">Rev@Risk</th>
                <th className="text-left font-medium py-2 px-3">Recommended Action</th>
                <th className="text-right font-medium py-2 px-3">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={9} className="text-center text-muted-foreground py-8">No at-risk SKU-nodes for this filter / cover window.</td></tr>
              )}
              {rows.map(r => {
                const open = expanded.has(r.id)
                return (
                  <React.Fragment key={r.id}>
                    <tr className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-2 px-3"><input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(selected, r.id, setSelected)} /></td>
                      <td className="py-2">
                        <button onClick={() => toggle(expanded, r.id, setExpanded)} className="text-muted-foreground hover:text-foreground" disabled={!r.brief && r.kind === 'rec' ? false : !r.brief}>
                          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px]">{r.sku}</td>
                      <td className="py-2 px-2">{r.node}</td>
                      <td className={`py-2 px-2 text-right tabular-nums ${(r.doh ?? 99) < 1 ? 'text-red-600 font-medium' : ''}`}>{r.doh !== undefined ? `${r.doh}d` : '—'}</td>
                      <td className="py-2 px-2 text-right tabular-nums">{fmtNum(r.demand)}</td>
                      <td className="py-2 px-2 text-right tabular-nums font-medium">{fmtCurrency(r.revAtRisk)}</td>
                      <td className={`py-2 px-3 ${r.actionTone}`}>{r.action}</td>
                      <td className={`py-2 px-3 text-right tabular-nums ${confidenceClass(r.confidence)}`}>{r.confidence !== undefined ? fmtPct(r.confidence * 100, 0) : '—'}</td>
                    </tr>
                    {open && (
                      <tr className="bg-muted/20 border-b border-border/50">
                        <td colSpan={9} className="px-6 py-3">
                          {r.brief ? <BriefView brief={r.brief} /> : (
                            <p className="text-xs text-muted-foreground">{r.raw.description || 'No decision brief available.'} {r.raw.suggested_action ? `— ${r.raw.suggested_action}` : ''}</p>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  )
}

function BriefView({ brief }: { brief: any }) {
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
            <ul className="space-y-0.5">
              {brief.alternatives.map((a: any, i: number) => (
                <li key={i} className="flex justify-between"><span>{a.action_type.replace(/_/g, ' ')}</span><span className="text-muted-foreground">{a.feasible_qty ? `${fmtNum(a.feasible_qty)}u` : ''}{a.net_benefit !== undefined ? ` · net ${fmtCurrency(a.net_benefit)}` : ''}</span></li>
              ))}
            </ul>
          )}
          <div className="mt-2 text-[11px] text-muted-foreground">
            Confidence factors — severity {f.shortfall_severity}, source margin {f.source_surplus_margin}, lead-time slack {f.lead_time_slack}, data {f.data_completeness}{f.capped_by_flag ? ` · capped: ${f.capped_by_flag}` : ''}
          </div>
        </div>
      </div>
      {(brief.rejected_sources || []).length > 0 && (
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">Why other sources were rejected</div>
          <ul className="space-y-0.5">
            {brief.rejected_sources.slice(0, 6).map((s: any, i: number) => (
              <li key={i}><span className="font-medium">{s.node_name}</span> — {String(s.rejection_reason).replace(/_/g, ' ')}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
