'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Download, Loader2, PlayCircle, Settings2 } from 'lucide-react'
import { stableUid } from '@/lib/planningV2'

interface OptimizedPlanSectionProps {
  currentRunId: string | null
  recommendations: any[]
  onPlanBuilt?: () => Promise<void> | void
}

function exportCsv(lines: any[]) {
  const cols = ['plan_line_uid', 'candidate_uid', 'action_type', 'sku', 'source_node', 'dest_node', 'selected_qty', 'arrival_date', 'status', 'gmv_protected', 'margin_saved', 'action_cost', 'net_benefit']
  const escape = (v: any) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [cols.join(',')].concat(lines.map(l => cols.map(c => escape(l[c])).join(','))).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `optimized_plan_${new Date().toISOString().split('T')[0]}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 100)
}

export default function OptimizedPlanSection({ currentRunId, recommendations, onPlanBuilt }: OptimizedPlanSectionProps) {
  const [plans, setPlans] = useState<any[]>([])
  const [lines, setLines] = useState<any[]>([])
  const [optimizerConfigured, setOptimizerConfigured] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!currentRunId) return
    const planRes = await fetch(`/api/optimized-plans?run_id=${currentRunId}`, { credentials: 'include' })
    const planData = await planRes.json()
    if (planData?.success) {
      setPlans(Array.isArray(planData.data) ? planData.data : [])
      setOptimizerConfigured(Boolean(planData.optimizer_configured))
    }
    const lineRes = await fetch(`/api/optimized-plan-lines?run_id=${currentRunId}&page_size=500`, { credentials: 'include' })
    const lineData = await lineRes.json()
    if (lineData?.success && Array.isArray(lineData.data)) setLines(lineData.data)
  }, [currentRunId])

  useEffect(() => { load() }, [load])

  const summary = useMemo(() => {
    const source = lines.length > 0 ? lines : recommendations
    return {
      count: source.length,
      qty: source.reduce((s: number, r: any) => s + Number(r.selected_qty ?? r.transfer_qty ?? 0), 0),
      gmv: source.reduce((s: number, r: any) => s + Number(r.gmv_protected || 0), 0),
      cost: source.reduce((s: number, r: any) => s + Number(r.action_cost ?? r.transfer_cost ?? 0), 0),
      net: source.reduce((s: number, r: any) => s + Number(r.net_benefit || 0), 0),
    }
  }, [lines, recommendations])

  const buildLocalFallbackPlan = async () => {
    if (!currentRunId || recommendations.length === 0) {
      setError('Load recommendations before building an optimized plan.')
      return
    }
    setLoading(true)
    setError('')
    try {
      await fetch('/api/planning-jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ run_id: currentRunId, job_type: 'optimizer', request_summary: { recommendation_count: recommendations.length } }),
      })

      const selected = [...recommendations]
        .filter(r => r.status !== 'rejected')
        .sort((a, b) => {
          const netA = Number.isFinite(Number(a.net_benefit)) ? Number(a.net_benefit) : Number(a.priority_score || 0)
          const netB = Number.isFinite(Number(b.net_benefit)) ? Number(b.net_benefit) : Number(b.priority_score || 0)
          return netB - netA
        })

      const planSummary = {
        run_id: currentRunId,
        status: optimizerConfigured ? 'worker_ready_local_preview' : 'local_fallback',
        solver: optimizerConfigured ? 'highs_worker_ready' : 'local_ranked_fallback',
        total_plan_lines: selected.length,
        total_selected_qty: selected.reduce((s, r) => s + Number(r.transfer_qty || 0), 0),
        gmv_protected: selected.reduce((s, r) => s + Number(r.gmv_protected || 0), 0),
        margin_saved: selected.reduce((s, r) => s + Number(r.margin_saved || 0), 0),
        action_cost: selected.reduce((s, r) => s + Number(r.transfer_cost || r.action_cost || 0), 0),
        net_benefit: selected.reduce((s, r) => s + Number(r.net_benefit || 0), 0),
        constraint_summary: {
          mode: optimizerConfigured ? 'Optimizer worker configured; local preview generated in app.' : 'OPTIMIZER_WORKER_URL not configured; local ranked fallback generated.',
        },
      }
      const planRes = await fetch('/api/optimized-plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(planSummary),
      })
      const planData = await planRes.json()
      const plan = planData?.data
      if (!plan?._id) throw new Error(planData?.error || 'Failed to create optimized plan')

      const planLines = selected.map(r => ({
        run_id: currentRunId,
        plan_id: plan._id,
        plan_line_uid: stableUid('pln', [currentRunId, r.candidate_uid || r._id || r.rank, r.sku, r.source_node, r.dest_node]),
        candidate_uid: r.candidate_uid,
        action_type: 'transfer',
        sku: r.sku,
        source_node: r.source_node,
        dest_node: r.dest_node,
        source_node_name: r.source_node_name,
        dest_node_name: r.dest_node_name,
        selected_qty: Number(r.transfer_qty || 0),
        arrival_date: r.arrival_date,
        status: 'pending_review',
        gmv_protected: Number(r.gmv_protected || 0),
        margin_saved: Number(r.margin_saved || 0),
        action_cost: Number(r.transfer_cost || r.action_cost || 0),
        net_benefit: Number(r.net_benefit || 0),
        capacity_bucket: `${r.source_node}:${r.dispatch_date}->${r.dest_node}:${r.arrival_date}`,
        reason_codes: ['selected_by_ranked_local_fallback'],
      }))
      await fetch('/api/optimized-plan-lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(planLines),
      })
      await fetch('/api/runs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: currentRunId, optimizer_status: planSummary.status, total_plan_lines: planLines.length }),
      })
      await load()
      await onPlanBuilt?.()
    } catch (e: any) {
      setError(e?.message || 'Failed to build optimized plan')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4 p-6">
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Settings2 className="w-4 h-4" />Optimized Plan
          </CardTitle>
          <Badge variant="outline" className="rounded-sm text-[10px]">
            {optimizerConfigured ? 'HiGHS worker configured' : 'Local fallback mode'}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-5 gap-3">
            <Card className="border shadow-none rounded-sm"><CardContent className="p-3"><p className="text-[10px] text-muted-foreground">Lines</p><p className="text-xl font-semibold">{summary.count}</p></CardContent></Card>
            <Card className="border shadow-none rounded-sm"><CardContent className="p-3"><p className="text-[10px] text-muted-foreground">Units</p><p className="text-xl font-semibold">{summary.qty}</p></CardContent></Card>
            <Card className="border shadow-none rounded-sm"><CardContent className="p-3"><p className="text-[10px] text-muted-foreground">GMV</p><p className="text-xl font-semibold">{summary.gmv ? `Rs. ${Math.round(summary.gmv).toLocaleString()}` : '-'}</p></CardContent></Card>
            <Card className="border shadow-none rounded-sm"><CardContent className="p-3"><p className="text-[10px] text-muted-foreground">Cost</p><p className="text-xl font-semibold">{summary.cost ? `Rs. ${Math.round(summary.cost).toLocaleString()}` : '-'}</p></CardContent></Card>
            <Card className="border shadow-none rounded-sm"><CardContent className="p-3"><p className="text-[10px] text-muted-foreground">Net</p><p className="text-xl font-semibold text-green-700">{summary.net ? `Rs. ${Math.round(summary.net).toLocaleString()}` : '-'}</p></CardContent></Card>
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={buildLocalFallbackPlan} disabled={loading || !currentRunId || recommendations.length === 0} className="rounded-sm text-xs">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : <PlayCircle className="w-3.5 h-3.5 mr-1.5" />}
              Build Optimized Plan
            </Button>
            <Button variant="outline" className="rounded-sm text-xs" disabled={lines.length === 0} onClick={() => exportCsv(lines)}>
              <Download className="w-3.5 h-3.5 mr-1.5" />Export with plan_line_uid
            </Button>
          </div>
          {!optimizerConfigured && (
            <p className="text-xs text-muted-foreground">Set OPTIMIZER_WORKER_URL to hand large constrained jobs to the Python HiGHS worker. Until then, this page creates a deterministic ranked fallback plan for workflow and execution linkage.</p>
          )}
          {error && <div className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-sm p-2">{error}</div>}
        </CardContent>
      </Card>

      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">Selected Plan Lines</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="h-[460px]">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead>Plan Line UID</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Arrival</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.length === 0 && (
                  <TableRow><TableCell colSpan={7} className="text-center py-8 text-sm text-muted-foreground">No optimized plan lines yet.</TableCell></TableRow>
                )}
                {lines.map(line => (
                  <TableRow key={line._id || line.plan_line_uid} className="text-xs">
                    <TableCell className="font-mono max-w-[180px] truncate">{line.plan_line_uid}</TableCell>
                    <TableCell className="font-mono">{line.sku}</TableCell>
                    <TableCell>{line.source_node_name || line.source_node} &gt; {line.dest_node_name || line.dest_node}</TableCell>
                    <TableCell className="text-right font-semibold">{line.selected_qty}</TableCell>
                    <TableCell>{line.arrival_date || '-'}</TableCell>
                    <TableCell className="text-right">{line.net_benefit ? `Rs. ${Math.round(line.net_benefit).toLocaleString()}` : '-'}</TableCell>
                    <TableCell><Badge className="rounded-sm text-[10px] bg-gray-100 text-gray-800">{line.status}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
