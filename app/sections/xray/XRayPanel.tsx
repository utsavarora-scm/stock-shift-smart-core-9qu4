'use client'

/**
 * Step 5A — generic, read-only X-Ray drill-down panel over a ValueNode tree (X-Ray Vision §8).
 *
 * ONE panel, mounted on BOTH wedge surfaces (transfer rec + Action Center raise_po). It renders:
 * the root number (read from node.value via xrayFormat — NEVER recomputed here), its formula, the
 * recursive drill from inputs[] down to raw leaves, each leaf's provenance + trust as passive flags, the
 * counterfactual, and (transfer) the alternatives. Plus a grounded chat that answers ONLY from the tree.
 *
 * No recompute, no corrections, no logging — that is all 5B. Anomaly flags are not wired in 5A (the leaf
 * builders aren't fed dqFlag/outlierCtx here), so the panel shows a "checks arrive in 5B" note rather than
 * implying "all clear".
 */

import React, { useState, useRef, useEffect, useMemo, useContext } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { ScanSearch, ShieldAlert, AlertTriangle, Send, Loader2, MessageSquare, ChevronDown, ChevronRight, Check, X, RotateCcw } from 'lucide-react'
import { callAIAgent } from '@/lib/aiAgent'
import { formatNodeValue, formatProvenance, isDefaultedInput } from '@/lib/xrayFormat'
import { buildDispositionRecord } from '@/lib/overrideCapture'
import { isRecomputableLeaf, roleOf, type LeafCorrection } from '@/lib/recompute'
import { OVERRIDE_REASON_CODES, type OverrideReasonCode } from '@/lib/overrideReasons'
import type { InputCorrection, ValueNode } from '@/lib/types'

export interface XRayTree {
  root: ValueNode
  nodes: Record<string, ValueNode>
  /** Set by the legacy fallback builders — the panel shows a "regenerate" hint when true. */
  degraded?: boolean
}

/**
 * Step 2 — the two-way audit hook. When present, the panel lets a planner correct a leaf, re-runs the
 * wedge live via `recompute` (STEP 1, the SAME engine formula — never a second derivation), and on a
 * disposition POSTs a DispositionRecord. system_value is the engine number; recomputed_value is what
 * recompute() returns for the active corrections.
 */
export interface XRayAudit {
  run_id: string
  recommendation_id: string
  sku: string
  node?: string
  system_value: number
  recompute: (corrections: LeafCorrection[]) => number
}

/** Per-leaf correction draft, shared down the tree so any correctable leaf row can edit it. */
interface CorrectionState {
  enabled: boolean
  kind: 'transfer' | 'buy'
  draft: Record<string, string>
  set: (leafId: string, raw: string) => void
}
const CorrectionContext = React.createContext<CorrectionState | null>(null)

/** A leaf is correctable when the recompute kernel folds its role AND its id is entity-qualified
 *  (`${node}@${sku}:role`, the DispositionRecord leaf-id shape) — excludes config constants. */
function leafCorrectable(ctx: CorrectionState | null, leafId: string): boolean {
  return !!ctx?.enabled && leafId.includes('@') && isRecomputableLeaf(ctx.kind, leafId)
}

/** node.confidence as a passive 0–100% trust score, colored by band. */
export function TrustScore({ confidence }: { confidence: number }) {
  const pct = Math.round((confidence ?? 0) * 100)
  const tone = pct >= 80 ? 'bg-green-100 text-green-800 border-green-200'
    : pct >= 50 ? 'bg-amber-50 text-amber-800 border-amber-200'
    : 'bg-red-100 text-red-800 border-red-200'
  return <Badge variant="outline" className={`text-[10px] rounded-sm ${tone}`}>Trust {pct}%</Badge>
}

/** A node's input refs resolved + split into internal (formula) children vs raw-input leaf terminals. */
function partitionChildren(node: ValueNode, nodes: Record<string, ValueNode>): { internal: ValueNode[]; leaves: ValueNode[] } {
  const internal: ValueNode[] = []
  const leaves: ValueNode[] = []
  for (const ref of node.inputs ?? []) {
    const child = nodes[ref.node_id]
    if (!child) continue
    const isLeaf = !!child.provenance && !(child.inputs && child.inputs.length)
    ;(isLeaf ? leaves : internal).push(child)
  }
  return { internal, leaves }
}

/**
 * Leaf trust as a TABLE — freshness/completeness are column headers (shown once), one value per row,
 * instead of repeating "freshness:/completeness:" chips on every leaf. Defaulted/unmapped inputs
 * (source file absent) are muted so real data vs filled-in defaults reads at a glance; anomaly flags
 * (incl. default_used) stay visible. All values come from node.value via formatNodeValue — no math.
 */
function LeafTable({ leaves }: { leaves: ValueNode[] }) {
  const ctx = useContext(CorrectionContext)
  if (leaves.length === 0) return null
  const showCorrect = !!ctx?.enabled
  return (
    <table className="w-full text-[11px] mt-1 mb-1">
      <thead>
        <tr className="text-muted-foreground border-b border-border">
          <th className="text-left font-medium py-1 pr-2">Input</th>
          <th className="text-right font-medium py-1 px-2">Value</th>
          {showCorrect && <th className="text-right font-medium py-1 px-2">Correct to</th>}
          <th className="text-left font-medium py-1 px-2">Source</th>
          <th className="text-left font-medium py-1 px-2">Freshness</th>
          <th className="text-left font-medium py-1 px-2">Completeness</th>
          <th className="text-left font-medium py-1 pl-2">Flags</th>
        </tr>
      </thead>
      <tbody>
        {leaves.map((leaf, i) => {
          const defaulted = isDefaultedInput(leaf)
          const correctable = leafCorrectable(ctx, leaf.id)
          return (
            <tr key={`${leaf.id}-${i}`} className={`border-b border-border/40 ${defaulted ? 'text-muted-foreground opacity-70' : ''}`}>
              <td className="py-1 pr-2 font-medium">{leaf.label}</td>
              <td className="py-1 px-2 text-right tabular-nums">{formatNodeValue(leaf)}</td>
              {showCorrect && (
                <td className="py-1 px-2 text-right">
                  {correctable ? (
                    <input
                      type="number"
                      value={ctx!.draft[leaf.id] ?? ''}
                      onChange={e => ctx!.set(leaf.id, e.target.value)}
                      placeholder="—"
                      className="w-16 h-5 text-[11px] text-right rounded-sm border border-border bg-background px-1 tabular-nums"
                    />
                  ) : <span className="text-muted-foreground">—</span>}
                </td>
              )}
              <td className="py-1 px-2 font-mono text-[10px] text-muted-foreground">{formatProvenance(leaf)}</td>
              <td className="py-1 px-2">{leaf.trust.freshness}</td>
              <td className="py-1 px-2">{leaf.trust.completeness}</td>
              <td className="py-1 pl-2">
                <span className="inline-flex flex-wrap gap-1">
                  {(leaf.trust.anomaly_flags ?? []).map((f, j) => (
                    <Badge key={j} variant="outline" className="text-[9px] rounded-sm bg-orange-50 text-orange-700 border-orange-200">
                      <ShieldAlert className="w-2.5 h-2.5 mr-0.5" />{f.kind}
                    </Badge>
                  ))}
                </span>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** A node's children: internal nodes as collapsible rows, leaf terminals grouped into one LeafTable. */
function NodeChildren({ node, nodes }: { node: ValueNode; nodes: Record<string, ValueNode> }) {
  const { internal, leaves } = partitionChildren(node, nodes)
  return (
    <>
      {internal.map(child => <CollapsibleNode key={child.id} node={child} nodes={nodes} />)}
      <LeafTable leaves={leaves} />
    </>
  )
}

/** Collapsible internal (formula) node — one-line summary (chevron + label + value) that expands on
 *  demand to its formula + children. Default COLLAPSED so a deep tree opens as a clean summary. */
function CollapsibleNode({ node, nodes }: { node: ValueNode; nodes: Record<string, ValueNode> }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-l border-border/60 ml-2 pl-2">
      <button onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 py-1 w-full text-left hover:text-foreground">
        {open ? <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" /> : <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />}
        <span className="text-xs font-medium">{node.label}</span>
        <span className="text-xs tabular-nums">{formatNodeValue(node)}</span>
      </button>
      {open && (
        <div className="ml-2">
          {node.formula_human && <p className="text-[10px] text-muted-foreground font-mono mb-1 ml-3">{node.formula_human}</p>}
          <NodeChildren node={node} nodes={nodes} />
        </div>
      )}
    </div>
  )
}

function XRayChat({ tree, model }: { tree: XRayTree; model?: string }) {
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, loading])

  const send = async () => {
    const msg = input.trim()
    if (!msg || loading) return
    setInput('')
    setMessages(prev => [...prev, { role: 'user', content: msg }])
    setLoading(true)
    try {
      const prompt =
        `=== VALUE NODE TREE (the only source of truth) ===\n` +
        JSON.stringify({ root: tree.root, nodes: tree.nodes }) +
        `\n\nUser: ${msg}`
      const result = await callAIAgent(prompt, 'xray-chat', { model })
      const text = result?.response?.message || result?.response?.result?.text || 'No response received.'
      setMessages(prev => [...prev, { role: 'assistant', content: text }])
    } catch (e: any) {
      setMessages(prev => [...prev, { role: 'assistant', content: `Error: ${e?.message || 'Request failed.'}` }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="border-t border-border pt-2 space-y-2">
      <p className="text-[11px] font-semibold flex items-center gap-1 text-muted-foreground">
        <MessageSquare className="w-3 h-3" />Ask about this number (answers only from the tree above)
      </p>
      {messages.length > 0 && (
        <ScrollArea className="h-[160px]">
          <div className="space-y-2 pr-2">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-sm px-2.5 py-1.5 text-xs leading-relaxed whitespace-pre-wrap ${m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'}`}>
                  {m.content}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="bg-muted rounded-sm px-2.5 py-1.5 text-xs text-muted-foreground flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />Thinking...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        </ScrollArea>
      )}
      <div className="flex gap-2">
        <Input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder="e.g. why is the trust score what it is?"
          className="h-7 text-xs rounded-sm flex-1"
          disabled={loading}
        />
        <Button size="sm" className="h-7 px-2.5 rounded-sm" onClick={send} disabled={!input.trim() || loading}>
          <Send className="w-3 h-3" />
        </Button>
      </div>
    </div>
  )
}

/**
 * Step 2 — the two-way audit (§8.3): show the live recomputed wedge (old → new) and log the planner's
 * disposition + corrections to /api/dispositions. The recomputed number comes from STEP 1's kernel; the
 * record is assembled by buildDispositionRecord (the validation seam) — this component never recomputes.
 */
function TwoWayAudit({ audit, unit, corrections, recomputed, onReset }: {
  audit: XRayAudit
  unit?: string
  corrections: InputCorrection[]
  recomputed: number | undefined
  onReset: () => void
}) {
  const [reasonCode, setReasonCode] = useState<OverrideReasonCode | ''>('')
  const [note, setNote] = useState('')
  const [logged, setLogged] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hasCorrections = corrections.length > 0
  const u = (n: number) => unit ? `${n} ${unit}` : `${n}`

  async function log(disposition: 'approved' | 'overridden' | 'dropped') {
    setBusy(true); setLogged(null)
    try {
      const record = buildDispositionRecord({
        run_id: audit.run_id,
        recommendation_id: audit.recommendation_id,
        sku: audit.sku,
        node: audit.node,
        system_value: audit.system_value,
        disposition,
        override_value: disposition === 'overridden' ? (recomputed ?? audit.system_value) : undefined,
        reason_code: reasonCode || undefined,
        note: note.trim() || undefined,
        input_corrections: hasCorrections ? corrections : undefined,
        recomputed_value: recomputed,
      })
      const res = await fetch('/api/dispositions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify(record),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data?.success === false) throw new Error(data?.error || `HTTP ${res.status}`)
      setLogged(`Logged "${disposition}"${hasCorrections ? ` with ${corrections.length} correction${corrections.length > 1 ? 's' : ''}` : ''}.`)
    } catch (e: any) {
      setLogged(`Could not log: ${e?.message || 'request failed'}`)
    } finally { setBusy(false) }
  }

  return (
    <div className="border rounded-sm bg-background p-2 space-y-2">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Two-way audit — correct an input above, then dispose</p>
      {hasCorrections && recomputed !== undefined && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Recomputed:</span>
          <span className="tabular-nums line-through text-muted-foreground">{u(audit.system_value)}</span>
          <span className="text-muted-foreground">→</span>
          <span className="tabular-nums font-semibold">{u(recomputed)}</span>
          <button onClick={onReset} className="ml-1 inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground">
            <RotateCcw className="w-2.5 h-2.5" />reset
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={reasonCode}
          onChange={e => setReasonCode(e.target.value as OverrideReasonCode | '')}
          className="h-6 text-[11px] rounded-sm border border-border bg-background px-1"
        >
          <option value="">Reason…</option>
          {Object.values(OVERRIDE_REASON_CODES).map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
        </select>
        <Input value={note} onChange={e => setNote(e.target.value)} placeholder="note (optional)" className="h-6 text-[11px] rounded-sm flex-1 min-w-[120px]" />
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" className="h-6 px-2 rounded-sm text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white" disabled={busy} onClick={() => log('approved')}>
          <Check className="w-3 h-3 mr-0.5" />Approve
        </Button>
        <Button size="sm" variant="outline" className="h-6 px-2 rounded-sm text-[11px]" disabled={busy || !hasCorrections} title={hasCorrections ? 'Override with the recomputed value' : 'Correct an input first'} onClick={() => log('overridden')}>
          <RotateCcw className="w-3 h-3 mr-0.5" />Override
        </Button>
        <Button size="sm" variant="outline" className="h-6 px-2 rounded-sm text-[11px] border-red-300 text-red-600 hover:bg-red-50" disabled={busy || !reasonCode} title={reasonCode ? 'Drop this recommendation' : 'Pick a reason to drop'} onClick={() => log('dropped')}>
          <X className="w-3 h-3 mr-0.5" />Drop
        </Button>
        {busy && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
        {logged && <span className="text-[10px] text-muted-foreground">{logged}</span>}
      </div>
    </div>
  )
}

export function XRayPanel({ tree, kind, model, audit }: { tree: XRayTree; kind: 'transfer' | 'buy'; model?: string; audit?: XRayAudit }) {
  const { root } = tree
  const cf = root.counterfactual?.if_no_action
  const alts = root.alternatives ?? []
  const [bodyOpen, setBodyOpen] = useState(true)   // whole-drawer collapse; root stays a one-line header summary
  const [draft, setDraft] = useState<Record<string, string>>({})

  // Active corrections = drafted leaves with a finite, changed numeric value. old_value from node.value.
  const corrections = useMemo<InputCorrection[]>(() => {
    if (!audit) return []
    const out: InputCorrection[] = []
    for (const [leafId, raw] of Object.entries(draft)) {
      const s = raw.trim()
      if (s === '') continue
      const nv = Number(s)
      if (!Number.isFinite(nv)) continue
      const leaf = tree.nodes[leafId]
      if (!leaf || nv === Number(leaf.value)) continue
      out.push({ leaf_id: leafId, role: roleOf(leafId), old_value: leaf.value, new_value: nv })
    }
    return out
  }, [draft, audit, tree.nodes])

  // Recomputed wedge for the active corrections (STEP 1 kernel) — undefined when nothing changed.
  const recomputed = useMemo<number | undefined>(() => {
    if (!audit || corrections.length === 0) return undefined
    return audit.recompute(corrections.map(c => ({ leaf_id: c.leaf_id, new_value: c.new_value })))
  }, [audit, corrections])

  const correctionState: CorrectionState = {
    enabled: !!audit,
    kind,
    draft,
    set: (leafId, raw) => setDraft(d => ({ ...d, [leafId]: raw })),
  }

  return (
    <Card className="border shadow-none rounded-sm bg-muted/20">
      <CardHeader className="pb-2 flex flex-row items-center justify-between">
        <button onClick={() => setBodyOpen(o => !o)} className="flex items-center gap-2 text-left hover:text-foreground">
          {bodyOpen ? <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <ScanSearch className="w-4 h-4" />X-Ray: {root.label}
            <span className="text-base font-semibold tabular-nums">{formatNodeValue(root)}</span>
          </CardTitle>
        </button>
        <TrustScore confidence={root.trust.confidence} />
      </CardHeader>
      {bodyOpen && (
      <CorrectionContext.Provider value={correctionState}>
      <CardContent className="space-y-3 text-xs">
        {tree.degraded && (
          <p className="text-[10px] text-muted-foreground italic">
            This run predates the full breakdown — regenerate to see the complete drill-down.
          </p>
        )}
        {root.formula_human && (
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Formula</p>
            <p className="font-mono text-[11px]">{root.formula_human}</p>
          </div>
        )}

        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Inputs (drill to source)</p>
          <NodeChildren node={root} nodes={tree.nodes} />
        </div>

        <p className="text-[10px] text-muted-foreground flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />Anomaly checks (fat-finger / censored demand) arrive in 5B — not yet evaluated.
        </p>

        {audit && (
          <TwoWayAudit audit={audit} unit={root.unit} corrections={corrections} recomputed={recomputed} onReset={() => setDraft({})} />
        )}

        {cf && (
          <div className="border rounded-sm bg-background p-2">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">If you don't act</p>
            <p className="leading-relaxed">{cf.description}</p>
            {cf.severity && <Badge variant="outline" className="mt-1 text-[9px] rounded-sm">severity: {cf.severity}</Badge>}
          </div>
        )}

        {kind === 'transfer' && alts.length > 0 && (
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Alternatives considered</p>
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-muted-foreground border-b border-border">
                  <th className="text-left font-medium py-1 pr-2">Action</th>
                  <th className="text-right font-medium py-1 px-2">Feasible</th>
                  <th className="text-right font-medium py-1 px-2">Net benefit</th>
                  <th className="text-left font-medium py-1 pl-2">Arrival</th>
                </tr>
              </thead>
              <tbody>
                {alts.map((a, i) => (
                  <tr key={i} className="border-b border-border/50">
                    <td className="py-1 pr-2">{a.action_type}</td>
                    <td className="text-right py-1 px-2 tabular-nums">{a.feasible_qty}</td>
                    <td className="text-right py-1 px-2 tabular-nums">{a.net_benefit ?? '-'}</td>
                    <td className="py-1 pl-2 text-muted-foreground">{a.arrival_date ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <XRayChat tree={tree} model={model} />
      </CardContent>
      </CorrectionContext.Provider>
      )}
    </Card>
  )
}
