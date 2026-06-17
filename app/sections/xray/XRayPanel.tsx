'use client'

/**
 * Step 5A — generic, read-only X-Ray drill-down panel over a ValueNode tree (X-Ray Vision §8).
 *
 * ONE panel, mounted on BOTH wedge surfaces (transfer rec + Action Center order_topup). It renders:
 * the root number (read from node.value via xrayFormat — NEVER recomputed here), its formula, the
 * recursive drill from inputs[] down to raw leaves, each leaf's provenance + trust as passive flags, the
 * counterfactual, and (transfer) the alternatives. Plus a grounded chat that answers ONLY from the tree.
 *
 * No recompute, no corrections, no logging — that is all 5B. Anomaly flags are not wired in 5A (the leaf
 * builders aren't fed dqFlag/outlierCtx here), so the panel shows a "checks arrive in 5B" note rather than
 * implying "all clear".
 */

import React, { useState, useRef, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { ScanSearch, ShieldAlert, AlertTriangle, Send, Loader2, MessageSquare, CornerDownRight } from 'lucide-react'
import { callAIAgent } from '@/lib/aiAgent'
import { formatNodeValue, formatProvenance } from '@/lib/xrayFormat'
import type { ValueNode, ValueNodeTrust } from '@/lib/types'

export interface XRayTree {
  root: ValueNode
  nodes: Record<string, ValueNode>
}

/** node.confidence as a passive 0–100% trust score, colored by band. */
export function TrustScore({ confidence }: { confidence: number }) {
  const pct = Math.round((confidence ?? 0) * 100)
  const tone = pct >= 80 ? 'bg-green-100 text-green-800 border-green-200'
    : pct >= 50 ? 'bg-amber-50 text-amber-800 border-amber-200'
    : 'bg-red-100 text-red-800 border-red-200'
  return <Badge variant="outline" className={`text-[10px] rounded-sm ${tone}`}>Trust {pct}%</Badge>
}

/** Passive freshness + completeness chips for a leaf; lists anomaly_flags only if any are present. */
export function TrustBadge({ trust }: { trust: ValueNodeTrust }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant="outline" className="text-[9px] rounded-sm text-muted-foreground">freshness: {trust.freshness}</Badge>
      <Badge variant="outline" className="text-[9px] rounded-sm text-muted-foreground">completeness: {trust.completeness}</Badge>
      {(trust.anomaly_flags ?? []).map((f, i) => (
        <Badge key={i} variant="outline" className="text-[9px] rounded-sm bg-orange-50 text-orange-700 border-orange-200">
          <ShieldAlert className="w-2.5 h-2.5 mr-0.5" />{f.kind}
        </Badge>
      ))}
    </span>
  )
}

/** A raw input terminal: label, value, provenance (file[:row] only when row present), trust. */
export function LeafRow({ node }: { node: ValueNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 py-1">
      <div className="flex items-baseline gap-2">
        <span className="text-xs font-medium">{node.label}</span>
        <span className="text-xs tabular-nums">{formatNodeValue(node)}</span>
        <span className="text-[10px] text-muted-foreground font-mono">{formatProvenance(node)}</span>
      </div>
      <TrustBadge trust={node.trust} />
    </div>
  )
}

/** Recursive drill row — internal nodes show formula + recurse; leaves render LeafRow. */
function NodeRow({ node, nodes, depth }: { node: ValueNode; nodes: Record<string, ValueNode>; depth: number }) {
  const isLeaf = !!node.provenance && !(node.inputs && node.inputs.length)
  return (
    <div className="border-l border-border/60" style={{ marginLeft: depth ? 10 : 0, paddingLeft: depth ? 8 : 0 }}>
      {isLeaf ? (
        <LeafRow node={node} />
      ) : (
        <div className="py-1">
          <div className="flex items-baseline gap-2">
            <CornerDownRight className="w-3 h-3 text-muted-foreground shrink-0" />
            <span className="text-xs font-medium">{node.label}</span>
            <span className="text-xs tabular-nums">{formatNodeValue(node)}</span>
          </div>
          {node.formula_human && (
            <p className="text-[10px] text-muted-foreground font-mono ml-5">{node.formula_human}</p>
          )}
        </div>
      )}
      {node.inputs?.map((ref) => {
        const child = nodes[ref.node_id]
        if (!child) return null
        return <NodeRow key={ref.node_id} node={child} nodes={nodes} depth={depth + 1} />
      })}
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

export function XRayPanel({ tree, kind, model }: { tree: XRayTree; kind: 'transfer' | 'buy'; model?: string }) {
  const { root } = tree
  const cf = root.counterfactual?.if_no_action
  const alts = root.alternatives ?? []
  return (
    <Card className="border shadow-none rounded-sm bg-muted/20">
      <CardHeader className="pb-2 flex flex-row items-center justify-between">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <ScanSearch className="w-4 h-4" />X-Ray: {root.label}
          <span className="text-base font-semibold tabular-nums">{formatNodeValue(root)}</span>
        </CardTitle>
        <TrustScore confidence={root.trust.confidence} />
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {root.formula_human && (
          <div>
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Formula</p>
            <p className="font-mono text-[11px]">{root.formula_human}</p>
          </div>
        )}

        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Inputs (drill to source)</p>
          {root.inputs?.map((ref) => {
            const child = tree.nodes[ref.node_id]
            if (!child) return null
            return <NodeRow key={ref.node_id} node={child} nodes={tree.nodes} depth={0} />
          })}
        </div>

        <p className="text-[10px] text-muted-foreground flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />Anomaly checks (fat-finger / censored demand) arrive in 5B — not yet evaluated.
        </p>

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
    </Card>
  )
}
