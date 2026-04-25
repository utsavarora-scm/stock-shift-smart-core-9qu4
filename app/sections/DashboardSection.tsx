'use client'

import React, { useCallback, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { LuLoader, LuUpload, LuFileText, LuCircleCheck, LuTriangleAlert, LuX, LuChartBar, LuClock, LuInbox, LuCircleAlert, LuDownload } from 'react-icons/lu'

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
}

const CSV_CONFIGS: Omit<CsvFile, 'file' | 'valid' | 'error'>[] = [
  { name: 'cluster_definition', label: 'Cluster Definition', requiredColumns: ['node_id', 'node_name', 'node_type', 'cluster_id'] },
  { name: 'inventory_snapshot', label: 'Inventory Snapshot', requiredColumns: ['node_id', 'sku', 'current_stock'] },
  { name: 'holding_norms', label: 'Holding Norms', requiredColumns: ['node_id', 'sku', 'min_doh'] },
  { name: 'demand_forecast', label: 'Demand Forecast', requiredColumns: ['node_id', 'sku', 'date', 'forecast_qty'] },
  { name: 'lead_times', label: 'Lead Times', requiredColumns: ['source_node_id', 'dest_node_id', 'lead_time_days'] },
]

function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.trim().split('\n')
  if (lines.length === 0) return { headers: [], rows: [] }
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/"/g, ''))
  const rows = lines.slice(1).filter(l => l.trim()).map(line => {
    const vals = line.split(',').map(v => v.trim().replace(/"/g, ''))
    const row: Record<string, string> = {}
    headers.forEach((h, i) => { row[h] = vals[i] || '' })
    return row
  })
  return { headers, rows }
}

export default function DashboardSection({
  runSummary, onGenerateComplete, activeAgentId, setActiveAgentId,
  genStep, setGenStep, generating, setGenerating, genError, setGenError,
  genProgress, setGenProgress, setRecommendations, setExceptions, setCurrentRunId, loadRuns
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
      // Step 1: Parse all CSV data
      const parsed: Record<string, any[]> = {}
      for (const csvFile of csvFiles) {
        if (!csvFile.file) throw new Error(`Missing file: ${csvFile.label}`)
        const text = await csvFile.file.text()
        const { rows } = parseCsv(text)
        parsed[csvFile.name] = rows
      }

      const clusters = parsed['cluster_definition']
      const inventory = parsed['inventory_snapshot']
      const norms = parsed['holding_norms']
      const forecast = parsed['demand_forecast']
      const leadTimes = parsed['lead_times']

      setGenStep(2)
      setGenProgress('Detecting shortfalls...')

      // Build lookup maps
      const clusterMap: Record<string, any> = {}
      clusters.forEach(c => { clusterMap[c.node_id] = c })

      const demandMap: Record<string, number> = {}
      const demandDays: Record<string, Set<string>> = {}
      forecast.forEach(f => {
        const key = `${f.node_id}__${f.sku}`
        demandMap[key] = (demandMap[key] || 0) + parseFloat(f.forecast_qty || '0')
        if (!demandDays[key]) demandDays[key] = new Set()
        demandDays[key].add(f.date)
      })
      const avgDemand: Record<string, number> = {}
      Object.keys(demandMap).forEach(k => {
        const days = demandDays[k]?.size || 1
        avgDemand[k] = demandMap[k] / days
      })

      const ltMap: Record<string, number> = {}
      let maxLt = 1
      leadTimes.forEach(lt => {
        const key = `${lt.source_node_id}__${lt.dest_node_id}`
        const val = parseFloat(lt.lead_time_days || '1')
        ltMap[key] = val
        if (val > maxLt) maxLt = val
      })

      const normMap: Record<string, number> = {}
      norms.forEach(n => {
        normMap[`${n.node_id}__${n.sku}`] = parseFloat(n.min_doh || '0')
      })

      const stockMap: Record<string, number> = {}
      inventory.forEach(inv => {
        stockMap[`${inv.node_id}__${inv.sku}`] = parseFloat(inv.current_stock || '0')
      })

      const allSkus = new Set<string>()
      const allNodes = new Set<string>()
      inventory.forEach(inv => { allSkus.add(inv.sku); allNodes.add(inv.node_id) })

      let maxDailyDemand = 1
      Object.values(avgDemand).forEach(v => { if (v > maxDailyDemand) maxDailyDemand = v })

      interface Shortfall { node_id: string; sku: string; projected_doh: number; norm_doh: number; shortfall_qty: number; avg_daily: number; current_stock: number }
      const shortfalls: Shortfall[] = []

      allNodes.forEach(nodeId => {
        allSkus.forEach(sku => {
          const key = `${nodeId}__${sku}`
          const stock = stockMap[key] ?? 0
          const daily = avgDemand[key] ?? 0
          if (daily <= 0) return
          const normDoh = normMap[key] ?? 0
          if (normDoh <= 0) return
          let minLt = 1
          leadTimes.forEach(lt => {
            if (lt.dest_node_id === nodeId) {
              minLt = Math.max(1, parseFloat(lt.lead_time_days || '1'))
            }
          })
          const projectedInv = stock - (daily * minLt)
          const projectedDoh = projectedInv / daily
          if (projectedDoh < normDoh) {
            const shortfallQty = Math.ceil((normDoh - projectedDoh) * daily)
            shortfalls.push({ node_id: nodeId, sku, projected_doh: projectedDoh, norm_doh: normDoh, shortfall_qty: shortfallQty, avg_daily: daily, current_stock: stock })
          }
        })
      })

      // Generate recommendations
      interface Rec {
        rank: number; sku: string; source_node: string; dest_node: string
        source_node_name: string; dest_node_name: string; transfer_qty: number
        dispatch_date: string; arrival_date: string; priority_score: number
        dest_projected_doh_before: number; dest_projected_doh_after: number
        source_doh_after_transfer: number; reasoning: string; status: string
      }
      const recs: Rec[] = []
      const localExceptions: { exception_type: string; sku: string; node: string; description: string; severity: string }[] = []

      shortfalls.forEach(sf => {
        let bestSource: string | null = null
        let bestLt = Infinity
        let bestSurplus = 0

        allNodes.forEach(srcNode => {
          if (srcNode === sf.node_id) return
          const srcKey = `${srcNode}__${sf.sku}`
          const srcStock = stockMap[srcKey] ?? 0
          const srcDaily = avgDemand[srcKey] ?? 0
          const srcNorm = normMap[srcKey] ?? 0
          const ltKey = `${srcNode}__${sf.node_id}`
          const lt = ltMap[ltKey]
          if (lt === undefined) return
          const srcSurplus = srcStock - (srcDaily * srcNorm)
          if (srcSurplus <= 0) return
          const postTransferDoh = srcDaily > 0 ? (srcStock - Math.min(sf.shortfall_qty, srcSurplus)) / srcDaily : 999
          if (postTransferDoh < srcNorm) return
          if (lt < bestLt || (lt === bestLt && srcSurplus > bestSurplus)) {
            bestSource = srcNode
            bestLt = lt
            bestSurplus = srcSurplus
          }
        })

        if (!bestSource) {
          localExceptions.push({ exception_type: 'no_feasible_source', sku: sf.sku, node: sf.node_id, description: `No feasible source for ${sf.sku} at node ${sf.node_id}. Projected DOH: ${sf.projected_doh.toFixed(1)}`, severity: sf.projected_doh < 1 ? 'critical' : 'high' })
          if (sf.projected_doh < 1) {
            localExceptions.push({ exception_type: 'high_risk_sku', sku: sf.sku, node: sf.node_id, description: `Projected DOH < 1.0 (${sf.projected_doh.toFixed(2)}) for ${sf.sku} at ${sf.node_id}`, severity: 'critical' })
          }
          return
        }

        const transferQty = Math.max(10, Math.min(sf.shortfall_qty, bestSurplus))
        const srcDaily = avgDemand[`${bestSource}__${sf.sku}`] ?? 1
        const srcStock = stockMap[`${bestSource}__${sf.sku}`] ?? 0
        const srcDohAfter = srcDaily > 0 ? (srcStock - transferQty) / srcDaily : 999
        const destDohBefore = sf.projected_doh
        const destDohAfter = sf.avg_daily > 0 ? (sf.current_stock + transferQty) / sf.avg_daily : 999

        const shortfallSeverity = Math.max(0, (sf.norm_doh - sf.projected_doh) / sf.norm_doh) * 100
        const demandVelocity = (sf.avg_daily / maxDailyDemand) * 100
        const ltPenalty = (bestLt / maxLt) * 100
        const priorityScore = Math.round((shortfallSeverity * 0.5) + (demandVelocity * 0.3) - (ltPenalty * 0.2))

        const today = new Date()
        const dispatch = new Date(today)
        dispatch.setDate(dispatch.getDate() + 1)
        const arrival = new Date(dispatch)
        arrival.setDate(arrival.getDate() + bestLt)

        recs.push({
          rank: 0, sku: sf.sku, source_node: bestSource, dest_node: sf.node_id,
          source_node_name: clusterMap[bestSource]?.node_name || bestSource,
          dest_node_name: clusterMap[sf.node_id]?.node_name || sf.node_id,
          transfer_qty: transferQty, dispatch_date: dispatch.toISOString().split('T')[0],
          arrival_date: arrival.toISOString().split('T')[0], priority_score: priorityScore,
          dest_projected_doh_before: Math.round(destDohBefore * 10) / 10,
          dest_projected_doh_after: Math.round(destDohAfter * 10) / 10,
          source_doh_after_transfer: Math.round(srcDohAfter * 10) / 10,
          reasoning: '', status: 'pending',
        })

        if (sf.projected_doh < 1) {
          localExceptions.push({ exception_type: 'high_risk_sku', sku: sf.sku, node: sf.node_id, description: `Projected DOH < 1.0 (${sf.projected_doh.toFixed(2)}) for ${sf.sku} at ${sf.node_id}`, severity: 'critical' })
        }
      })

      // Check circular risk
      const transferPairs = new Set<string>()
      recs.forEach(r => {
        const fwd = `${r.source_node}__${r.dest_node}__${r.sku}`
        const rev = `${r.dest_node}__${r.source_node}__${r.sku}`
        if (transferPairs.has(rev)) {
          localExceptions.push({ exception_type: 'circular_risk', sku: r.sku, node: `${r.source_node}->${r.dest_node}`, description: `Circular transfer detected for ${r.sku} between ${r.source_node} and ${r.dest_node}`, severity: 'medium' })
        }
        transferPairs.add(fwd)
      })

      // Sort and rank top 50
      recs.sort((a, b) => b.priority_score - a.priority_score)
      const top50 = recs.slice(0, 50)
      top50.forEach((r, i) => { r.rank = i + 1 })

      // *** SAVE TO DB FIRST (before agent reasoning) ***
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

      // Save exceptions to DB
      if (localExceptions.length > 0) {
        await fetch('/api/exceptions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(localExceptions.map(ex => ({ ...ex, run_id: runId, suggested_action: '' }))),
        })
      }

      // Set state immediately so user can see results while reasoning generates
      setCurrentRunId(runId)
      setRecommendations(savedRecs)
      setExceptions(localExceptions.map((ex, i) => ({ ...ex, _id: `temp_${i}`, run_id: runId })))
      await loadRuns()

      // *** Step 4: Call Agent for reasoning in BATCHES ***
      setGenStep(4)
      setGenProgress('Generating business reasoning (batch 1)...')
      const { callAIAgent } = await import('@/lib/aiAgent')
      const AGENT_1 = '69ec68b90e3264a9041bab11'
      setActiveAgentId(AGENT_1)

      const BATCH_SIZE = 10
      const batches: any[][] = []
      for (let i = 0; i < top50.length; i += BATCH_SIZE) {
        batches.push(top50.slice(i, i + BATCH_SIZE))
      }

      let updatedRecs = [...savedRecs]
      let reasoningErrors = 0

      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        const batch = batches[bIdx]
        setGenProgress(`Generating business reasoning (batch ${bIdx + 1}/${batches.length})...`)

        try {
          const agentPayload = JSON.stringify(batch.map(r => ({
            rank: r.rank, sku: r.sku, source_node: r.source_node, dest_node: r.dest_node,
            source_node_name: r.source_node_name, dest_node_name: r.dest_node_name,
            transfer_qty: r.transfer_qty, priority_score: r.priority_score,
            dest_projected_doh_before: r.dest_projected_doh_before,
            dest_projected_doh_after: r.dest_projected_doh_after,
            source_doh_after_transfer: r.source_doh_after_transfer,
          })))

          const agentResult = await callAIAgent(
            `Generate business reasoning for each of these ${batch.length} inventory transfer recommendations. For each, provide a concise 2-3 sentence reasoning explaining why this transfer is needed and its expected impact:\n${agentPayload}`,
            AGENT_1
          )

          if (agentResult?.success) {
            const agentRecs = agentResult?.response?.result?.recommendations
            if (Array.isArray(agentRecs)) {
              // Update reasoning in DB for each recommendation
              for (const ar of agentRecs) {
                const matchIdx = updatedRecs.findIndex(r => r.rank === ar?.rank || r.sku === ar?.sku)
                if (matchIdx !== -1 && ar?.reasoning) {
                  updatedRecs[matchIdx] = { ...updatedRecs[matchIdx], reasoning: ar.reasoning }
                  // Update in DB
                  const recId = updatedRecs[matchIdx]._id
                  if (recId) {
                    fetch('/api/recommendations', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      credentials: 'include',
                      body: JSON.stringify({ id: recId, reasoning: ar.reasoning }),
                    }).catch(() => {}) // fire and forget for speed
                  }
                }
              }
              // Update state after each batch so user sees progress
              setRecommendations([...updatedRecs])
            }
          } else {
            reasoningErrors++
          }
        } catch {
          reasoningErrors++
        }
      }

      setActiveAgentId(null)

      if (reasoningErrors > 0 && reasoningErrors === batches.length) {
        setGenError(`Reasoning generation failed for all batches. Recommendations were saved without reasoning.`)
      } else if (reasoningErrors > 0) {
        setGenError(`Reasoning generation failed for ${reasoningErrors}/${batches.length} batches. Some recommendations may lack reasoning.`)
      }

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
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><LuClock className="w-3.5 h-3.5" />Last Run</div>
            <p className="text-lg font-semibold">{runSummary.lastRunDate || 'Never'}</p>
          </CardContent>
        </Card>
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><LuInbox className="w-3.5 h-3.5" />Recommendations</div>
            <p className="text-lg font-semibold">{runSummary.recsGenerated}</p>
          </CardContent>
        </Card>
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><LuCircleAlert className="w-3.5 h-3.5" />Exceptions</div>
            <p className="text-lg font-semibold">{runSummary.exceptionsFlagged}</p>
          </CardContent>
        </Card>
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><LuChartBar className="w-3.5 h-3.5" />Runs This Week</div>
            <p className="text-lg font-semibold">{runSummary.runsThisWeek}</p>
          </CardContent>
        </Card>
      </div>

      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold">Upload CSV Files</CardTitle>
          <a href="#" onClick={(e) => { e.preventDefault(); const files = ['cluster_definition','inventory_snapshot','holding_norms','demand_forecast','lead_times']; files.forEach(f => { const a = document.createElement('a'); a.href = `/samples/${f}.csv`; a.download = `${f}.csv`; a.click() }) }} className="flex items-center gap-1.5 text-xs text-primary hover:underline cursor-pointer">
            <LuDownload className="w-3.5 h-3.5" />Download Samples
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
          {generating ? <><LuLoader className="w-4 h-4 animate-spin mr-2" />Generating...</> : 'Generate Recommendations'}
        </Button>
        {activeAgentId && <Badge variant="outline" className="text-xs animate-pulse">Agent processing...</Badge>}
      </div>

      {genStep > 0 && (
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-4 space-y-3">
            {steps.map((label, i) => (
              <div key={i} className="flex items-center gap-3 text-sm">
                {genStep > i + 1 ? <LuCircleCheck className="w-4 h-4 text-green-600 flex-shrink-0" /> : genStep === i + 1 ? <LuLoader className="w-4 h-4 animate-spin text-primary flex-shrink-0" /> : <div className="w-4 h-4 rounded-full border border-muted-foreground/30 flex-shrink-0" />}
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
          <LuFileText className="w-4 h-4 text-green-600" />
          <span className="text-xs font-medium truncate max-w-[120px]">{config.file.name}</span>
          <button onClick={(e) => { e.stopPropagation(); onRemove() }} className="text-muted-foreground hover:text-foreground"><LuX className="w-3 h-3" /></button>
        </div>
      ) : (
        <div className="space-y-1">
          <LuUpload className="w-5 h-5 mx-auto text-muted-foreground" />
          <p className="text-xs font-medium">{config.label}</p>
          <p className="text-[10px] text-muted-foreground">Drop CSV or click to browse</p>
        </div>
      )}
      {config.valid === false && config.error && <p className="text-[10px] text-destructive mt-1">{config.error}</p>}
      {config.valid === true && <div className="flex items-center justify-center gap-1 mt-1"><LuCircleCheck className="w-3 h-3 text-green-600" /><span className="text-[10px] text-green-600">Valid</span></div>}
    </div>
  )
}
