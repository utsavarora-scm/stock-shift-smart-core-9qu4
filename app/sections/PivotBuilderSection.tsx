'use client'

import React, { useState, useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Loader2, Sparkles, X, Table as TableIcon, Filter } from 'lucide-react'

interface MetricConfig {
  field: string
  aggregation: 'sum' | 'avg' | 'count' | 'min' | 'max'
  label: string
}

interface PivotConfig {
  rows: string[]
  columns: string[]
  metrics: MetricConfig[]
}

interface Filters {
  skus: string[]
  sourceNodes: string[]
  destNodes: string[]
  dateFrom: string
  dateTo: string
}

interface PivotBuilderProps {
  recommendations: any[]
  model?: string
}

const DIMENSIONS = [
  { value: 'sku', label: 'SKU' },
  { value: 'source_node', label: 'Source Node' },
  { value: 'source_node_name', label: 'Source Name' },
  { value: 'dest_node', label: 'Dest Node' },
  { value: 'dest_node_name', label: 'Dest Name' },
  { value: 'status', label: 'Status' },
  { value: 'dispatch_date', label: 'Dispatch Date' },
  { value: 'arrival_date', label: 'Arrival Date' },
]

const METRIC_FIELDS = [
  { value: 'transfer_qty', label: 'Transfer Qty' },
  { value: 'priority_score', label: 'Priority Score' },
  { value: 'dest_projected_doh_before', label: 'DOH Before' },
  { value: 'dest_projected_doh_after', label: 'DOH After' },
  { value: 'source_doh_after_transfer', label: 'Source DOH After' },
  { value: 'source_current_stock', label: 'Source Stock' },
  { value: 'dest_current_stock', label: 'Dest Stock' },
  { value: 'source_forecast_qty', label: 'Source Forecast' },
  { value: 'dest_forecast_qty', label: 'Dest Forecast' },
  { value: 'gmv_protected', label: 'GMV Protected' },
  { value: 'margin_saved', label: 'Margin Saved' },
  { value: 'transfer_cost', label: 'Transfer Cost' },
  { value: 'net_benefit', label: 'Net Benefit' },
  { value: 'count', label: 'Count' },
]

const AGGREGATIONS = ['sum', 'avg', 'count', 'min', 'max'] as const

function aggregate(values: number[], agg: string): number {
  if (agg === 'count') return values.length
  if (values.length === 0) return 0
  const nums = values.filter(v => typeof v === 'number' && !isNaN(v))
  if (nums.length === 0) return 0
  if (agg === 'sum') return nums.reduce((a, b) => a + b, 0)
  if (agg === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length
  if (agg === 'min') return Math.min(...nums)
  if (agg === 'max') return Math.max(...nums)
  return 0
}

function formatValue(val: number, agg: string): string {
  if (agg === 'count') return String(Math.round(val))
  if (Number.isInteger(val)) return String(val)
  return val.toFixed(1)
}

function buildPivot(data: any[], rows: string[], columns: string[], metrics: MetricConfig[]) {
  const groups = new Map<string, Map<string, number[][]>>()

  for (const item of data) {
    const rowKey = rows.map(r => String(item[r] ?? 'N/A')).join(' | ')
    const colKey = columns.map(c => String(item[c] ?? 'N/A')).join(' | ')

    if (!groups.has(rowKey)) groups.set(rowKey, new Map())
    const rowGroup = groups.get(rowKey)!
    if (!rowGroup.has(colKey)) rowGroup.set(colKey, metrics.map(() => []))

    const cellValues = rowGroup.get(colKey)!
    for (let i = 0; i < metrics.length; i++) {
      const m = metrics[i]
      const val = m.field === 'count' ? 1 : Number(item[m.field] ?? 0)
      cellValues[i].push(val)
    }
  }

  const rowKeys = Array.from(groups.keys()).sort()
  const colKeysSet = new Set<string>()
  for (const [, cols] of groups) {
    for (const [ck] of cols) colKeysSet.add(ck)
  }
  const colKeys = Array.from(colKeysSet).sort()

  const pivotRows = rowKeys.map(rk => {
    const cols = groups.get(rk)!
    return {
      rowKey: rk,
      cells: colKeys.map(ck => {
        const values = cols.get(ck) || metrics.map(() => [])
        return values.map((vals, i) => aggregate(vals, metrics[i].aggregation))
      }),
      rowTotals: metrics.map((m, i) => {
        const allVals: number[] = []
        for (const [, cellValues] of cols) {
          allVals.push(...cellValues[i])
        }
        return aggregate(allVals, m.aggregation)
      }),
    }
  })

  const colTotals = colKeys.map(ck => {
    return metrics.map((m, i) => {
      const allVals: number[] = []
      for (const [, cols] of groups) {
        const cellValues = cols.get(ck)
        if (cellValues) allVals.push(...cellValues[i])
      }
      return aggregate(allVals, m.aggregation)
    })
  })

  const grandTotal = metrics.map((m, i) => {
    const allVals: number[] = []
    for (const [, cols] of groups) {
      for (const [, cellValues] of cols) {
        allVals.push(...cellValues[i])
      }
    }
    return aggregate(allVals, m.aggregation)
  })

  return { rowKeys, colKeys, rows: pivotRows, colTotals, grandTotal }
}

function applyFilters(data: any[], filters: Filters): any[] {
  return data.filter(item => {
    if (filters.skus.length > 0 && !filters.skus.includes(item.sku)) return false
    if (filters.sourceNodes.length > 0 && !filters.sourceNodes.includes(item.source_node)) return false
    if (filters.destNodes.length > 0 && !filters.destNodes.includes(item.dest_node)) return false
    if (filters.dateFrom) {
      const from = filters.dateFrom
      if (item.dispatch_date < from && item.arrival_date < from) return false
    }
    if (filters.dateTo) {
      const to = filters.dateTo
      if (item.dispatch_date > to && item.arrival_date > to) return false
    }
    return true
  })
}

export default function PivotBuilderSection({ recommendations, model }: PivotBuilderProps) {
  const [prompt, setPrompt] = useState('')
  const [loading, setLoading] = useState(false)
  const [config, setConfig] = useState<PivotConfig>({
    rows: ['sku'],
    columns: ['status'],
    metrics: [
      { field: 'transfer_qty', aggregation: 'sum', label: 'Total Qty' },
      { field: 'dest_current_stock', aggregation: 'sum', label: 'Dest Stock' },
    ],
  })

  const [filters, setFilters] = useState<Filters>({
    skus: [],
    sourceNodes: [],
    destNodes: [],
    dateFrom: '',
    dateTo: '',
  })

  const [newRowField, setNewRowField] = useState('')
  const [newColField, setNewColField] = useState('')
  const [newMetricField, setNewMetricField] = useState('')
  const [newMetricAgg, setNewMetricAgg] = useState<typeof AGGREGATIONS[number]>('sum')

  const [newFilterSku, setNewFilterSku] = useState('')
  const [newFilterSrc, setNewFilterSrc] = useState('')
  const [newFilterDest, setNewFilterDest] = useState('')

  const allSkus = useMemo(() => {
    const set = new Set<string>()
    recommendations.forEach(r => { if (r.sku) set.add(r.sku) })
    return Array.from(set).sort()
  }, [recommendations])

  const allSourceNodes = useMemo(() => {
    const set = new Set<string>()
    recommendations.forEach(r => { if (r.source_node) set.add(r.source_node) })
    return Array.from(set).sort()
  }, [recommendations])

  const allDestNodes = useMemo(() => {
    const set = new Set<string>()
    recommendations.forEach(r => { if (r.dest_node) set.add(r.dest_node) })
    return Array.from(set).sort()
  }, [recommendations])

  const filteredData = useMemo(() => {
    if (!Array.isArray(recommendations)) return []
    return applyFilters(recommendations, filters)
  }, [recommendations, filters])

  const pivotData = useMemo(() => {
    if (filteredData.length === 0) return null
    return buildPivot(filteredData, config.rows, config.columns, config.metrics)
  }, [filteredData, config])

  const availableRowFields = DIMENSIONS.filter(d => !config.rows.includes(d.value) && !config.columns.includes(d.value))
  const availableColFields = DIMENSIONS.filter(d => !config.rows.includes(d.value) && !config.columns.includes(d.value))
  const availableMetricFields = METRIC_FIELDS.filter(m => !config.metrics.some(cm => cm.field === m.value))

  const handleGenerate = async () => {
    if (!prompt.trim()) return
    setLoading(true)
    try {
      const { callAIAgent } = await import('@/lib/aiAgent')
      const result = await callAIAgent(
        `User wants this pivot table: "${prompt.trim()}"

Available dimensions (use exact values): sku, source_node, source_node_name, dest_node, dest_node_name, status, dispatch_date, arrival_date
Available metrics: transfer_qty, priority_score, dest_projected_doh_before, dest_projected_doh_after, source_doh_after_transfer, source_current_stock, dest_current_stock, source_forecast_qty, dest_forecast_qty, gmv_protected, margin_saved, transfer_cost, net_benefit, count
Valid aggregations: sum, avg, count, min, max

Return ONLY this JSON (no markdown, no explanation):
{"rows":["field1"],"columns":["field2"],"metrics":[{"field":"transfer_qty","aggregation":"sum","label":"Total Qty"}]}

Pick fields that make sense for the user's request. Use 1-2 rows, 0-1 columns, 1-3 metrics.`,
        'recommendation-reasoning',
        { model }
      )
      if (result?.success) {
        const cfg = result?.response?.result
        if (cfg?.rows && Array.isArray(cfg.rows) && cfg?.columns && Array.isArray(cfg.columns) && cfg?.metrics && Array.isArray(cfg.metrics)) {
          const validMetrics = cfg.metrics.filter((m: any) =>
            m.field && m.aggregation && AGGREGATIONS.includes(m.aggregation)
          ).map((m: any) => ({
            field: String(m.field),
            aggregation: m.aggregation as typeof AGGREGATIONS[number],
            label: String(m.label || `${m.field} (${m.aggregation})`),
          }))
          if (validMetrics.length > 0) {
            setConfig({
              rows: cfg.rows.map(String).filter((r: string) => DIMENSIONS.some(d => d.value === r)),
              columns: cfg.columns.map(String).filter((c: string) => DIMENSIONS.some(d => d.value === c)),
              metrics: validMetrics,
            })
          }
        }
      }
    } catch (err) {
      console.error('Pivot generation failed:', err)
    }
    setLoading(false)
  }

  const addRow = (field: string) => {
    if (!field || config.rows.includes(field)) return
    setConfig(prev => ({ ...prev, rows: [...prev.rows, field] }))
    setNewRowField('')
  }

  const removeRow = (field: string) => {
    setConfig(prev => ({ ...prev, rows: prev.rows.filter(r => r !== field) }))
  }

  const addColumn = (field: string) => {
    if (!field || config.columns.includes(field)) return
    setConfig(prev => ({ ...prev, columns: [...prev.columns, field] }))
    setNewColField('')
  }

  const removeColumn = (field: string) => {
    setConfig(prev => ({ ...prev, columns: prev.columns.filter(c => c !== field) }))
  }

  const addMetric = () => {
    if (!newMetricField) return
    const fieldInfo = METRIC_FIELDS.find(m => m.value === newMetricField)
    if (!fieldInfo) return
    const label = `${fieldInfo.label} (${newMetricAgg})`
    setConfig(prev => ({
      ...prev,
      metrics: [...prev.metrics, { field: newMetricField, aggregation: newMetricAgg, label }],
    }))
    setNewMetricField('')
    setNewMetricAgg('sum')
  }

  const removeMetric = (index: number) => {
    setConfig(prev => ({ ...prev, metrics: prev.metrics.filter((_, i) => i !== index) }))
  }

  const addFilterSku = (sku: string) => {
    if (!sku || filters.skus.includes(sku)) return
    setFilters(prev => ({ ...prev, skus: [...prev.skus, sku] }))
    setNewFilterSku('')
  }

  const removeFilterSku = (sku: string) => {
    setFilters(prev => ({ ...prev, skus: prev.skus.filter(s => s !== sku) }))
  }

  const addFilterSrc = (node: string) => {
    if (!node || filters.sourceNodes.includes(node)) return
    setFilters(prev => ({ ...prev, sourceNodes: [...prev.sourceNodes, node] }))
    setNewFilterSrc('')
  }

  const removeFilterSrc = (node: string) => {
    setFilters(prev => ({ ...prev, sourceNodes: prev.sourceNodes.filter(n => n !== node) }))
  }

  const addFilterDest = (node: string) => {
    if (!node || filters.destNodes.includes(node)) return
    setFilters(prev => ({ ...prev, destNodes: [...prev.destNodes, node] }))
    setNewFilterDest('')
  }

  const removeFilterDest = (node: string) => {
    setFilters(prev => ({ ...prev, destNodes: prev.destNodes.filter(n => n !== node) }))
  }

  const clearFilters = () => {
    setFilters({ skus: [], sourceNodes: [], destNodes: [], dateFrom: '', dateTo: '' })
  }

  const activeFilterCount = filters.skus.length + filters.sourceNodes.length + filters.destNodes.length + (filters.dateFrom ? 1 : 0) + (filters.dateTo ? 1 : 0)

  const dimLabel = (value: string) => DIMENSIONS.find(d => d.value === value)?.label || value

  return (
    <div className="space-y-4 p-6">
      {/* Prompt Section */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            AI Pivot Generator
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <Input
              placeholder="Describe the pivot view you want... e.g. 'total transfer qty by sku and status'"
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              className="text-xs rounded-sm"
              onKeyDown={e => e.key === 'Enter' && handleGenerate()}
            />
            <Button
              size="sm"
              className="rounded-sm text-xs whitespace-nowrap"
              onClick={handleGenerate}
              disabled={loading || !prompt.trim()}
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Sparkles className="w-3.5 h-3.5 mr-1" />Generate Data View</>}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Filters Section */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-semibold flex items-center gap-2">
            <Filter className="w-3.5 h-3.5" />
            Filters
            {activeFilterCount > 0 && (
              <Badge variant="secondary" className="text-[10px] rounded-sm">{activeFilterCount} active</Badge>
            )}
            {activeFilterCount > 0 && (
              <button onClick={clearFilters} className="text-[10px] text-primary hover:underline ml-auto">Clear all</button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            {/* SKU Filter */}
            <div className="space-y-1.5">
              <span className="text-[10px] text-muted-foreground font-medium">SKU</span>
              <div className="flex flex-wrap gap-1 min-h-[22px]">
                {filters.skus.map(sku => (
                  <Badge key={sku} variant="secondary" className="text-[10px] rounded-sm gap-1">
                    {sku}
                    <button onClick={() => removeFilterSku(sku)} className="hover:text-destructive"><X className="w-2.5 h-2.5" /></button>
                  </Badge>
                ))}
              </div>
              <Select value={newFilterSku} onValueChange={v => { setNewFilterSku(v); addFilterSku(v) }}>
                <SelectTrigger className="h-7 text-xs rounded-sm"><SelectValue placeholder="Add SKU..." /></SelectTrigger>
                <SelectContent>
                  {allSkus.filter(s => !filters.skus.includes(s)).map(s => <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>)}
                  {allSkus.length === 0 && <SelectItem value="none" disabled className="text-xs">No data</SelectItem>}
                </SelectContent>
              </Select>
            </div>

            {/* Source Node Filter */}
            <div className="space-y-1.5">
              <span className="text-[10px] text-muted-foreground font-medium">Source Warehouse</span>
              <div className="flex flex-wrap gap-1 min-h-[22px]">
                {filters.sourceNodes.map(node => (
                  <Badge key={node} variant="secondary" className="text-[10px] rounded-sm gap-1">
                    {node}
                    <button onClick={() => removeFilterSrc(node)} className="hover:text-destructive"><X className="w-2.5 h-2.5" /></button>
                  </Badge>
                ))}
              </div>
              <Select value={newFilterSrc} onValueChange={v => { setNewFilterSrc(v); addFilterSrc(v) }}>
                <SelectTrigger className="h-7 text-xs rounded-sm"><SelectValue placeholder="Add source..." /></SelectTrigger>
                <SelectContent>
                  {allSourceNodes.filter(n => !filters.sourceNodes.includes(n)).map(n => <SelectItem key={n} value={n} className="text-xs">{n}</SelectItem>)}
                  {allSourceNodes.length === 0 && <SelectItem value="none" disabled className="text-xs">No data</SelectItem>}
                </SelectContent>
              </Select>
            </div>

            {/* Dest Node Filter */}
            <div className="space-y-1.5">
              <span className="text-[10px] text-muted-foreground font-medium">Dest Warehouse</span>
              <div className="flex flex-wrap gap-1 min-h-[22px]">
                {filters.destNodes.map(node => (
                  <Badge key={node} variant="secondary" className="text-[10px] rounded-sm gap-1">
                    {node}
                    <button onClick={() => removeFilterDest(node)} className="hover:text-destructive"><X className="w-2.5 h-2.5" /></button>
                  </Badge>
                ))}
              </div>
              <Select value={newFilterDest} onValueChange={v => { setNewFilterDest(v); addFilterDest(v) }}>
                <SelectTrigger className="h-7 text-xs rounded-sm"><SelectValue placeholder="Add dest..." /></SelectTrigger>
                <SelectContent>
                  {allDestNodes.filter(n => !filters.destNodes.includes(n)).map(n => <SelectItem key={n} value={n} className="text-xs">{n}</SelectItem>)}
                  {allDestNodes.length === 0 && <SelectItem value="none" disabled className="text-xs">No data</SelectItem>}
                </SelectContent>
              </Select>
            </div>

            {/* Date From */}
            <div className="space-y-1.5">
              <span className="text-[10px] text-muted-foreground font-medium">Date From</span>
              <Input
                type="date"
                value={filters.dateFrom}
                onChange={e => setFilters(prev => ({ ...prev, dateFrom: e.target.value }))}
                className="h-7 text-xs rounded-sm"
              />
            </div>

            {/* Date To */}
            <div className="space-y-1.5">
              <span className="text-[10px] text-muted-foreground font-medium">Date To</span>
              <Input
                type="date"
                value={filters.dateTo}
                onChange={e => setFilters(prev => ({ ...prev, dateTo: e.target.value }))}
                className="h-7 text-xs rounded-sm"
              />
            </div>
          </div>
          {filteredData.length !== (recommendations?.length || 0) && (
            <p className="text-[10px] text-muted-foreground mt-2">
              Showing {filteredData.length} of {recommendations?.length || 0} recommendations
            </p>
          )}
        </CardContent>
      </Card>

      {/* Manual Controls */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Rows */}
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold">Row Dimensions</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1">
              {config.rows.map(field => (
                <Badge key={field} variant="secondary" className="text-[10px] rounded-sm gap-1">
                  {dimLabel(field)}
                  <button onClick={() => removeRow(field)} className="hover:text-destructive"><X className="w-3 h-3" /></button>
                </Badge>
              ))}
              {config.rows.length === 0 && <span className="text-[10px] text-muted-foreground italic">No rows selected</span>}
            </div>
            <div className="flex gap-1">
              <Select value={newRowField} onValueChange={v => { setNewRowField(v); addRow(v) }}>
                <SelectTrigger className="h-7 text-xs rounded-sm flex-1"><SelectValue placeholder="Add row..." /></SelectTrigger>
                <SelectContent>
                  {availableRowFields.map(d => <SelectItem key={d.value} value={d.value} className="text-xs">{d.label}</SelectItem>)}
                  {availableRowFields.length === 0 && <SelectItem value="none" disabled className="text-xs">No fields left</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Columns */}
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold">Column Dimensions</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1">
              {config.columns.map(field => (
                <Badge key={field} variant="secondary" className="text-[10px] rounded-sm gap-1">
                  {dimLabel(field)}
                  <button onClick={() => removeColumn(field)} className="hover:text-destructive"><X className="w-3 h-3" /></button>
                </Badge>
              ))}
              {config.columns.length === 0 && <span className="text-[10px] text-muted-foreground italic">No columns selected</span>}
            </div>
            <div className="flex gap-1">
              <Select value={newColField} onValueChange={v => { setNewColField(v); addColumn(v) }}>
                <SelectTrigger className="h-7 text-xs rounded-sm flex-1"><SelectValue placeholder="Add column..." /></SelectTrigger>
                <SelectContent>
                  {availableColFields.map(d => <SelectItem key={d.value} value={d.value} className="text-xs">{d.label}</SelectItem>)}
                  {availableColFields.length === 0 && <SelectItem value="none" disabled className="text-xs">No fields left</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Metrics */}
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold">Metrics</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap gap-1">
              {config.metrics.map((m, i) => (
                <Badge key={`${m.field}-${i}`} variant="outline" className="text-[10px] rounded-sm gap-1">
                  {m.label}
                  <button onClick={() => removeMetric(i)} className="hover:text-destructive"><X className="w-3 h-3" /></button>
                </Badge>
              ))}
              {config.metrics.length === 0 && <span className="text-[10px] text-muted-foreground italic">No metrics selected</span>}
            </div>
            <div className="flex gap-1">
              <Select value={newMetricField} onValueChange={setNewMetricField}>
                <SelectTrigger className="h-7 text-xs rounded-sm flex-1"><SelectValue placeholder="Field" /></SelectTrigger>
                <SelectContent>
                  {availableMetricFields.map(m => <SelectItem key={m.value} value={m.value} className="text-xs">{m.label}</SelectItem>)}
                  {availableMetricFields.length === 0 && <SelectItem value="none" disabled className="text-xs">No fields left</SelectItem>}
                </SelectContent>
              </Select>
              <Select value={newMetricAgg} onValueChange={(v: any) => setNewMetricAgg(v)}>
                <SelectTrigger className="h-7 text-xs rounded-sm w-24"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {AGGREGATIONS.map(a => <SelectItem key={a} value={a} className="text-xs">{a}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button size="sm" className="h-7 text-[10px] rounded-sm px-2" onClick={addMetric} disabled={!newMetricField}>Add</Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Pivot Table */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <TableIcon className="w-4 h-4" />
            Pivot View
            {config.rows.length > 0 && (
              <span className="text-[10px] text-muted-foreground font-normal">
                Rows: {config.rows.map(dimLabel).join(', ')} · Cols: {config.columns.map(dimLabel).join(', ') || '—'}
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {!Array.isArray(recommendations) || recommendations.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Upload and generate recommendations to build pivot views.
            </div>
          ) : filteredData.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No recommendations match the current filters. Try adjusting them.
            </div>
          ) : !pivotData ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Configure rows, columns, and metrics above to build your pivot view.
            </div>
          ) : (
            <ScrollArea className="h-[500px]">
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead className="bg-muted/50 font-semibold">
                      {config.rows.map(dimLabel).join(' + ') || 'Row'}
                    </TableHead>
                    {pivotData.colKeys.map(ck => (
                      <TableHead key={ck} className="text-xs bg-muted/50 font-semibold text-center">{ck}</TableHead>
                    ))}
                    <TableHead className="text-xs bg-muted/50 font-semibold text-center">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pivotData.rows.map(row => (
                    <TableRow key={row.rowKey} className="text-xs">
                      <TableCell className="font-medium whitespace-nowrap">{row.rowKey}</TableCell>
                      {row.cells.map((cellValues, ci) => (
                        <TableCell key={ci} className="text-center">
                          <div className="space-y-0.5">
                            {cellValues.map((val, mi) => (
                              <div key={mi} className="text-[10px]">
                                <span className="text-muted-foreground">{config.metrics[mi].label}:</span>{' '}
                                <span className="font-semibold">{formatValue(val, config.metrics[mi].aggregation)}</span>
                              </div>
                            ))}
                          </div>
                        </TableCell>
                      ))}
                      <TableCell className="text-center bg-muted/20">
                        <div className="space-y-0.5">
                          {row.rowTotals.map((val, mi) => (
                            <div key={mi} className="text-[10px]">
                              <span className="text-muted-foreground">{config.metrics[mi].label}:</span>{' '}
                              <span className="font-semibold">{formatValue(val, config.metrics[mi].aggregation)}</span>
                            </div>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {/* Column Totals Row */}
                  <TableRow className="text-xs bg-muted/30 font-semibold">
                    <TableCell>Total</TableCell>
                    {pivotData.colTotals.map((totals, ci) => (
                      <TableCell key={ci} className="text-center">
                        <div className="space-y-0.5">
                          {totals.map((val, mi) => (
                            <div key={mi} className="text-[10px]">
                              <span className="text-muted-foreground">{config.metrics[mi].label}:</span>{' '}
                              <span className="font-semibold">{formatValue(val, config.metrics[mi].aggregation)}</span>
                            </div>
                          ))}
                        </div>
                      </TableCell>
                    ))}
                    <TableCell className="text-center">
                      <div className="space-y-0.5">
                        {pivotData.grandTotal.map((val, mi) => (
                          <div key={mi} className="text-[10px]">
                            <span className="text-muted-foreground">{config.metrics[mi].label}:</span>{' '}
                            <span className="font-semibold">{formatValue(val, config.metrics[mi].aggregation)}</span>
                          </div>
                        ))}
                      </div>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
