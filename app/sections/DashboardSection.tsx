'use client'

import React, { useCallback, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Loader2, Upload, FileText, CheckCircle2, AlertTriangle, X, BarChart3, Clock, Inbox, AlertCircle, Download } from 'lucide-react'
import { parseCsv, rebalance } from '@/lib/rebalancer'
import type { ClusterRow, InventoryRow, NormRow, ForecastRow, LeadTimeRow, ParsedInputs } from '@/lib/types'

interface RunSummary {
  lastRunDate: string
  recsGenerated: number
  exceptionsFlagged: number
  runsThisWeek: number
}

interface CsvFile {
  name: string
  label: string
  requiredColumns: string[]
  file: File | null
  valid: boolean | null
  error: string
}

interface DashboardProps {
  runSummary: RunSummary
  onGenerateComplete: (runId: string) => void
  activeAgentId: string | null
  setActiveAgentId: (id: string | null) => void
  genStep: number
  setGenStep: (v: number) => void
  generating: boolean
  setGenerating: (v: boolean) => void
  genError: string
  setGenError: (v: string) => void
  genProgress: string
  setGenProgress: (v: string) => void
  setRecommendations: (v: any[]) => void
  setExceptions: (v: any[]) => void
  setCurrentRunId: (v: string | null) => void
  loadRuns: () => Promise<void>
  model: string
}

const CSV_CONFIGS: Omit<CsvFile, 'file' | 'valid' | 'error'>[] = [
  { name: 'cluster_definition', label: 'Cluster Definition', requiredColumns: ['node_id', 'node_name', 'node_type', 'cluster_id'] },
  { name: 'inventory_snapshot', label: 'Inventory Snapshot', requiredColumns: ['node_id', 'sku', 'current_stock'] },
  { name: 'holding_norms', label: 'Holding Norms', requiredColumns: ['node_id', 'sku', 'min_doh'] },
  { name: 'demand_forecast', label: 'Demand Forecast', requiredColumns: ['node_id', 'sku', 'date', 'forecast_qty'] },
  { name: 'lead_times', label: 'Lead Times', requiredColumns: ['source_node_id', 'dest_node_id', 'lead_time_days'] },
]

export default function DashboardSection({
  runSummary, onGenerateComplete, activeAgentId, setActiveAgentId,
  genStep, setGenStep, generating, setGenerating, genError, setGenError,
  genProgress, setGenProgress, setRecommendations, setExceptions, setCurrentRunId, loadRuns,
  model
}: DashboardProps) {
  const [csvFiles, setCsvFiles] = useState<CsvFile[]>(
    CSV_CONFIGS.map(c => ({ ...c, file: null, valid: null, error: '' }))
  )

  const allValid = csvFiles.every(f => f.valid === true)

  const handleFileDrop = useCallback((idx: number, file: File) => {
    if (!file.name.endsWith('.csv')) {
      setCsvFiles(prev => prev.map((f, i) => i === idx ? { ...f, file: null, valid: false, error: 'Only .csv files accepted' } : f))
      return
    }
    const reader = new FileReader()
    reader.onload = (e) => {
      const text = e.target?.result as string
      const config = CSV_CONFIGS[idx]
      const { headers } = parseCsv(text)
      const missing = config.requiredColumns.filter(c => !headers.includes(c))
      if (missing.length > 0) {
        setCsvFiles(prev => prev.map((f, i) => i === idx ? { ...f, file, valid: false, error: `Missing columns: ${missing.join(', ')}` } : f))
      } else {
        setCsvFiles(prev => prev.map((f, i) => i === idx ? { ...f, file, valid: true, error: '' } : f))
      }
    }
    reader.readAsText(file)
  }, [])

  const handleGenerate = async () => {
    setGenerating(true)
    setGenError('')
    setGenStep(1)
    setGenProgress('Parsing CSV files...')

    try {
      const parsed: Record<string, any[]> = {}
      for (const csvFile of csvFiles) {
        if (!csvFile.file) throw new Error(`Missing file: ${csvFile.label}`)
        const text = await csvFile.file.text()
        const { rows } = parseCsv(text)
        parsed[csvFile.name] = rows
      }

      setGenStep(2)
      setGenProgress('Computing recommendations...')

      const inputs: ParsedInputs = {
        clusters: parsed['cluster_definition'] as ClusterRow[],
        inventory: parsed['inventory_snapshot'] as InventoryRow[],
        norms: parsed['holding_norms'] as NormRow[],
        forecast: parsed['demand_forecast'] as ForecastRow[],
        leadTimes: parsed['lead_times'] as LeadTimeRow[],
      }
      const { recommendations: top50, exceptions: localExceptions } = rebalance(inputs)

      setGenStep(3)
      setGenProgress('Saving to database...')

      const fileSummary = csvFiles.map(f => `${f.label}: ${f.file?.name || 'N/A'}`).join('; ')
      const runRes = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ run_timestamp: new Date().toISOString(), input_file_summary: fileSummary, total_recommendations: top50.length, total_exceptions: localExceptions.length, status: 'completed' }),
      })
      if (!runRes.ok) {
        const errText = await runRes.text().catch(() => '')
        throw new Error(`Failed to save run (${runRes.status}): ${errText || 'Server error'}`)
      }
      const runData = await runRes.json()
      const runId = runData?.data?._id

      if (!runId) {
        throw new Error(runData?.error || 'Failed to create run record in database')
      }

      // Save recommendations to DB (without reasoning yet)
      const recsWithRunId = top50.map(r => ({ ...r, run_id: runId }))
      const recsRes = await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(recsWithRunId),
      })
      if (!recsRes.ok) {
        const errText = await recsRes.text().catch(() => '')
        throw new Error(`Failed to save recommendations (${recsRes.status}): ${errText || 'Server error'}`)
      }
      const recsData = await recsRes.json()
      const savedRecs = Array.isArray(recsData?.data) ? recsData.data : []

      if (localExceptions.length > 0) {
        await fetch('/api/exceptions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(localExceptions.map(ex => ({ ...ex, run_id: runId }))),
        })
      }

      setCurrentRunId(runId)
      setRecommendations(savedRecs)
      setExceptions(localExceptions.map((ex, i) => ({ ...ex, _id: `temp_${i}`, run_id: runId })))
      await loadRuns()

      setGenStep(5)
      setGenProgress('')
      setGenerating(false)
      onGenerateComplete(runId)

    } catch (err: any) {
      setGenError(err?.message || 'Generation failed')
      setGenerating(false)
      setGenProgress('')
      setActiveAgentId(null)
    }
  }

  const steps = [
    'Parsing & validating data...',
    'Projecting inventory & detecting shortfalls...',
    'Saving results to database...',
    'Generating business reasoning...',
    'Complete',
  ]

  return (
    <div className="space-y-6 p-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Clock className="w-3.5 h-3.5" />Last Run</div>
            <p className="text-lg font-semibold">{runSummary.lastRunDate || 'Never'}</p>
          </CardContent>
        </Card>
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Inbox className="w-3.5 h-3.5" />Recommendations</div>
            <p className="text-lg font-semibold">{runSummary.recsGenerated}</p>
          </CardContent>
        </Card>
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertCircle className="w-3.5 h-3.5" />Exceptions</div>
            <p className="text-lg font-semibold">{runSummary.exceptionsFlagged}</p>
          </CardContent>
        </Card>
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><BarChart3 className="w-3.5 h-3.5" />Runs This Week</div>
            <p className="text-lg font-semibold">{runSummary.runsThisWeek}</p>
          </CardContent>
        </Card>
      </div>

      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold">Upload CSV Files</CardTitle>
          <a href="#" onClick={(e) => { e.preventDefault(); const files = ['cluster_definition','inventory_snapshot','holding_norms','demand_forecast','lead_times']; files.forEach(f => { const a = document.createElement('a'); a.href = `/samples/${f}.csv`; a.download = `${f}.csv`; a.click() }) }} className="flex items-center gap-1.5 text-xs text-primary hover:underline cursor-pointer">
            <Download className="w-3.5 h-3.5" />Download Samples
          </a>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-3">
            {csvFiles.slice(0, 3).map((cf, idx) => (
              <DropZone key={cf.name} config={cf} onDrop={(f) => handleFileDrop(idx, f)} onRemove={() => setCsvFiles(prev => prev.map((f, i) => i === idx ? { ...f, file: null, valid: null, error: '' } : f))} />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 mt-3">
            {csvFiles.slice(3).map((cf, idx) => (
              <DropZone key={cf.name} config={cf} onDrop={(f) => handleFileDrop(idx + 3, f)} onRemove={() => setCsvFiles(prev => prev.map((f, i) => i === (idx + 3) ? { ...f, file: null, valid: null, error: '' } : f))} />
            ))}
          </div>
        </CardContent>
      </Card>

      {genError && <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-sm border border-destructive/20">{genError}</div>}

      <div className="flex items-center gap-4">
        <Button onClick={handleGenerate} disabled={!allValid || generating} className="rounded-sm">
          {generating ? <><Loader2 className="w-4 h-4 animate-spin mr-2" />Generating...</> : 'Generate Recommendations'}
        </Button>
        {activeAgentId && <Badge variant="outline" className="text-xs animate-pulse">Agent processing...</Badge>}
      </div>

      {genStep > 0 && (
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4 space-y-3">
            {steps.map((label, i) => (
              <div key={i} className="flex items-center gap-3 text-sm">
                {genStep > i + 1 ? <CheckCircle2 className="w-4 h-4 text-green-600 flex-shrink-0" /> : genStep === i + 1 ? <Loader2 className="w-4 h-4 animate-spin text-primary flex-shrink-0" /> : <div className="w-4 h-4 rounded-full border border-muted-foreground/30 flex-shrink-0" />}
                <span className={genStep > i + 1 ? 'text-muted-foreground' : genStep === i + 1 ? 'font-medium' : 'text-muted-foreground/50'}>{label}</span>
              </div>
            ))}
            {genStep === 4 && genProgress && (
              <p className="text-xs text-muted-foreground pl-7">{genProgress}</p>
            )}
            <Progress value={(genStep / 5) * 100} className="h-1.5 mt-2" />
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function DropZone({ config, onDrop, onRemove }: { config: CsvFile; onDrop: (f: File) => void; onRemove: () => void }) {
  const [dragOver, setDragOver] = useState(false)

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (file) onDrop(file)
  }

  const borderColor = config.valid === true ? 'border-green-500' : config.valid === false ? 'border-destructive' : dragOver ? 'border-primary' : 'border-border'

  return (
    <div
      className={`border-2 border-dashed rounded-sm p-4 text-center cursor-pointer transition-colors ${borderColor} hover:border-primary/50`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      onClick={() => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.csv'
        input.onchange = (e: any) => { if (e.target.files[0]) onDrop(e.target.files[0]) }
        input.click()
      }}
    >
      {config.file ? (
        <div className="flex items-center justify-center gap-2">
          <FileText className="w-4 h-4 text-green-600" />
          <span className="text-xs font-medium truncate max-w-[120px]">{config.file.name}</span>
          <button onClick={(e) => { e.stopPropagation(); onRemove() }} className="text-muted-foreground hover:text-foreground"><X className="w-3 h-3" /></button>
        </div>
      ) : (
        <div className="space-y-1">
          <Upload className="w-5 h-5 mx-auto text-muted-foreground" />
          <p className="text-xs font-medium">{config.label}</p>
          <p className="text-[10px] text-muted-foreground">Drop CSV or click to browse</p>
        </div>
      )}
      {config.valid === false && config.error && <p className="text-[10px] text-destructive mt-1">{config.error}</p>}
      {config.valid === true && <div className="flex items-center justify-center gap-1 mt-1"><CheckCircle2 className="w-3 h-3 text-green-600" /><span className="text-[10px] text-green-600">Valid</span></div>}
    </div>
  )
}
