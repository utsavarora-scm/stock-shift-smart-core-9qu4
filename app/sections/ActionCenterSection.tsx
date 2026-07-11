'use client'

/**
 * Action Center (PRD remediation §4, §7b-D, UX pass) — browsable + actionable worklist over the
 * inventory bands, plus three launchable WORKFLOW popups (Auto-pilot / Critical Review / Analyse).
 * Main page: smart filters (band / action / status), sort on every column, check-all + bulk
 * stage/approve/drop/unstage, color-themed bands, staged tray. Excess → Excess Radar.
 * The deterministic agent (lib/actionPlanner) recommends one action per SKU-node; auto-execute deferred.
 */

import React, { useCallback, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { ChevronDown, ChevronRight, ChevronsUpDown, ArrowUp, ArrowDown, Download, Calendar, ArrowLeftRight, ShoppingCart, ClipboardList, ShieldAlert, Lock, Check, X, Zap, Layers, GitBranch, ScanSearch } from 'lucide-react'
import { planAction } from '@/lib/actionPlanner'
import { REVIEW_FREQUENCY_OPTIONS, DEFAULT_REVIEW_FREQ_DAYS } from '@/lib/metrics'
import { buildRaisePoTree, buildPoDecisionTree } from '@/lib/poDecisionNode'
import { recomputeRaisePo } from '@/lib/recompute'
import { XRayPanel } from './xray/XRayPanel'
import { TrustMarker } from './xray/TrustMarker'
import type { ActionType, NodePosition } from '@/lib/types'
import { type GlobalFilters, matchesFilters, fmtCurrency, fmtNum, fmtPct, confidenceClass, BriefView, isLegacyRun, LegacyRunBanner } from './commandCenter'

interface ActionCenterProps {
  run: any | null
  nodeStates: any[]
  recommendations: any[]
  filters: GlobalFilters
  onNavigate: (screen: string) => void
  model?: string
}

type Mode = 'autopilot' | 'critical' | 'analyse'
type SortField = 'sku' | 'node' | 'band' | 'cover' | 'action' | 'risk' | 'conf'
type Status = 'pending' | 'approved' | 'dropped' | 'staged'

const ROW_CAP = 300

function recLeadTimeDays(rec: any): number | undefined {
  if (!rec?.dispatch_date || !rec?.arrival_date) return undefined
  const dispatch = new Date(rec.dispatch_date).getTime()
  const arrival = new Date(rec.arrival_date).getTime()
  if (!Number.isFinite(dispatch) || !Number.isFinite(arrival)) return undefined
  return Math.max(1, Math.round((arrival - dispatch) / 86400000))
}

const ACTION_META: Record<ActionType, { label: string; icon: any; tone: string }> = {
  schedule_appointment: { label: 'Schedule appointment', icon: Calendar, tone: 'text-blue-600' },
  transfer: { label: 'Transfer', icon: ArrowLeftRight, tone: 'text-primary' },
  raise_po: { label: 'Raise PO', icon: ShoppingCart, tone: 'text-blue-600' },
  bridge_transfer_plus_po: { label: 'Bridge + PO', icon: GitBranch, tone: 'text-violet-600' },
  redeploy: { label: 'Redeploy', icon: ArrowLeftRight, tone: 'text-emerald-600' },
  liquidate: { label: 'Liquidate', icon: ShoppingCart, tone: 'text-red-600' },
  none: { label: '—', icon: ClipboardList, tone: 'text-muted-foreground' },
}

// Color theme per band (PRD UX: highlight Critical / Replenish / Healthy).
const BAND: Record<string, { label: string; badge: string; bar: string }> = {
  below_ss: { label: 'Critical', badge: 'border-red-300 text-red-700 bg-red-50', bar: 'border-l-2 border-l-red-500' },
  below_norm: { label: 'Replenish', badge: 'border-amber-300 text-amber-700 bg-amber-50', bar: 'border-l-2 border-l-amber-500' },
  healthy: { label: 'Healthy', badge: 'border-emerald-300 text-emerald-700 bg-emerald-50', bar: 'border-l-2 border-l-emerald-500' },
}

const SEV = (s: string) => ({ critical: 0, high: 1, medium: 2, low: 3 }[s] ?? 4)
const BAND_RANK = (p: string) => ({ below_ss: 0, below_norm: 1, healthy: 2 }[p] ?? 3)

export default function ActionCenterSection({ run, nodeStates, recommendations, filters, onNavigate, model }: ActionCenterProps) {
  const [reviewFreq, setReviewFreq] = useState(DEFAULT_REVIEW_FREQ_DAYS)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [staged, setStaged] = useState<Set<string>>(new Set())
  const [approved, setApproved] = useState<Set<string>>(new Set())
  const [dropped, setDropped] = useState<Set<string>>(new Set())
  const [workflow, setWorkflow] = useState<Mode | null>(null)
  const [reasonModal, setReasonModal] = useState<{ id: string; recId?: string; disposition: 'approve' | 'drop' } | null>(null)
  // Smart filters
  const [fBand, setFBand] = useState<'all' | NodePosition>('all')
  const [fAction, setFAction] = useState<'all' | ActionType>('all')
  const [fStatus, setFStatus] = useState<'all' | Status>('all')
  const [sort, setSort] = useState<{ field: SortField; dir: 'asc' | 'desc' }>({ field: 'band', dir: 'asc' })

  const recByKey = useMemo(() => {
    const m = new Map<string, any>()
    recommendations.forEach(r => m.set(`${r.dest_node}__${r.sku}`, r))
    return m
  }, [recommendations])

  const statusOf = useCallback((id: string): Status => approved.has(id) ? 'approved' : dropped.has(id) ? 'dropped' : staged.has(id) ? 'staged' : 'pending', [approved, dropped, staged])

  // All actionable rows with live-recomputed action.
  const allRows = useMemo(() => nodeStates
    .filter(n => n.position !== 'excess')
    .filter(n => matchesFilters(n, filters))
    .map(n => {
      const rec = recByKey.get(`${n.node_id}__${n.sku}`)
      const linkedTransfer = Boolean(rec)
      const transferLt = recLeadTimeDays(rec) ?? n.transfer_lt
      const transferCostPerUnit = rec?.lane_cost_per_unit ?? n.transfer_cost_per_unit
      const input = {
        band: n.position, effectiveStock: n.current_stock, ssUnits: n.safety_stock_units, normUnits: n.norm_units,
        normDoh: n.norm_doh, avgDailyDemand: n.avg_daily_demand, nationalSufficient: n.national_sufficient,
        openPoQty: n.open_po_qty, viableTransfer: Boolean(n.viable_transfer) || linkedTransfer, reviewFreqDays: reviewFreq,
        transferCostPerUnit, marginPerUnit: n.margin_per_unit, vendorLeadDays: n.vendor_lead_days, transferLt,
      }
      const a = planAction(input)
      const action = linkedTransfer && a.action === 'transfer'
        ? {
            ...a,
            qty: Number(rec.transfer_qty || a.qty),
            rationale: `${a.rationale} Linked transfer recommendation: ${rec.source_node_name || rec.source_node} -> ${rec.dest_node_name || rec.dest_node}, ${fmtNum(rec.transfer_qty)}u arriving ${rec.arrival_date}.`,
          }
        : a
      return { n, rec, a: action, input, id: n._id || `${n.node_id}-${n.sku}`, conf: rec?.confidence as number | undefined }
    })
    .filter(r => r.a.action !== 'none'), [nodeStates, recByKey, filters, reviewFreq])

  const autopilotScope = useCallback((r: any) => r.a.autoEligible && !r.a.requiresApproval && (r.conf === undefined || r.conf >= 0.5), [])
  const criticalScope = useCallback((r: any) => r.a.requiresApproval, [])

  // Apply smart filters + sort for the main table.
  const rows = useMemo(() => {
    let rs = allRows
    if (fBand !== 'all') rs = rs.filter(r => r.n.position === fBand)
    if (fAction !== 'all') rs = rs.filter(r => r.a.action === fAction)
    if (fStatus !== 'all') rs = rs.filter(r => statusOf(r.id) === fStatus)
    const acc: Record<SortField, (r: any) => any> = {
      sku: r => r.n.sku, node: r => r.n.node_name || r.n.node_id, band: r => BAND_RANK(r.n.position) * 10 + SEV(r.a.severity),
      cover: r => r.n.national_cover_days ?? 0, action: r => r.a.action, risk: r => r.n.risk_value ?? 0, conf: r => r.conf ?? -1,
    }
    const f = acc[sort.field]
    const sorted = [...rs].sort((a, b) => {
      const va = f(a), vb = f(b)
      const cmp = typeof va === 'string' ? String(va).localeCompare(String(vb)) : (va - vb)
      return sort.dir === 'asc' ? cmp : -cmp
    })
    return sorted
  }, [allRows, fBand, fAction, fStatus, sort, statusOf])

  const counts = useMemo(() => {
    let critical = 0, replenish = 0, autopilot = 0
    allRows.forEach(r => { if (r.a.requiresApproval) critical++; else if (r.n.position === 'below_norm') replenish++; if (autopilotScope(r)) autopilot++ })
    return { critical, replenish, autopilot }
  }, [allRows, autopilotScope])

  const actionTypesPresent = useMemo(() => Array.from(new Set(allRows.map(r => r.a.action))) as ActionType[], [allRows])

  const visible = rows.slice(0, ROW_CAP)
  const toggle = (set: Set<string>, id: string, setter: (s: Set<string>) => void) => { const n = new Set(set); n.has(id) ? n.delete(id) : n.add(id); setter(n) }
  const addAll = (ids: string[], cur: Set<string>, setter: (s: Set<string>) => void) => setter(new Set([...Array.from(cur), ...ids]))
  const removeAll = (ids: string[], cur: Set<string>, setter: (s: Set<string>) => void) => { const n = new Set(cur); ids.forEach(i => n.delete(i)); setter(n) }
  const allVisibleSelected = visible.length > 0 && visible.every(r => selected.has(r.id))
  const toggleAll = () => allVisibleSelected ? removeAll(visible.map(r => r.id), selected, setSelected) : addAll(visible.map(r => r.id), selected, setSelected)

  const stagedRows = allRows.filter(r => staged.has(r.id))
  const stagedSummary = useMemo(() => {
    const m = new Map<string, { count: number; qty: number }>()
    stagedRows.forEach(r => { const e = m.get(r.a.action) || { count: 0, qty: 0 }; e.count++; e.qty += (r.a.qty || 0) + (r.a.bridgeQty || 0); m.set(r.a.action, e) })
    return Array.from(m.entries())
  }, [stagedRows])

  const exportCsv = (which: any[], name: string) => {
    const header = ['sku', 'node', 'band', 'action', 'qty', 'bridge_qty', 'national_cover_days', 'risk_value', 'confidence', 'status', 'rationale']
    const lines = which.map((r: any) => [r.n.sku, r.n.node_name || r.n.node_id, r.n.position, r.a.action, r.a.qty, r.a.bridgeQty, r.n.national_cover_days, r.n.risk_value ?? '', r.conf ?? '', statusOf(r.id), `"${(r.a.rationale || '').replace(/"/g, "'")}"`].join(','))
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const el = document.createElement('a'); el.href = URL.createObjectURL(blob); el.download = name
    document.body.appendChild(el); el.click(); document.body.removeChild(el); setTimeout(() => URL.revokeObjectURL(el.href), 100)
  }

  const SortTh = ({ field, label, align = 'left' }: { field: SortField; label: string; align?: 'left' | 'right' }) => (
    <th className={`font-medium py-2 px-2 text-${align} cursor-pointer select-none hover:text-foreground`} onClick={() => setSort(s => ({ field, dir: s.field === field && s.dir === 'asc' ? 'desc' : 'asc' }))}>
      <span className={`inline-flex items-center gap-1 ${align === 'right' ? 'flex-row-reverse' : ''}`}>{label}
        {sort.field === field ? (sort.dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ChevronsUpDown className="w-3 h-3 opacity-40" />}</span>
    </th>
  )

  const ActionCell = ({ a }: { a: any }) => {
    const meta = ACTION_META[a.action as ActionType]; const Icon = meta.icon
    const q = a.action === 'bridge_transfer_plus_po' ? `${fmtNum(a.bridgeQty)}u xfer + ${fmtNum(a.qty)}u PO` : a.qty > 0 ? `${fmtNum(a.qty)}u` : ''
    return <span className={`inline-flex items-center gap-1 ${meta.tone}`}><Icon className="w-3.5 h-3.5" />{meta.label}{q ? ` ${q}` : ''}{a.requiresApproval && <Badge variant="outline" className="ml-1 text-[9px] border-red-300 text-red-600">approve</Badge>}</span>
  }

  const StatusCell = ({ id, recId }: { id: string; recId?: string }) => {
    const st = statusOf(id)
    if (st === 'pending') return (
      <div className="flex items-center gap-1">
        <Button size="sm" className="h-6 rounded-sm text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white px-2" onClick={() => setReasonModal({ id, recId, disposition: 'approve' })}><Check className="w-3 h-3 mr-0.5" />Approve</Button>
        <Button size="sm" variant="outline" className="h-6 rounded-sm text-[11px] border-red-300 text-red-600 hover:bg-red-50 px-2" onClick={() => setReasonModal({ id, recId, disposition: 'drop' })}><X className="w-3 h-3 mr-0.5" />Drop</Button>
      </div>
    )
    const cls = st === 'approved' ? 'border-emerald-300 text-emerald-700 bg-emerald-50' : st === 'staged' ? 'border-primary/40 text-primary bg-primary/5' : 'border-muted text-muted-foreground'
    return <span className="flex items-center gap-1"><Badge variant="outline" className={`text-[10px] ${cls}`}>{st}</Badge><button className="text-[10px] text-muted-foreground hover:underline" onClick={() => { setApproved(p => { const n = new Set(p); n.delete(id); return n }); setDropped(p => { const n = new Set(p); n.delete(id); return n }); setStaged(p => { const n = new Set(p); n.delete(id); return n }) }}>undo</button></span>
  }

  return (
    <div className="p-6 space-y-4">
      {isLegacyRun(run, nodeStates) && <LegacyRunBanner onNavigate={onNavigate} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Action Center</h2>
          <p className="text-xs text-muted-foreground mt-0.5">{counts.critical} critical · {counts.replenish} replenish · {counts.autopilot} auto-pilot-eligible · {allRows.length} total actions</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground">PO review</span>
          <Select value={String(reviewFreq)} onValueChange={v => setReviewFreq(Number(v))}>
            <SelectTrigger className="h-7 text-xs w-32 rounded-sm"><SelectValue /></SelectTrigger>
            <SelectContent>{REVIEW_FREQUENCY_OPTIONS.map(o => <SelectItem key={o.days} value={String(o.days)}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>

      {/* Workflow launchers */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-muted-foreground mr-1">Workflows:</span>
        <Button size="sm" className="h-8 rounded-sm bg-primary text-primary-foreground" onClick={() => setWorkflow('autopilot')}><Zap className="w-3.5 h-3.5 mr-1" />Auto-pilot ({counts.autopilot})</Button>
        <Button size="sm" variant="outline" className="h-8 rounded-sm border-red-300 text-red-700" onClick={() => setWorkflow('critical')}><ShieldAlert className="w-3.5 h-3.5 mr-1" />Critical Review ({counts.critical})</Button>
        <Button size="sm" variant="outline" className="h-8 rounded-sm" onClick={() => setWorkflow('analyse')}><Layers className="w-3.5 h-3.5 mr-1" />Analyse ({allRows.length})</Button>
      </div>

      {/* Smart filters */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-muted-foreground">Filters</span>
        <Select value={fBand} onValueChange={(v: any) => setFBand(v)}>
          <SelectTrigger className="h-7 text-xs w-36 rounded-sm"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Band: All</SelectItem><SelectItem value="below_ss">Critical</SelectItem><SelectItem value="below_norm">Replenish</SelectItem><SelectItem value="healthy">Healthy</SelectItem></SelectContent>
        </Select>
        <Select value={fAction} onValueChange={(v: any) => setFAction(v)}>
          <SelectTrigger className="h-7 text-xs w-40 rounded-sm"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Action: All</SelectItem>{actionTypesPresent.map(at => <SelectItem key={at} value={at}>{ACTION_META[at].label}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={fStatus} onValueChange={(v: any) => setFStatus(v)}>
          <SelectTrigger className="h-7 text-xs w-36 rounded-sm"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">Status: All</SelectItem><SelectItem value="pending">Pending</SelectItem><SelectItem value="approved">Approved</SelectItem><SelectItem value="dropped">Dropped</SelectItem><SelectItem value="staged">Staged</SelectItem></SelectContent>
        </Select>
        {(fBand !== 'all' || fAction !== 'all' || fStatus !== 'all') && <button className="text-[11px] text-primary hover:underline" onClick={() => { setFBand('all'); setFAction('all'); setFStatus('all') }}>Clear</button>}
        <span className="text-[11px] text-muted-foreground ml-auto">Excess → <button onClick={() => onNavigate('excess')} className="text-primary hover:underline">Excess Radar</button></span>
      </div>

      {/* Bulk bar */}
      <div className="flex flex-wrap items-center gap-2 text-xs min-h-[28px]">
        <span className="text-muted-foreground">{selected.size > 0 ? `${selected.size} selected` : `${rows.length} rows`}</span>
        <Button size="sm" className="h-7 rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white" disabled={selected.size === 0} onClick={() => { removeAll(Array.from(selected), dropped, setDropped); addAll(Array.from(selected), approved, setApproved); setSelected(new Set()) }}><Check className="w-3.5 h-3.5 mr-1" />Approve</Button>
        <Button size="sm" variant="outline" className="h-7 rounded-sm border-red-300 text-red-600" disabled={selected.size === 0} onClick={() => { addAll(Array.from(selected), dropped, setDropped); setSelected(new Set()) }}><X className="w-3.5 h-3.5 mr-1" />Drop</Button>
        <Button size="sm" variant="outline" className="h-7 rounded-sm" disabled={selected.size === 0} onClick={() => { addAll(Array.from(selected), staged, setStaged); setSelected(new Set()) }}><Zap className="w-3.5 h-3.5 mr-1" />Stage</Button>
        <Button size="sm" variant="outline" className="h-7 rounded-sm" disabled={selected.size === 0} onClick={() => { removeAll(Array.from(selected), staged, setStaged); setSelected(new Set()) }}>Unstage</Button>
        <Button size="sm" variant="outline" className="h-7 rounded-sm" onClick={() => exportCsv(rows, 'action_center.csv')}><Download className="w-3.5 h-3.5 mr-1" />Export</Button>
      </div>

      {/* Staged tray */}
      {staged.size > 0 && (
        <Card className="border shadow-none rounded-sm bg-primary/5">
          <CardContent className="p-3 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-medium flex items-center gap-1"><Zap className="w-3.5 h-3.5 text-primary" />Staged ({staged.size})</span>
            {stagedSummary.map(([act, s]) => <span key={act} className="text-muted-foreground">{ACTION_META[act as ActionType]?.label || act}: {s.count} · {fmtNum(s.qty)}u</span>)}
            <div className="ml-auto flex items-center gap-2">
              <Button size="sm" variant="outline" className="h-6 rounded-sm text-[11px]" onClick={() => exportCsv(stagedRows, 'staged_actions.csv')}>Export queue</Button>
              <Button size="sm" variant="outline" className="h-6 rounded-sm text-[11px]" onClick={() => setStaged(new Set())}>Unstage all</Button>
              <Button size="sm" variant="outline" className="h-6 rounded-sm text-[11px] opacity-50 cursor-not-allowed" disabled title="Automated execution is deferred (PRD §6)"><Lock className="w-3 h-3 mr-1" />Execute (deferred)</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border shadow-none rounded-sm">
        <CardContent className="p-0 overflow-x-auto">
          <table className="text-xs w-full">
            <thead>
              <tr className="text-muted-foreground border-b border-border">
                <th className="w-8 py-2 px-3"><input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} title="Select all" /></th>
                <th className="w-6 py-2"></th>
                <SortTh field="sku" label="SKU" />
                <SortTh field="node" label="Node" />
                <SortTh field="band" label="Band" />
                <th className="text-right font-medium py-2 px-2">Eff / SS / Norm</th>
                <SortTh field="cover" label="Nat. cover" align="right" />
                <SortTh field="action" label="Recommended Action" />
                <SortTh field="risk" label="Rev@Risk" align="right" />
                <SortTh field="conf" label="Conf." align="right" />
                <th className="text-left font-medium py-2 px-3">Disposition</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && <tr><td colSpan={11} className="text-center text-muted-foreground py-8">No actions for the current filters.</td></tr>}
              {visible.map(({ n, rec, a, input, id, conf }) => {
                const open = expanded.has(id); const band = BAND[n.position]; const isDropped = dropped.has(id)
                const xrayable = a.action === 'raise_po' || (a.action === 'transfer' && Boolean(rec?.decision_brief))
                return (
                  <React.Fragment key={id}>
                    <tr className={`border-b border-border/50 hover:bg-muted/30 ${band?.bar || ''} ${isDropped ? 'opacity-40' : ''}`}>
                      <td className="py-2 px-3"><input type="checkbox" checked={selected.has(id)} onChange={() => toggle(selected, id, setSelected)} /></td>
                      <td className="py-2"><button onClick={() => toggle(expanded, id, setExpanded)} className="text-muted-foreground hover:text-foreground">{open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</button></td>
                      <td className="py-2 px-2 font-mono text-[11px]">{n.sku}</td>
                      <td className="py-2 px-2">{n.node_name || n.node_id}</td>
                      <td className="py-2 px-2">{band && <Badge variant="outline" className={`text-[10px] ${band.badge}`}>{band.label}</Badge>}</td>
                      <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{fmtNum(n.current_stock)} <span className="text-muted-foreground">/ {fmtNum(n.safety_stock_units)} / {fmtNum(n.norm_units)}</span></td>
                      <td className={`py-2 px-2 text-right tabular-nums ${n.national_sufficient ? 'text-emerald-600' : 'text-muted-foreground'}`}>{fmtNum(n.national_cover_days)}d</td>
                      <td className="py-2 px-2">
                        <span className="inline-flex items-center gap-1.5">
                          <TrustMarker flags={n.anomaly_flags} />
                          <ActionCell a={a} />
                          {xrayable && (
                            <button
                              title="X-Ray this number"
                              className="text-muted-foreground hover:text-foreground"
                              onClick={() => toggle(expanded, id, setExpanded)}
                            >
                              <ScanSearch className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">{fmtCurrency(n.risk_value)}</td>
                      <td className={`py-2 px-2 text-right tabular-nums ${confidenceClass(conf)}`}>{conf !== undefined ? fmtPct(conf * 100, 0) : '—'}</td>
                      <td className="py-2 px-3"><StatusCell id={id} recId={rec?._id} /></td>
                    </tr>
                    {open && <tr className="bg-muted/20 border-b border-border/50"><td colSpan={11} className="px-6 py-3 space-y-3">
                      <p className="text-xs"><span className="font-medium">Recommended:</span> {a.rationale}</p>
                      {rec?.decision_brief ? <BriefView brief={rec.decision_brief} /> : <p className="text-xs text-muted-foreground">No transfer DecisionBrief (action is PO/appointment-side).</p>}
                      {a.action === 'raise_po' && (
                        <XRayPanel
                          tree={buildRaisePoTree({ input, action: a, nodeId: n.node_id, sku: n.sku, effective: n.effective_stock_breakdown, sourcesPresent: n.sources_present, destAnomalyFlags: n.anomaly_flags })}
                          kind="buy"
                          model={model}
                          audit={{
                            run_id: run?._id || '',
                            recommendation_id: `${n.node_id}@${n.sku}:raise_po`,
                            sku: n.sku,
                            node: n.node_id,
                            system_value: a.qty,
                            recompute: (corr) => recomputeRaisePo(input, corr),
                          }}
                        />
                      )}
                      {a.action === 'transfer' && rec?.decision_brief && (
                        <XRayPanel tree={buildPoDecisionTree({ rec, destAnomalyFlags: rec.anomaly_flags })} kind="transfer" model={model} />
                      )}
                    </td></tr>}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
          {rows.length > ROW_CAP && <div className="text-[11px] text-muted-foreground px-4 py-2 border-t border-border">Showing {ROW_CAP} of {rows.length} — refine filters to narrow.</div>}
        </CardContent>
      </Card>

      {/* Workflow popups */}
      <WorkflowDialog
        mode={workflow} onClose={() => setWorkflow(null)}
        rows={workflow === 'autopilot' ? allRows.filter(autopilotScope) : workflow === 'critical' ? allRows.filter(criticalScope) : allRows}
        staged={staged} approved={approved} dropped={dropped}
        onStage={(ids) => addAll(ids, staged, setStaged)} onApprove={(ids) => { removeAll(ids, dropped, setDropped); addAll(ids, approved, setApproved) }} onDrop={(ids) => addAll(ids, dropped, setDropped)}
      />

      {/* Override reason picker */}
      <ReasonModal
        modal={reasonModal}
        onConfirm={(reason, note) => {
          if (!reasonModal) return
          const { id, recId, disposition } = reasonModal
          if (disposition === 'approve') {
            dropped.has(id) && toggle(dropped, id, setDropped)
            toggle(approved, id, setApproved)
          } else {
            toggle(dropped, id, setDropped)
          }
          if (recId) {
            fetch('/api/recommendations', {
              method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
              body: JSON.stringify({ id: recId, status: disposition === 'approve' ? 'approved' : 'rejected', disposition_reason: reason, disposition_note: note }),
            }).catch(() => {})
          }
          setReasonModal(null)
        }}
        onCancel={() => setReasonModal(null)}
      />
    </div>
  )
}

const APPROVE_REASONS = [
  { value: 'agree_with_recommendation', label: 'Agree with recommendation' },
  { value: 'cost_acceptable', label: 'Cost is acceptable' },
  { value: 'priority_override', label: 'Overriding for priority' },
]
const DROP_REASONS = [
  { value: 'cost_too_high', label: 'Transfer cost too high' },
  { value: 'not_feasible', label: 'Not operationally feasible' },
  { value: 'situation_resolved', label: 'Stock situation already resolved' },
  { value: 'data_incorrect', label: 'Input data is incorrect' },
  { value: 'will_handle_manually', label: 'Will handle manually' },
]

function ReasonModal({ modal, onConfirm, onCancel }: {
  modal: { id: string; recId?: string; disposition: 'approve' | 'drop' } | null
  onConfirm: (reason: string, note: string) => void
  onCancel: () => void
}) {
  const [reason, setReason] = React.useState('')
  const [note, setNote] = React.useState('')
  React.useEffect(() => { if (modal) { setReason(''); setNote('') } }, [modal])
  if (!modal) return null
  const options = modal.disposition === 'approve' ? APPROVE_REASONS : DROP_REASONS
  const title = modal.disposition === 'approve' ? 'Why are you approving?' : 'Why are you dropping?'
  return (
    <Dialog open={!!modal} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-sm">{title}</DialogTitle>
          <DialogDescription className="text-xs">Optional — captures context for the learning loop (PRD §7.7).</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {options.map(o => (
            <label key={o.value} className="flex items-center gap-2 text-xs cursor-pointer hover:bg-muted/40 rounded-sm px-2 py-1.5">
              <input type="radio" name="reason" value={o.value} checked={reason === o.value} onChange={() => setReason(o.value)} className="accent-primary" />
              {o.label}
            </label>
          ))}
          <textarea
            placeholder="Additional note (optional)"
            value={note}
            onChange={e => setNote(e.target.value)}
            rows={2}
            className="w-full text-xs border border-border rounded-sm px-2 py-1.5 resize-none focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
        <DialogFooter className="gap-2">
          <Button size="sm" variant="outline" className="rounded-sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" className={`rounded-sm ${modal.disposition === 'approve' ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'border-red-300 text-red-600'}`} variant={modal.disposition === 'drop' ? 'outline' : 'default'} onClick={() => onConfirm(reason, note)}>
            {modal.disposition === 'approve' ? <><Check className="w-3 h-3 mr-1" />Approve</> : <><X className="w-3 h-3 mr-1" />Drop</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WorkflowDialog({ mode, onClose, rows, staged, approved, dropped, onStage, onApprove, onDrop }: {
  mode: Mode | null; onClose: () => void; rows: any[]
  staged: Set<string>; approved: Set<string>; dropped: Set<string>
  onStage: (ids: string[]) => void; onApprove: (ids: string[]) => void; onDrop: (ids: string[]) => void
}) {
  if (!mode) return null
  const HEAD: Record<Mode, { title: string; desc: string }> = {
    autopilot: { title: 'Auto-pilot', desc: 'These are the logical / only next step and are eligible for automation (PO top-ups, scheduling, economical transfers). Stage them for the automation queue — execution stays gated/deferred until enabled.' },
    critical: { title: 'Critical Review', desc: 'These SKU-nodes are below safety stock. Each needs manual approval before action — review the recommendation and approve, or drop to handle separately.' },
    analyse: { title: 'Analyse', desc: 'Every recommended action. Approve or drop individually or in bulk; expand any row on the main table for its grounded explanation.' },
  }
  const head = HEAD[mode]
  const ids = rows.map(r => r.id)
  const pending = rows.filter(r => !approved.has(r.id) && !dropped.has(r.id) && !(mode === 'autopilot' && staged.has(r.id)))
  return (
    <Dialog open={!!mode} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{head.title} — {rows.length} item{rows.length === 1 ? '' : 's'}</DialogTitle>
          <DialogDescription className="text-xs">{head.desc}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto border border-border rounded-sm">
          <table className="text-xs w-full">
            <thead><tr className="text-muted-foreground border-b border-border sticky top-0 bg-card"><th className="text-left font-medium py-1.5 px-2">SKU</th><th className="text-left font-medium py-1.5 px-2">Node</th><th className="text-left font-medium py-1.5 px-2">Action</th><th className="text-right font-medium py-1.5 px-2">Risk</th><th className="text-left font-medium py-1.5 px-2">Status</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={5} className="text-center text-muted-foreground py-6">Nothing in this workflow right now.</td></tr>}
              {rows.map(r => {
                const meta = ACTION_META[r.a.action as ActionType]
                const st = approved.has(r.id) ? 'approved' : dropped.has(r.id) ? 'dropped' : staged.has(r.id) ? 'staged' : 'pending'
                return (
                  <tr key={r.id} className="border-b border-border/50">
                    <td className="py-1.5 px-2 font-mono text-[11px]">{r.n.sku}</td>
                    <td className="py-1.5 px-2">{r.n.node_name || r.n.node_id}</td>
                    <td className={`py-1.5 px-2 ${meta.tone}`}>{meta.label}{r.a.qty ? ` ${fmtNum(r.a.qty)}u` : ''}{r.a.bridgeQty ? ` +${fmtNum(r.a.bridgeQty)}u xfer` : ''}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums">{fmtCurrency(r.n.risk_value)}</td>
                    <td className="py-1.5 px-2">
                      {st !== 'pending' ? <Badge variant="outline" className="text-[10px]">{st}</Badge> : mode === 'autopilot'
                        ? <Button size="sm" variant="outline" className="h-5 rounded-sm text-[10px]" onClick={() => onStage([r.id])}>Stage</Button>
                        : <span className="flex gap-1"><Button size="sm" className="h-5 rounded-sm text-[10px] bg-emerald-600 text-white px-1.5" onClick={() => onApprove([r.id])}>Approve</Button><Button size="sm" variant="outline" className="h-5 rounded-sm text-[10px] border-red-300 text-red-600 px-1.5" onClick={() => onDrop([r.id])}>Drop</Button></span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <DialogFooter className="gap-2">
          {mode === 'autopilot' && <Button size="sm" className="rounded-sm" disabled={pending.length === 0} onClick={() => { onStage(pending.map(r => r.id)); onClose() }}><Zap className="w-3.5 h-3.5 mr-1" />Stage all ({pending.length})</Button>}
          {mode !== 'autopilot' && <>
            <Button size="sm" variant="outline" className="rounded-sm border-red-300 text-red-600" disabled={pending.length === 0} onClick={() => { onDrop(pending.map(r => r.id)) }}>Drop all</Button>
            <Button size="sm" className="rounded-sm bg-emerald-600 hover:bg-emerald-700 text-white" disabled={pending.length === 0} onClick={() => { onApprove(pending.map(r => r.id)); onClose() }}><Check className="w-3.5 h-3.5 mr-1" />Approve all ({pending.length})</Button>
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
