'use client'

import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Loader2, ArrowLeftRight, TrendingUp, TrendingDown, Minus } from 'lucide-react'
import { runDiff } from '@/lib/runDiff'
import type { RunDiffResult } from '@/lib/runDiff'
import type { Recommendation } from '@/lib/types'

interface RunRecord {
  _id: string
  run_timestamp: string
  total_recommendations: number
}

interface CompareSectionProps {
  runs: RunRecord[]
  loadRecsForRun: (runId: string) => Promise<Recommendation[]>
  initialRunAId?: string | null
}

type DiffFilter = 'all' | 'added' | 'removed' | 'changed'

interface FlatRow {
  type: 'added' | 'removed' | 'changed' | 'unchanged'
  sku: string
  source_node_name: string
  dest_node_name: string
  qty_a: number | null
  qty_b: number | null
  score_a: number | null
  score_b: number | null
  qty_delta: number
  score_delta: number
}

function flattenDiff(diff: RunDiffResult): FlatRow[] {
  const rows: FlatRow[] = []

  diff.added.forEach(r => rows.push({
    type: 'added', sku: r.sku,
    source_node_name: r.source_node_name, dest_node_name: r.dest_node_name,
    qty_a: null, qty_b: Number(r.transfer_qty),
    score_a: null, score_b: Number(r.priority_score),
    qty_delta: Number(r.transfer_qty), score_delta: Number(r.priority_score),
  }))

  diff.removed.forEach(r => rows.push({
    type: 'removed', sku: r.sku,
    source_node_name: r.source_node_name, dest_node_name: r.dest_node_name,
    qty_a: Number(r.transfer_qty), qty_b: null,
    score_a: Number(r.priority_score), score_b: null,
    qty_delta: -Number(r.transfer_qty), score_delta: 0,
  }))

  diff.changed.forEach(({ before, after, qty_delta, score_delta }) => rows.push({
    type: 'changed', sku: after.sku,
    source_node_name: after.source_node_name, dest_node_name: after.dest_node_name,
    qty_a: Number(before.transfer_qty), qty_b: Number(after.transfer_qty),
    score_a: Number(before.priority_score), score_b: Number(after.priority_score),
    qty_delta, score_delta,
  }))

  diff.unchanged.forEach(r => rows.push({
    type: 'unchanged', sku: r.sku,
    source_node_name: r.source_node_name, dest_node_name: r.dest_node_name,
    qty_a: Number(r.transfer_qty), qty_b: Number(r.transfer_qty),
    score_a: Number(r.priority_score), score_b: Number(r.priority_score),
    qty_delta: 0, score_delta: 0,
  }))

  return rows
}

function DeltaCell({ value, unit = '' }: { value: number; unit?: string }) {
  if (value === 0) return <span className="text-muted-foreground">—</span>
  const positive = value > 0
  return (
    <span className={`flex items-center gap-0.5 ${positive ? 'text-green-700' : 'text-red-600'}`}>
      {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {positive ? '+' : ''}{value}{unit}
    </span>
  )
}

const TYPE_STYLES: Record<FlatRow['type'], string> = {
  added: 'bg-green-50',
  removed: 'bg-red-50',
  changed: 'bg-amber-50',
  unchanged: '',
}

const TYPE_BADGE: Record<FlatRow['type'], { label: string; cls: string }> = {
  added: { label: 'New', cls: 'bg-green-100 text-green-800' },
  removed: { label: 'Dropped', cls: 'bg-red-100 text-red-700' },
  changed: { label: 'Changed', cls: 'bg-amber-100 text-amber-800' },
  unchanged: { label: 'Same', cls: 'bg-gray-100 text-gray-600' },
}

export default function CompareSection({ runs, loadRecsForRun, initialRunAId }: CompareSectionProps) {
  const [runAId, setRunAId] = useState<string>('')
  const [runBId, setRunBId] = useState<string>('')
  const [recsA, setRecsA] = useState<Recommendation[]>([])
  const [recsB, setRecsB] = useState<Recommendation[]>([])
  const [loadingA, setLoadingA] = useState(false)
  const [loadingB, setLoadingB] = useState(false)
  const [filter, setFilter] = useState<DiffFilter>('all')

  // Sync initial pre-selection from HistorySection
  useEffect(() => {
    if (initialRunAId && initialRunAId !== runAId) setRunAId(initialRunAId)
  }, [initialRunAId, runAId])

  const fetchA = useCallback(async (id: string) => {
    setLoadingA(true)
    const data = await loadRecsForRun(id)
    setRecsA(data)
    setLoadingA(false)
  }, [loadRecsForRun])

  const fetchB = useCallback(async (id: string) => {
    setLoadingB(true)
    const data = await loadRecsForRun(id)
    setRecsB(data)
    setLoadingB(false)
  }, [loadRecsForRun])

  useEffect(() => { if (runAId) fetchA(runAId); else setRecsA([]) }, [runAId, fetchA])
  useEffect(() => { if (runBId) fetchB(runBId); else setRecsB([]) }, [runBId, fetchB])

  const diff = useMemo<RunDiffResult | null>(() => {
    if (!recsA.length || !recsB.length) return null
    return runDiff(recsA, recsB)
  }, [recsA, recsB])

  const allRows = useMemo(() => diff ? flattenDiff(diff) : [], [diff])

  const displayRows = useMemo(() => {
    if (filter === 'all') return allRows
    return allRows.filter(r => r.type === filter)
  }, [allRows, filter])

  const formatDate = (ts: string) => ts ? new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' }) : '—'

  const totalQtyDelta = diff
    ? [...diff.added, ...diff.removed.map(r => ({ ...r, transfer_qty: -Number(r.transfer_qty) }))]
        .reduce((s, r) => s + Number(r.transfer_qty), 0) +
      diff.changed.reduce((s, c) => s + c.qty_delta, 0)
    : 0

  return (
    <div className="space-y-4 p-6">
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4" />Compare Runs
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">Run A (baseline)</p>
              <Select value={runAId} onValueChange={setRunAId}>
                <SelectTrigger className="h-8 text-xs rounded-sm">
                  <SelectValue placeholder="Select run A..." />
                </SelectTrigger>
                <SelectContent>
                  {runs.map(r => (
                    <SelectItem key={r._id} value={r._id} disabled={r._id === runBId}>
                      {formatDate(r.run_timestamp)} — {r.total_recommendations} recs
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {loadingA && <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Loading...</p>}
              {recsA.length > 0 && !loadingA && <p className="text-xs text-muted-foreground mt-1">{recsA.length} recommendations loaded</p>}
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">Run B (comparison)</p>
              <Select value={runBId} onValueChange={setRunBId}>
                <SelectTrigger className="h-8 text-xs rounded-sm">
                  <SelectValue placeholder="Select run B..." />
                </SelectTrigger>
                <SelectContent>
                  {runs.map(r => (
                    <SelectItem key={r._id} value={r._id} disabled={r._id === runAId}>
                      {formatDate(r.run_timestamp)} — {r.total_recommendations} recs
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {loadingB && <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Loading...</p>}
              {recsB.length > 0 && !loadingB && <p className="text-xs text-muted-foreground mt-1">{recsB.length} recommendations loaded</p>}
            </div>
          </div>
        </CardContent>
      </Card>

      {!diff && (runAId || runBId) && !loadingA && !loadingB && (
        <p className="text-sm text-muted-foreground text-center py-4">Select both runs to see a diff.</p>
      )}

      {diff && (
        <>
          <div className="grid grid-cols-4 gap-3">
            <Card className="border shadow-none rounded-sm cursor-pointer" onClick={() => setFilter(filter === 'added' ? 'all' : 'added')}>
              <CardContent className="p-3">
                <p className="text-[10px] text-muted-foreground mb-0.5">New</p>
                <p className="text-xl font-semibold text-green-700">+{diff.added.length}</p>
              </CardContent>
            </Card>
            <Card className="border shadow-none rounded-sm cursor-pointer" onClick={() => setFilter(filter === 'removed' ? 'all' : 'removed')}>
              <CardContent className="p-3">
                <p className="text-[10px] text-muted-foreground mb-0.5">Dropped</p>
                <p className="text-xl font-semibold text-red-600">-{diff.removed.length}</p>
              </CardContent>
            </Card>
            <Card className="border shadow-none rounded-sm cursor-pointer" onClick={() => setFilter(filter === 'changed' ? 'all' : 'changed')}>
              <CardContent className="p-3">
                <p className="text-[10px] text-muted-foreground mb-0.5">Changed</p>
                <p className="text-xl font-semibold text-amber-700">{diff.changed.length}</p>
              </CardContent>
            </Card>
            <Card className="border shadow-none rounded-sm">
              <CardContent className="p-3">
                <p className="text-[10px] text-muted-foreground mb-0.5">Net Qty Δ</p>
                <p className={`text-xl font-semibold ${totalQtyDelta >= 0 ? 'text-green-700' : 'text-red-600'}`}>
                  {totalQtyDelta >= 0 ? '+' : ''}{totalQtyDelta}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="border shadow-none rounded-sm">
            <CardHeader className="pb-2 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold">
                {filter === 'all' ? 'All Changes' : filter === 'added' ? 'New Recommendations' : filter === 'removed' ? 'Dropped Recommendations' : 'Changed Recommendations'}
                <span className="ml-2 font-normal text-muted-foreground text-xs">({displayRows.length})</span>
              </CardTitle>
              {filter !== 'all' && (
                <button onClick={() => setFilter('all')} className="text-xs text-primary hover:underline">Clear filter</button>
              )}
            </CardHeader>
            <CardContent className="p-0">
              <ScrollArea className="h-[460px]">
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs">
                      <TableHead className="w-20">Status</TableHead>
                      <TableHead>SKU</TableHead>
                      <TableHead>Route</TableHead>
                      <TableHead className="text-right">Qty A</TableHead>
                      <TableHead className="text-right">Qty B</TableHead>
                      <TableHead className="text-right">Qty Δ</TableHead>
                      <TableHead className="text-right">Score A</TableHead>
                      <TableHead className="text-right">Score B</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {displayRows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-sm text-muted-foreground">No rows in this category.</TableCell>
                      </TableRow>
                    )}
                    {displayRows.map((row, i) => {
                      const badge = TYPE_BADGE[row.type]
                      return (
                        <TableRow key={i} className={`text-xs ${TYPE_STYLES[row.type]}`}>
                          <TableCell>
                            <Badge className={`text-[10px] rounded-sm ${badge.cls}`}>{badge.label}</Badge>
                          </TableCell>
                          <TableCell className="font-mono font-medium">{row.sku}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {row.source_node_name} → {row.dest_node_name}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.qty_a !== null ? row.qty_a : <Minus className="w-3 h-3 ml-auto text-muted-foreground" />}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.qty_b !== null ? row.qty_b : <Minus className="w-3 h-3 ml-auto text-muted-foreground" />}
                          </TableCell>
                          <TableCell className="text-right">
                            <DeltaCell value={row.qty_delta} />
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {row.score_a !== null ? row.score_a : '—'}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {row.score_b !== null ? row.score_b : '—'}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
