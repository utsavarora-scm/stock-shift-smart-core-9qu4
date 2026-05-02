'use client'

import React, { useState, useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Loader2, ChevronDown, ChevronUp, ArrowRight, AlertTriangle, Search, CheckCircle2, XCircle, Filter } from 'lucide-react'

interface Recommendation {
  _id?: string
  run_id: string
  rank: number
  sku: string
  source_node: string
  dest_node: string
  source_node_name: string
  dest_node_name: string
  transfer_qty: number
  dispatch_date: string
  arrival_date: string
  priority_score: number
  reasoning: string
  status: string
  dest_projected_doh_before: number
  dest_projected_doh_after: number
  source_doh_after_transfer: number
}

interface ExceptionItem {
  _id?: string
  run_id: string
  exception_type: string
  sku: string
  node: string
  description: string
  severity: string
  suggested_action: string
}

interface RecommendationsProps {
  recommendations: Recommendation[]
  exceptions: ExceptionItem[]
  runId: string
  readOnly?: boolean
  onUpdateStatus: (id: string, status: string) => void
  onFlagExceptions: () => void
  flaggingExceptions: boolean
  activeAgentId: string | null
  onGenerateReasoning?: (rec: Recommendation) => Promise<void>
  model?: string
}

function renderMarkdown(text: string) {
  if (!text) return null
  return (
    <div className="space-y-1">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('### ')) return <h4 key={i} className="font-semibold text-sm mt-2 mb-1">{line.slice(4)}</h4>
        if (line.startsWith('## ')) return <h3 key={i} className="font-semibold text-base mt-2 mb-1">{line.slice(3)}</h3>
        if (line.startsWith('# ')) return <h2 key={i} className="font-bold text-lg mt-3 mb-1">{line.slice(2)}</h2>
        if (line.startsWith('- ') || line.startsWith('* ')) return <li key={i} className="ml-4 list-disc text-sm">{formatInline(line.slice(2))}</li>
        if (/^\d+\.\s/.test(line)) return <li key={i} className="ml-4 list-decimal text-sm">{formatInline(line.replace(/^\d+\.\s/, ''))}</li>
        if (!line.trim()) return <div key={i} className="h-1" />
        return <p key={i} className="text-sm">{formatInline(line)}</p>
      })}
    </div>
  )
}

function formatInline(text: string) {
  const parts = text.split(/\*\*(.*?)\*\*/g)
  if (parts.length === 1) return text
  return parts.map((part, i) => i % 2 === 1 ? <strong key={i} className="font-semibold">{part}</strong> : part)
}

export default function RecommendationsSection({ recommendations, exceptions, runId, readOnly, onUpdateStatus, onFlagExceptions, flaggingExceptions, activeAgentId, onGenerateReasoning, model }: RecommendationsProps) {
  const [expandedRow, setExpandedRow] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [generatingReasoning, setGeneratingReasoning] = useState<Set<string>>(new Set())
  const [sortField, setSortField] = useState<string>('rank')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [statusFilter, setStatusFilter] = useState('all')
  const [showExceptions, setShowExceptions] = useState(false)

  const safeRecs = Array.isArray(recommendations) ? recommendations : []
  const safeExceptions = Array.isArray(exceptions) ? exceptions : []

  const skusAnalyzed = new Set(safeRecs.map(r => r.sku)).size
  const shortfallsFound = safeRecs.length
  const addressed = safeRecs.filter(r => r.status === 'approved').length
  const noSource = safeExceptions.filter(e => e.exception_type === 'no_feasible_source').length

  const filtered = useMemo(() => {
    let data = safeRecs.filter(r => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false
      if (searchTerm) {
        const s = searchTerm.toLowerCase()
        return r.sku?.toLowerCase().includes(s) || r.source_node_name?.toLowerCase().includes(s) || r.dest_node_name?.toLowerCase().includes(s)
      }
      return true
    })
    data.sort((a: any, b: any) => {
      const av = a[sortField] ?? 0
      const bv = b[sortField] ?? 0
      if (typeof av === 'number' && typeof bv === 'number') return sortDir === 'asc' ? av - bv : bv - av
      return sortDir === 'asc' ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av))
    })
    return data
  }, [safeRecs, searchTerm, sortField, sortDir, statusFilter])

  const toggleSort = (field: string) => {
    if (sortField === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortField(field); setSortDir('asc') }
  }

  const SortIcon = ({ field }: { field: string }) => {
    if (sortField !== field) return null
    return sortDir === 'asc' ? <ChevronUp className="w-3 h-3 inline ml-0.5" /> : <ChevronDown className="w-3 h-3 inline ml-0.5" />
  }

  const severityColor = (sev: string) => {
    switch (sev?.toLowerCase()) {
      case 'critical': return 'bg-red-100 text-red-800 border-red-200'
      case 'high': return 'bg-orange-100 text-orange-800 border-orange-200'
      case 'medium': return 'bg-yellow-100 text-yellow-800 border-yellow-200'
      default: return 'bg-blue-100 text-blue-800 border-blue-200'
    }
  }

  return (
    <div className="space-y-4 p-6">
      <div className="grid grid-cols-4 gap-3">
        <Card className="border shadow-none rounded-sm"><CardContent className="p-3 text-center"><p className="text-xs text-muted-foreground">SKUs Analyzed</p><p className="text-xl font-semibold">{skusAnalyzed}</p></CardContent></Card>
        <Card className="border shadow-none rounded-sm"><CardContent className="p-3 text-center"><p className="text-xs text-muted-foreground">Shortfalls Found</p><p className="text-xl font-semibold">{shortfallsFound}</p></CardContent></Card>
        <Card className="border shadow-none rounded-sm"><CardContent className="p-3 text-center"><p className="text-xs text-muted-foreground">Addressed</p><p className="text-xl font-semibold text-green-600">{addressed}</p></CardContent></Card>
        <Card className="border shadow-none rounded-sm"><CardContent className="p-3 text-center"><p className="text-xs text-muted-foreground">No Source Available</p><p className="text-xl font-semibold text-destructive">{noSource}</p></CardContent></Card>
      </div>

      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold">Transfer Recommendations</CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Search SKU, node..." className="h-7 pl-7 text-xs w-44 rounded-sm" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-7 text-xs w-28 rounded-sm"><Filter className="w-3 h-3 mr-1" /><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="approved">Approved</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="h-[400px]">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead className="cursor-pointer w-12" onClick={() => toggleSort('rank')}>Rank<SortIcon field="rank" /></TableHead>
                  <TableHead className="cursor-pointer" onClick={() => toggleSort('sku')}>SKU<SortIcon field="sku" /></TableHead>
                  <TableHead>Source / Destination</TableHead>
                  <TableHead className="cursor-pointer text-right" onClick={() => toggleSort('transfer_qty')}>Qty<SortIcon field="transfer_qty" /></TableHead>
                  <TableHead>Dispatch</TableHead>
                  <TableHead>Arrival</TableHead>
                  <TableHead className="text-right">DOH Before</TableHead>
                  <TableHead className="text-right">DOH After</TableHead>
                  <TableHead className="cursor-pointer text-right" onClick={() => toggleSort('priority_score')}>Priority<SortIcon field="priority_score" /></TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 && (
                  <TableRow><TableCell colSpan={10} className="text-center text-sm text-muted-foreground py-8">No recommendations found</TableCell></TableRow>
                )}
                {filtered.map(rec => {
                  const id = rec._id || `${rec.rank}-${rec.sku}`
                  const isExpanded = expandedRow === id
                  return (
                    <React.Fragment key={id}>
                      <TableRow className="text-xs cursor-pointer hover:bg-muted/50" onClick={() => setExpandedRow(isExpanded ? null : id)}>
                        <TableCell className="font-medium">{rec.rank}</TableCell>
                        <TableCell className="font-mono text-xs">{rec.sku}</TableCell>
                        <TableCell>
                          <span className="text-xs">{rec.source_node_name || rec.source_node}</span>
                          <ArrowRight className="w-3 h-3 inline mx-1 text-muted-foreground" />
                          <span className="text-xs">{rec.dest_node_name || rec.dest_node}</span>
                        </TableCell>
                        <TableCell className="text-right font-semibold">{rec.transfer_qty}</TableCell>
                        <TableCell className="text-xs">{rec.dispatch_date}</TableCell>
                        <TableCell className="text-xs">{rec.arrival_date}</TableCell>
                        <TableCell className="text-right"><span className={rec.dest_projected_doh_before < 3 ? 'text-destructive font-semibold' : ''}>{rec.dest_projected_doh_before}</span></TableCell>
                        <TableCell className="text-right text-green-600 font-semibold">{rec.dest_projected_doh_after}</TableCell>
                        <TableCell className="text-right"><Badge variant="outline" className="text-xs rounded-sm">{rec.priority_score}</Badge></TableCell>
                        <TableCell>
                          <Badge className={`text-[10px] rounded-sm ${rec.status === 'approved' ? 'bg-green-100 text-green-800' : rec.status === 'rejected' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'}`}>{rec.status}</Badge>
                        </TableCell>
                      </TableRow>
                      {isExpanded && (
                        <TableRow>
                          <TableCell colSpan={10} className="bg-muted/30 p-4">
                            <div className="space-y-3">
                              <div>
                                <p className="text-xs font-semibold mb-1">Business Reasoning</p>
                                {rec.reasoning ? renderMarkdown(rec.reasoning) : (
                                  <div className="flex items-center gap-2">
                                    <p className="text-xs text-muted-foreground italic">No reasoning generated</p>
                                    {onGenerateReasoning && !readOnly && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-6 text-[10px] rounded-sm"
                                        disabled={generatingReasoning.has(rec._id || `${rec.rank}-${rec.sku}`)}
                                        onClick={async (e) => {
                                          e.stopPropagation()
                                          const key = rec._id || `${rec.rank}-${rec.sku}`
                                          setGeneratingReasoning(prev => new Set(prev).add(key))
                                          try {
                                            await onGenerateReasoning(rec)
                                          } finally {
                                            setGeneratingReasoning(prev => {
                                              const next = new Set(prev)
                                              next.delete(key)
                                              return next
                                            })
                                          }
                                        }}
                                      >
                                        {generatingReasoning.has(rec._id || `${rec.rank}-${rec.sku}`) ? (
                                          <><Loader2 className="w-3 h-3 animate-spin mr-1" />Generating...</>
                                        ) : (
                                          'Generate Reasoning'
                                        )}
                                      </Button>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="grid grid-cols-3 gap-4 text-xs">
                                <div><span className="text-muted-foreground">Dest DOH Before:</span> <span className="font-semibold">{rec.dest_projected_doh_before}</span></div>
                                <div><span className="text-muted-foreground">Dest DOH After:</span> <span className="font-semibold text-green-600">{rec.dest_projected_doh_after}</span></div>
                                <div><span className="text-muted-foreground">Source DOH After:</span> <span className="font-semibold">{rec.source_doh_after_transfer}</span></div>
                              </div>
                              {!readOnly && rec.status === 'pending' && (
                                <div className="flex gap-2">
                                  <Button size="sm" className="h-7 text-xs rounded-sm bg-green-600 hover:bg-green-700" onClick={(e) => { e.stopPropagation(); onUpdateStatus(rec._id || '', 'approved') }}>
                                    <CheckCircle2 className="w-3 h-3 mr-1" />Approve
                                  </Button>
                                  <Button size="sm" variant="destructive" className="h-7 text-xs rounded-sm" onClick={(e) => { e.stopPropagation(); onUpdateStatus(rec._id || '', 'rejected') }}>
                                    <XCircle className="w-3 h-3 mr-1" />Reject
                                  </Button>
                                </div>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  )
                })}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      {!readOnly && (
        <div className="flex items-center gap-3">
          <Button variant="outline" className="rounded-sm text-xs" onClick={() => { setShowExceptions(true); onFlagExceptions() }} disabled={flaggingExceptions}>
            {flaggingExceptions ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />Analyzing Exceptions...</> : <><AlertTriangle className="w-3.5 h-3.5 mr-1.5" />Flag Exceptions</>}
          </Button>
          {activeAgentId && <Badge variant="outline" className="text-xs animate-pulse">Agent processing...</Badge>}
        </div>
      )}

      {(showExceptions || safeExceptions.length > 0) && (
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-orange-500" />Exceptions ({safeExceptions.length})</CardTitle></CardHeader>
          <CardContent className="p-0">
            <ScrollArea className="h-[300px]">
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead>Type</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead>Node</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Suggested Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {safeExceptions.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-xs text-muted-foreground py-6">No exceptions found</TableCell></TableRow>}
                  {safeExceptions.map((ex, i) => (
                    <TableRow key={ex._id || i} className="text-xs">
                      <TableCell><Badge variant="outline" className="text-[10px] rounded-sm">{ex.exception_type?.replace(/_/g, ' ')}</Badge></TableCell>
                      <TableCell><span className={`text-[10px] px-1.5 py-0.5 rounded border ${severityColor(ex.severity)}`}>{ex.severity}</span></TableCell>
                      <TableCell className="font-mono">{ex.sku}</TableCell>
                      <TableCell>{ex.node}</TableCell>
                      <TableCell className="max-w-[200px] truncate">{ex.description}</TableCell>
                      <TableCell className="max-w-[200px]">{ex.suggested_action || '-'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
