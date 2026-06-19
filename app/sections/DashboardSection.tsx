'use client'

import React, { useCallback, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Loader2, Upload, FileText, CheckCircle2, AlertTriangle, X, BarChart3, Clock, Inbox, AlertCircle, Download, SlidersHorizontal, BookOpen, Sparkles } from 'lucide-react'
import { parseCsv, rebalance } from '@/lib/rebalancer'
import { buildEffectiveInputs, buildReconciliationReport, computeStockBreakdown, detectDataQualityFlags, enrichV2Result, normalizeAdvancedInputs, summarizeV2, type ReconciliationReport } from '@/lib/planningV2'
import { stampDemandAnomalies } from '@/lib/anomalySummary'
import { triageDataQualityFlag, type DataQualityTriage, type DataQualityFlagContext } from '@/lib/agenticHelpers'
import { computeFulfillment, computeSalesFulfillment } from '@/lib/fulfillment'
import { computeForecastAccuracy } from '@/lib/forecastAccuracy'
import { V2_CSV_TEMPLATES, V2_INPUT_GUIDE, templateToCsv } from '@/lib/v2InputGuide'
import type { AdvancedRawInputs, ClusterRow, ForecastRow, InventoryRow, LeadTimeRow, NormRow, ParsedInputs, ValidationIssue } from '@/lib/types'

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

const ADVANCED_CSV_CONFIGS: Omit<CsvFile, 'file' | 'valid' | 'error'>[] = [
  { name: 'purchase_orders', label: 'Purchase Orders', requiredColumns: ['po_id', 'node_id', 'sku', 'qty', 'status'] },
  { name: 'in_transit_transfers', label: 'In-Transit Transfers', requiredColumns: ['transfer_id', 'dest_node_id', 'sku', 'qty', 'expected_arrival_date'] },
  { name: 'adjustment_assumptions', label: 'Returns & Cancellations', requiredColumns: [] },
  { name: 'sku_economics', label: 'SKU Economics', requiredColumns: ['sku'] },
  { name: 'warehouse_capacity', label: 'Warehouse Capacity', requiredColumns: ['node_id', 'date'] },
  { name: 'category_mix_constraints', label: 'Category Mix Constraints', requiredColumns: ['node_id', 'period_type', 'period_start', 'category', 'direction'] },
  { name: 'lane_overrides', label: 'Lane Overrides', requiredColumns: ['source_node_id', 'dest_node_id'] },
  { name: 'sku_master', label: 'SKU Master', requiredColumns: ['sku'] },
  { name: 'safety_stock', label: 'Safety Stock', requiredColumns: ['node_id', 'sku', 'safety_stock_days'] },
  { name: 'actuals', label: 'Actuals (realized demand)', requiredColumns: ['node_id', 'sku', 'date', 'actual_qty'] },
]

function downloadText(filename: string, text: string, type = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 100)
}

export default function DashboardSection({
  runSummary, onGenerateComplete, activeAgentId, setActiveAgentId,
  genStep, setGenStep, generating, setGenerating, genError, setGenError,
  genProgress, setGenProgress, setRecommendations, setExceptions, setCurrentRunId, loadRuns,
  model
}: DashboardProps) {
  const [csvFiles, setCsvFiles] = useState<CsvFile[]>(
    CSV_CONFIGS.map(c => ({ ...c, file: null, valid: null, error: '' }))
  )
  const [advancedFiles, setAdvancedFiles] = useState<CsvFile[]>(
    ADVANCED_CSV_CONFIGS.map(c => ({ ...c, file: null, valid: null, error: '' }))
  )
  const [advancedIssues, setAdvancedIssues] = useState<ValidationIssue[]>([])
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null)
  const [dataQualityFlags, setDataQualityFlags] = useState<any[]>([])
  const [flagContexts, setFlagContexts] = useState<Record<string, DataQualityFlagContext>>({})
  const [flagTriages, setFlagTriages] = useState<Record<string, DataQualityTriage>>({})
  const [triageLoading, setTriageLoading] = useState<Set<string>>(new Set())

  const allValid = csvFiles.every(f => f.valid === true)
  const allAdvancedValid = advancedFiles.every(f => f.valid !== false)
  const advancedUploaded = advancedFiles.filter(f => f.valid === true && f.file).length

  const validateCsvFile = useCallback((config: Omit<CsvFile, 'file' | 'valid' | 'error'>, file: File, onValidated: (state: Pick<CsvFile, 'file' | 'valid' | 'error'>) => void) => {
    if (!file.name.endsWith('.csv')) {
      onValidated({ file: null, valid: false, error: 'Only .csv files accepted' })
      return
    }
    const reader = new FileReader()
    reader.onload = (e) => {
      const text = e.target?.result as string
      const { headers } = parseCsv(text)
      const missing = config.requiredColumns.filter(c => !headers.includes(c))
      if (missing.length > 0) {
        onValidated({ file, valid: false, error: `Missing columns: ${missing.join(', ')}` })
      } else {
        onValidated({ file, valid: true, error: '' })
      }
    }
    reader.readAsText(file)
  }, [])

  const handleFileDrop = useCallback((idx: number, file: File) => {
    validateCsvFile(CSV_CONFIGS[idx], file, state => {
      setCsvFiles(prev => prev.map((f, i) => i === idx ? { ...f, ...state } : f))
    })
  }, [validateCsvFile])

  const handleAdvancedFileDrop = useCallback((idx: number, file: File) => {
    validateCsvFile(ADVANCED_CSV_CONFIGS[idx], file, state => {
      setAdvancedFiles(prev => prev.map((f, i) => i === idx ? { ...f, ...state } : f))
    })
  }, [validateCsvFile])

  const downloadV2Templates = () => {
    V2_CSV_TEMPLATES.forEach(template => downloadText(template.filename, templateToCsv(template), 'text/csv;charset=utf-8'))
  }

  const handleTriageFlag = async (flag: any) => {
    const key = `${flag.flag_type}-${flag.node_id}-${flag.sku}`
    if (flagTriages[key] || triageLoading.has(key)) return
    setTriageLoading(prev => new Set(prev).add(key))
    const context = flagContexts[key] || { current_stock: 0, total_forecast_qty: 0 }
    const triage = await triageDataQualityFlag(flag, context, { model })
    if (triage) setFlagTriages(prev => ({ ...prev, [key]: triage }))
    setTriageLoading(prev => { const next = new Set(prev); next.delete(key); return next })
  }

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
      const advancedRaw: AdvancedRawInputs = {}
      for (const csvFile of advancedFiles) {
        if (!csvFile.file || csvFile.valid !== true) continue
        const text = await csvFile.file.text()
        const { rows } = parseCsv(text)
        ;(advancedRaw as any)[csvFile.name] = rows
      }

      setGenStep(2)
      setGenProgress('Normalizing V2 inputs and computing recommendations...')

      const inputs: ParsedInputs = {
        clusters: parsed['cluster_definition'] as ClusterRow[],
        inventory: parsed['inventory_snapshot'] as InventoryRow[],
        norms: parsed['holding_norms'] as NormRow[],
        forecast: parsed['demand_forecast'] as ForecastRow[],
        leadTimes: parsed['lead_times'] as LeadTimeRow[],
      }
      // Run date threaded as asOf so OPEN POs past their expiry_date auto-expire (Step 0c).
      const planning = normalizeAdvancedInputs(advancedRaw, undefined, undefined, new Date().toISOString())
      // Censored-demand / missing-SOH detection runs on the ORIGINAL snapshot, before
      // pipeline supply is folded in (PRD §7.3). Flags feed insights + confidence capping.
      planning.data_quality_flags = detectDataQualityFlags(inputs)
      setDataQualityFlags(planning.data_quality_flags)
      // Build per-flag context for the data-steward agent.
      const stockMap = new Map<string, number>()
      inputs.inventory.forEach(inv => stockMap.set(`${inv.node_id}__${inv.sku}`, Number(inv.current_stock || 0)))
      const forecastMap = new Map<string, number>()
      inputs.forecast.forEach(f => forecastMap.set(`${f.node_id}__${f.sku}`, (forecastMap.get(`${f.node_id}__${f.sku}`) || 0) + Number(f.forecast_qty || 0)))
      const demandDaysMap = new Map<string, Set<string>>()
      inputs.forecast.forEach(f => { const k = `${f.node_id}__${f.sku}`; if (!demandDaysMap.has(k)) demandDaysMap.set(k, new Set()); demandDaysMap.get(k)!.add(f.date) })
      const normsMap = new Map<string, number>()
      inputs.norms.forEach(n => normsMap.set(`${n.node_id}__${n.sku}`, Number(n.min_doh || 0)))
      const contexts: Record<string, DataQualityFlagContext> = {}
      planning.data_quality_flags.forEach((flag: any) => {
        const k = `${flag.node_id}__${flag.sku}`
        const totalForecast = forecastMap.get(k) || 0
        const days = demandDaysMap.get(k)?.size || 1
        const avgDaily = totalForecast / days
        const stock = stockMap.get(k) || 0
        const normDoh = normsMap.get(k) || 0
        contexts[`${flag.flag_type}-${flag.node_id}-${flag.sku}`] = {
          current_stock: stock,
          total_forecast_qty: totalForecast,
          avg_daily_demand: avgDaily,
          projected_doh: avgDaily > 0 ? stock / avgDaily : 0,
          norm_doh: normDoh,
        }
      })
      setFlagContexts(contexts)
      setAdvancedIssues(planning.validation_issues)
      setReconciliation(buildReconciliationReport(inputs, planning))
      // Effective-stock decomposition computed ONCE and threaded into every consumer so the engine
      // numbers and the X-Ray drill-down can never drift (X-Ray Chunk 1).
      const stockBreakdown = computeStockBreakdown(inputs, planning)
      const effectiveInputs = buildEffectiveInputs(inputs, planning, stockBreakdown)
      // Which OPTIONAL effective-stock source files were uploaded — so a 0 inbound component reads
      // honestly as 'defaulted' (absent) rather than a fabricated 'real' (X-Ray Chunk 3).
      const sourcesPresent = {
        in_transit: planning.in_transit_transfers.length > 0,
        scheduled_po_inbound: planning.purchase_orders.length > 0,
        returns: planning.adjustment_assumptions.length > 0,
      }
      const { recommendations: top50, exceptions: localExceptions } = rebalance(effectiveInputs, { stockBreakdown, sourcesPresent })
      // Fulfillment simulation + NodeState snapshot on post-pipeline effective stock (PRD §4.5).
      const { fulfillment, nodeStates } = computeFulfillment(effectiveInputs, planning, top50, stockBreakdown, sourcesPresent)
      // X-Ray Step 3: stamp demand anomaly flags (censored-demand + forecast outlier) onto recs +
      // nodeStates once — from the run's data-quality flags + outlier context — so the trust marker
      // survives reload and reads on the main rows, not only inside the panel.
      stampDemandAnomalies(top50, nodeStates, inputs, planning)
      // Post-hoc outcomes from realized demand (PRD §7.2/§8.1) — only when actuals.csv was uploaded.
      const hasActuals = planning.actuals.length > 0
      // Sales fulfillment uses the ORIGINAL on-hand snapshot (pre-pipeline) vs realized demand.
      const salesFulfillment = hasActuals ? computeSalesFulfillment(inputs, planning.actuals) : null
      const accuracy = hasActuals ? computeForecastAccuracy(inputs, planning) : null

      setGenStep(3)
      setGenProgress('Saving to database...')

      const fileSummary = [
        ...csvFiles.map(f => `${f.label}: ${f.file?.name || 'N/A'}`),
        ...advancedFiles.filter(f => f.file).map(f => `${f.label}: ${f.file?.name || 'N/A'}`),
      ].join('; ')
      // Capture the prior latest run for day-over-day deltas on the Briefing (PRD §4.6, §8.6).
      let prevRunId = ''
      try {
        const prevRes = await fetch('/api/runs', { credentials: 'include' })
        const prevData = await prevRes.json()
        if (prevData?.success && Array.isArray(prevData.data) && prevData.data.length > 0) {
          prevRunId = [...prevData.data].sort((a: any, b: any) => new Date(b.run_timestamp).getTime() - new Date(a.run_timestamp).getTime())[0]?._id || ''
        }
      } catch {}
      const runRes = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          run_timestamp: new Date().toISOString(),
          input_file_summary: fileSummary,
          total_recommendations: top50.length,
          total_exceptions: localExceptions.length,
          status: 'completed',
          run_version: 'v2',
          input_manifest: {
            required_files: csvFiles.map(f => ({ name: f.name, filename: f.file?.name || '' })),
            advanced_files: advancedFiles.filter(f => f.file).map(f => ({ name: f.name, filename: f.file?.name || '' })),
            validation_issues: planning.validation_issues,
          },
          feature_flags: {
            advanced_inputs: advancedUploaded > 0,
            candidate_alternatives: true,
            cost_to_serve: true,
          },
          objective_config: { primary: 'net_benefit', secondary: 'capacity_utilization' },
        }),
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

      const v2 = enrichV2Result({
        runId,
        inputs: effectiveInputs,
        planning,
        recommendations: top50,
        exceptions: localExceptions,
        hierarchyDerived: fulfillment.hierarchy_derived,
      })
      const summary = summarizeV2(v2.recommendations, v2.insights, v2.candidates)
      // Command-center run aggregates so the Briefing loads from the last run offline (PRD §4.6).
      const totalExcessValue = nodeStates.reduce((s, n) => s + (n.excess_value || 0), 0)
      const totalRiskValue = nodeStates.reduce((s, n) => s + (n.risk_value || 0), 0)
      await fetch('/api/runs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          id: runId,
          total_exceptions: v2.insights.length,
          ...summary,
          cluster_fulfillment_pct: fulfillment.cluster_fulfillment_pct,
          zonal_fulfillment_pct: fulfillment.zonal_fulfillment_pct,
          availability_pct: fulfillment.availability_pct,
          total_excess_value: Math.round(totalExcessValue * 100) / 100,
          total_risk_value: Math.round(totalRiskValue * 100) / 100,
          total_nodestates: nodeStates.length,
          hierarchy_derived: fulfillment.hierarchy_derived,
          // Inventory-position coverage (PRD §7.9) — sparkline trend source.
          zonal_norm_coverage_pct: fulfillment.zonal_norm_coverage_pct,
          cluster_norm_coverage_pct: fulfillment.cluster_norm_coverage_pct,
          zonal_ss_coverage_pct: fulfillment.zonal_ss_coverage_pct,
          cluster_ss_coverage_pct: fulfillment.cluster_ss_coverage_pct,
          // Post-hoc outcomes (from actuals.csv) — 0/false when actuals absent.
          has_actuals: hasActuals,
          sales_cluster_fulfillment_pct: salesFulfillment?.cluster_fulfillment_pct ?? 0,
          sales_zonal_fulfillment_pct: salesFulfillment?.zonal_fulfillment_pct ?? 0,
          wmape_pct: accuracy?.wmape_pct ?? 0,
          bias_pct: accuracy?.bias_pct ?? 0,
          zone_rollups: {
            per_zone: fulfillment.per_zone,
            per_cluster: fulfillment.per_cluster,
            zone_tier_availability: fulfillment.zone_tier_availability,
            per_zone_coverage: fulfillment.per_zone_coverage,
            per_cluster_coverage: fulfillment.per_cluster_coverage,
            sales_per_zone: salesFulfillment?.per_zone ?? [],
            sales_per_cluster: salesFulfillment?.per_cluster ?? [],
            accuracy: accuracy ?? null,
          },
          prev_run_id: prevRunId || '',
        }),
      })

      // Save recommendations to DB (without reasoning yet)
      const recsWithRunId = v2.recommendations.map(r => ({ ...r, run_id: runId }))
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

      if (v2.insights.length > 0) {
        await fetch('/api/exceptions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(v2.insights.map(ex => ({ ...ex, run_id: runId }))),
        })
        await fetch('/api/insights', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(v2.insights.map(ex => ({ ...ex, run_id: runId, insight_type: ex.insight_type || ex.exception_type }))),
        })
      }
      if (v2.candidates.length > 0) {
        await fetch('/api/recommendation-candidates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(v2.candidates.map(c => ({ ...c, run_id: runId }))),
        })
      }
      // Persist the NodeState snapshot (non-healthy positions) so Briefing + Excess Radar
      // work from the last saved run with no re-upload (PRD §4.3).
      if (nodeStates.length > 0) {
        await fetch('/api/node-states', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(nodeStates.map(n => ({ ...n, run_id: runId }))),
        })
      }

      setCurrentRunId(runId)
      setRecommendations(savedRecs)
      setExceptions(v2.insights.map((ex, i) => ({ ...ex, _id: `temp_${i}`, run_id: runId })))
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
    'Projecting inventory, alternatives & insights...',
    'Saving V2 run outputs...',
    'Preparing review screens...',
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
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertCircle className="w-3.5 h-3.5" />Insights</div>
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
          <div className="flex items-center gap-3">
            <a href="#" onClick={(e) => { e.preventDefault(); const files = ['cluster_definition','inventory_snapshot','holding_norms','demand_forecast','lead_times','sku_master','sku_economics','safety_stock','purchase_orders','in_transit_transfers','actuals']; files.forEach((f, i) => setTimeout(() => { const a = document.createElement('a'); a.href = `/samples/${f}.csv`; a.download = `${f}.csv`; document.body.appendChild(a); a.click(); document.body.removeChild(a) }, i * 250)) }} className="flex items-center gap-1.5 text-xs text-primary hover:underline cursor-pointer">
              <Download className="w-3.5 h-3.5" />Download Samples
            </a>
            <button onClick={() => downloadText('v2_input_upload_guide.md', V2_INPUT_GUIDE)} className="flex items-center gap-1.5 text-xs text-primary hover:underline">
              <BookOpen className="w-3.5 h-3.5" />V2 Input Guide
            </button>
            <button onClick={downloadV2Templates} className="flex items-center gap-1.5 text-xs text-primary hover:underline">
              <Download className="w-3.5 h-3.5" />V2 Templates
            </button>
          </div>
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

      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4" />Advanced Inputs
            <Badge variant="outline" className="text-[10px] rounded-sm">{advancedUploaded} uploaded</Badge>
          </CardTitle>
          <p className="text-[10px] text-muted-foreground">Optional. Blank values use documented fallbacks.</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {advancedFiles.map((cf, idx) => (
              <DropZone
                key={cf.name}
                config={cf}
                onDrop={(f) => handleAdvancedFileDrop(idx, f)}
                onRemove={() => setAdvancedFiles(prev => prev.map((f, i) => i === idx ? { ...f, file: null, valid: null, error: '' } : f))}
              />
            ))}
          </div>
          {advancedIssues.length > 0 && (
            <div className="mt-3 border rounded-sm bg-muted/30 p-3">
              <div className="flex items-center gap-2 text-xs font-semibold mb-2">
                <AlertTriangle className="w-3.5 h-3.5 text-orange-600" />Data Quality Summary
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {(['error', 'warning', 'insight'] as const).map(level => (
                  <div key={level} className="border rounded-sm bg-background p-2">
                    <p className="text-[10px] text-muted-foreground capitalize">{level}</p>
                    <p className="text-base font-semibold">{advancedIssues.filter(i => i.level === level).length}</p>
                  </div>
                ))}
              </div>
              <div className="mt-2 space-y-1 max-h-24 overflow-auto">
                {advancedIssues.slice(0, 6).map((i, idx) => (
                  <p key={idx} className="text-[10px] text-muted-foreground">
                    <span className="font-semibold uppercase">{i.level}</span> · {i.file}{i.row ? ` row ${i.row}` : ''}: {i.message}
                  </p>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {genError && <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-sm border border-destructive/20">{genError}</div>}

      <div className="flex items-center gap-4">
        <Button onClick={handleGenerate} disabled={!allValid || !allAdvancedValid || generating} className="rounded-sm">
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

      {reconciliation && genStep === 5 && (
        <Card className="border shadow-none rounded-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />Master-Data Reconciliation
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              {[
                { label: 'Unmapped SKUs', count: reconciliation.totals.unmapped_sku_count, tone: reconciliation.totals.unmapped_sku_count > 0 ? 'text-amber-600' : 'text-muted-foreground' },
                { label: 'Missing hierarchy', count: reconciliation.totals.missing_hierarchy_count, tone: reconciliation.totals.missing_hierarchy_count > 0 ? 'text-amber-600' : 'text-muted-foreground' },
                { label: 'Missing economics', count: reconciliation.totals.missing_economics_count, tone: reconciliation.totals.missing_economics_count > 0 ? 'text-muted-foreground' : 'text-muted-foreground' },
                { label: 'Orphaned lanes', count: reconciliation.totals.orphaned_lane_count, tone: reconciliation.totals.orphaned_lane_count > 0 ? 'text-amber-600' : 'text-muted-foreground' },
              ].map(({ label, count, tone }) => (
                <div key={label} className="border rounded-sm p-3">
                  <p className="text-[10px] text-muted-foreground">{label}</p>
                  <p className={`text-xl font-semibold ${tone}`}>{count}</p>
                </div>
              ))}
            </div>
            {reconciliation.totals.unmapped_sku_count > 0 && (
              <div className="text-xs mb-2">
                <p className="font-medium text-muted-foreground mb-1">Unmapped SKUs (no sku_master row — excluded from value metrics):</p>
                <p className="text-muted-foreground">{reconciliation.unmapped_skus.slice(0, 10).join(', ')}{reconciliation.unmapped_skus.length > 10 ? ` + ${reconciliation.unmapped_skus.length - 10} more` : ''}</p>
              </div>
            )}
            {reconciliation.missing_hierarchy_nodes.length > 0 && (
              <div className="text-xs mb-2">
                <p className="font-medium text-muted-foreground mb-1">Nodes with missing zone / tier / parent (fulfillment metrics are derived / low-confidence):</p>
                <p className="text-muted-foreground">{reconciliation.missing_hierarchy_nodes.slice(0, 5).map(n => `${n.node_name} (${n.missing.join(', ')})`).join(' · ')}{reconciliation.missing_hierarchy_nodes.length > 5 ? ` + ${reconciliation.missing_hierarchy_nodes.length - 5} more` : ''}</p>
              </div>
            )}
            {reconciliation.orphaned_lanes.length > 0 && (
              <div className="text-xs">
                <p className="font-medium text-muted-foreground mb-1">Orphaned lanes (source or dest not in cluster_definition):</p>
                <p className="text-muted-foreground">{reconciliation.orphaned_lanes.slice(0, 5).map(l => `${l.source_node_id}→${l.dest_node_id}`).join(', ')}{reconciliation.orphaned_lanes.length > 5 ? ` + ${reconciliation.orphaned_lanes.length - 5} more` : ''}</p>
              </div>
            )}
            {dataQualityFlags.length > 0 && (
              <div className="border rounded-sm bg-muted/30 p-3 mt-3">
                <p className="text-xs font-semibold mb-2 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5 text-orange-600" />Data Quality Flags ({dataQualityFlags.length})</p>
                <div className="space-y-2">
                  {dataQualityFlags.map((flag: any, idx: number) => {
                    const key = `${flag.flag_type}-${flag.node_id}-${flag.sku}`
                    const triage = flagTriages[key]
                    const loading = triageLoading.has(key)
                    return (
                      <div key={idx} className="text-xs border-b border-border/50 last:border-0 pb-2 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-[10px] rounded-sm">{flag.flag_type.replace(/_/g, ' ')}</Badge>
                            <span className="font-mono text-[11px]">{flag.sku}</span>
                            <span className="text-muted-foreground">@ {flag.node_id}</span>
                          </div>
                          {!triage && (
                            <button
                              onClick={() => handleTriageFlag(flag)}
                              disabled={loading}
                              className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline disabled:opacity-50"
                            >
                              {loading ? <><Loader2 className="w-3 h-3 animate-spin" />Triage...</> : <><Sparkles className="w-3 h-3" />Triage</>}
                            </button>
                          )}
                        </div>
                        <p className="text-muted-foreground mt-0.5">{flag.detail}</p>
                        {triage && (
                          <div className="mt-1.5 p-2 bg-background rounded-sm border">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className={`text-[10px] rounded-sm ${triage.confidence === 'high' ? 'border-green-300 text-green-700' : triage.confidence === 'medium' ? 'border-amber-300 text-amber-700' : 'border-slate-300 text-slate-700'}`}>{triage.confidence}</Badge>
                              <span className="font-medium capitalize">{triage.recommendation.replace(/_/g, ' ')}</span>
                              <span className="text-[10px] text-muted-foreground">({triage.likely_cause.replace(/_/g, ' ')})</span>
                            </div>
                            <p className="text-[10px] text-muted-foreground mt-0.5">{triage.rationale}</p>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
            {reconciliation.totals.unmapped_sku_count === 0 && reconciliation.totals.missing_hierarchy_count === 0 && reconciliation.totals.orphaned_lane_count === 0 && dataQualityFlags.length === 0 && (
              <p className="text-xs text-emerald-600">All master-data checks passed — no gaps detected.</p>
            )}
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
