'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { BarChart3, CheckCircle2, Upload } from 'lucide-react'
import { parseCsv } from '@/lib/rebalancer'

interface ControlTowerSectionProps {
  currentRunId: string | null
  recommendations: any[]
  insights: any[]
}

function boolValue(value: any): boolean {
  return ['true', '1', 'yes', 'y'].includes(String(value ?? '').trim().toLowerCase())
}

export default function ControlTowerSection({ currentRunId, recommendations, insights }: ControlTowerSectionProps) {
  const [planLines, setPlanLines] = useState<any[]>([])
  const [outcomes, setOutcomes] = useState<any[]>([])
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    if (!currentRunId) return
    const linesRes = await fetch(`/api/optimized-plan-lines?run_id=${currentRunId}&page_size=500`, { credentials: 'include' })
    const linesData = await linesRes.json()
    if (linesData?.success && Array.isArray(linesData.data)) setPlanLines(linesData.data)
    const outcomesRes = await fetch(`/api/execution-outcomes?run_id=${currentRunId}`, { credentials: 'include' })
    const outcomesData = await outcomesRes.json()
    if (outcomesData?.success && Array.isArray(outcomesData.data)) setOutcomes(outcomesData.data)
  }, [currentRunId])

  useEffect(() => { load() }, [load])

  const source = planLines.length > 0 ? planLines : recommendations
  const metrics = useMemo(() => {
    const approved = recommendations.filter(r => r.status === 'approved').length
    const released = planLines.filter(l => ['released', 'in_transit', 'partially_received', 'received', 'closed'].includes(l.status)).length
    const received = outcomes.filter(o => Number(o.received_qty || 0) > 0).length
    const sourceStockouts = outcomes.filter(o => o.source_stockout_flag).length
    const destStockouts = outcomes.filter(o => o.dest_stockout_flag).length
    const excess = outcomes.reduce((sum, o) => sum + Number(o.excess_qty_after_7d || 0), 0)
    const units = source.reduce((sum: number, r: any) => sum + Number(r.selected_qty ?? r.transfer_qty ?? 0), 0)
    const cost = source.reduce((sum: number, r: any) => sum + Number(r.action_cost ?? r.transfer_cost ?? 0), 0)
    const gmv = source.reduce((sum: number, r: any) => sum + Number(r.gmv_protected || 0), 0)
    const net = source.reduce((sum: number, r: any) => sum + Number(r.net_benefit || 0), 0)
    return {
      stockoutsAvoided: source.length,
      gmv,
      net,
      units,
      costPerUnit: units > 0 ? cost / units : 0,
      agingInsights: insights.filter(i => ['critical', 'high'].includes(String(i.severity).toLowerCase())).length,
      approvalConversion: recommendations.length > 0 ? (approved / recommendations.length) * 100 : 0,
      releasedNotReceived: Math.max(0, released - received),
      approvedNotReleased: Math.max(0, approved - released),
      sourceStockouts,
      destStockouts,
      excess,
    }
  }, [source, recommendations, insights, outcomes, planLines])

  const topConstrainedNodes = useMemo(() => {
    const counts = new Map<string, number>()
    insights.forEach(i => {
      if (['warehouse_capacity_blocked', 'lane_unavailable', 'no_feasible_source'].includes(i.exception_type || i.insight_type)) {
        counts.set(i.node || 'unknown', (counts.get(i.node || 'unknown') || 0) + 1)
      }
    })
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5)
  }, [insights])

  const uploadOutcomes = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv'
    input.onchange = async (e: any) => {
      const file = e.target.files?.[0]
      if (!file) return
      const text = await file.text()
      const { rows } = parseCsv(text)
      const payload = rows
        .filter(r => r.plan_line_uid)
        .map(r => ({
          run_id: currentRunId,
          plan_line_uid: r.plan_line_uid,
          external_transfer_id: r.external_transfer_id,
          actual_dispatch_date: r.actual_dispatch_date,
          actual_arrival_date: r.actual_arrival_date,
          executed_qty: Number(r.executed_qty || 0),
          received_qty: Number(r.received_qty || 0),
          dest_stockout_flag: boolValue(r.dest_stockout_flag),
          source_stockout_flag: boolValue(r.source_stockout_flag),
          excess_qty_after_7d: Number(r.excess_qty_after_7d || 0),
          actual_gmv_protected: Number(r.actual_gmv_protected || 0),
          notes: r.notes,
        }))
      if (payload.length === 0) {
        setMessage('No valid outcome rows found. plan_line_uid is required.')
        return
      }
      await fetch('/api/execution-outcomes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })
      setMessage(`Uploaded ${payload.length} execution outcome rows.`)
      await load()
    }
    input.click()
  }

  return (
    <div className="space-y-4 p-6">
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <BarChart3 className="w-4 h-4" />Control Tower
          </CardTitle>
          <Button size="sm" variant="outline" className="rounded-sm text-xs" onClick={uploadOutcomes} disabled={!currentRunId}>
            <Upload className="w-3.5 h-3.5 mr-1.5" />Upload Outcomes
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-4 gap-3">
            {[
              ['Projected Stockouts Avoided', metrics.stockoutsAvoided],
              ['GMV Protected', metrics.gmv ? `Rs. ${Math.round(metrics.gmv).toLocaleString()}` : '-'],
              ['Net Benefit', metrics.net ? `Rs. ${Math.round(metrics.net).toLocaleString()}` : '-'],
              ['Units Moved', metrics.units],
              ['Cost / Unit Protected', metrics.costPerUnit ? `Rs. ${metrics.costPerUnit.toFixed(1)}` : '-'],
              ['Aging High Insights', metrics.agingInsights],
              ['Approval Conversion', `${metrics.approvalConversion.toFixed(0)}%`],
              ['Released Not Received', metrics.releasedNotReceived],
              ['Approved Not Released', metrics.approvedNotReleased],
              ['Source Stockout Caused', metrics.sourceStockouts],
              ['Destination Stockout Observed', metrics.destStockouts],
              ['Excess After 7d', metrics.excess],
            ].map(([label, value]) => (
              <Card key={label} className="border shadow-none rounded-sm">
                <CardContent className="p-3">
                  <p className="text-[10px] text-muted-foreground">{label}</p>
                  <p className="text-xl font-semibold">{value}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          {message && <div className="text-xs text-green-700 bg-green-50 border border-green-200 rounded-sm p-2 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{message}</div>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4">
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">Top Constrained Nodes</CardTitle></CardHeader>
          <CardContent>
            {topConstrainedNodes.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No constrained nodes flagged.</p>
            ) : (
              <div className="space-y-2">
                {topConstrainedNodes.map(([node, count]) => (
                  <div key={node} className="flex items-center justify-between text-xs border rounded-sm p-2">
                    <span>{node}</span>
                    <Badge variant="outline" className="rounded-sm text-[10px]">{count} insight{count === 1 ? '' : 's'}</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">Recent Execution Outcomes</CardTitle></CardHeader>
          <CardContent className="p-0">
            <ScrollArea className="h-[260px]">
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead>Plan Line</TableHead>
                    <TableHead>Received</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {outcomes.length === 0 && <TableRow><TableCell colSpan={4} className="text-center py-8 text-sm text-muted-foreground">No execution outcomes uploaded.</TableCell></TableRow>}
                  {outcomes.slice(0, 20).map(o => (
                    <TableRow key={o._id} className="text-xs">
                      <TableCell className="font-mono max-w-[120px] truncate">{o.plan_line_uid}</TableCell>
                      <TableCell>{o.received_qty || 0}</TableCell>
                      <TableCell><Badge variant="outline" className="rounded-sm text-[10px]">{o.match_status || '-'}</Badge></TableCell>
                      <TableCell className="max-w-[180px] truncate">{o.notes || '-'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
