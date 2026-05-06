'use client'

import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Clock, Eye, ArrowLeftRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface RunRecord {
  _id: string
  run_timestamp: string
  input_file_summary: string
  total_recommendations: number
  total_exceptions: number
  total_insights?: number
  status: string
  run_version?: string
}

interface HistoryProps {
  runs: RunRecord[]
  loading: boolean
  onViewRun: (runId: string) => void
  onCompareRun?: (runId: string) => void
}

export default function HistorySection({ runs, loading, onViewRun, onCompareRun }: HistoryProps) {
  const safeRuns = Array.isArray(runs) ? runs : []

  return (
    <div className="p-6">
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Clock className="w-4 h-4" />Run History
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="h-[500px]">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead>Date</TableHead>
                  <TableHead>Input Summary</TableHead>
                  <TableHead className="text-right">Recommendations</TableHead>
                  <TableHead className="text-right">Insights</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-sm text-muted-foreground">Loading runs...</TableCell>
                  </TableRow>
                )}
                {!loading && safeRuns.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-sm text-muted-foreground">No runs yet. Generate your first recommendations from the Dashboard.</TableCell>
                  </TableRow>
                )}
                {safeRuns.map(run => {
                  const dateStr = run.run_timestamp ? new Date(run.run_timestamp).toLocaleString() : 'N/A'
                  return (
                    <TableRow key={run._id} className="text-xs">
                      <TableCell className="whitespace-nowrap">{dateStr}</TableCell>
                      <TableCell className="max-w-[250px] truncate text-muted-foreground">{run.input_file_summary || '-'}</TableCell>
                      <TableCell className="text-right font-semibold">{run.total_recommendations}</TableCell>
                      <TableCell className="text-right">
                        <span className={(run.total_insights ?? run.total_exceptions) > 0 ? 'text-orange-600 font-semibold' : ''}>{run.total_insights ?? run.total_exceptions}</span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Badge className={`text-[10px] rounded-sm ${run.status === 'completed' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}`}>{run.status}</Badge>
                          {run.run_version && <Badge variant="outline" className="text-[10px] rounded-sm">{run.run_version}</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="ghost" className="h-6 text-xs rounded-sm" onClick={() => onViewRun(run._id)}>
                            <Eye className="w-3 h-3 mr-1" />View
                          </Button>
                          {onCompareRun && (
                            <Button size="sm" variant="ghost" className="h-6 text-xs rounded-sm" onClick={() => onCompareRun(run._id)}>
                              <ArrowLeftRight className="w-3 h-3 mr-1" />Compare
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
