'use client'

import React, { useState, useEffect, useCallback, useMemo } from 'react'
// Auth removed for v1 - app is open access
import { callAIAgent } from '@/lib/aiAgent'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LayoutDashboard, List, History, ChevronLeft, ChevronRight, BarChart3, Table, ArrowLeftRight, FlaskConical, Settings2, Activity, Sunrise, AlertTriangle, PackageX, Network, Target, Layers } from 'lucide-react'
import DashboardSection from './sections/DashboardSection'
import RecommendationsSection from './sections/RecommendationsSection'
import HistorySection from './sections/HistorySection'
import VisualizationsSection from './sections/VisualizationsSection'
import PivotBuilderSection from './sections/PivotBuilderSection'
import CompareSection from './sections/CompareSection'
import ScenariosSection from './sections/ScenariosSection'
import OptimizedPlanSection from './sections/OptimizedPlanSection'
import ControlTowerSection from './sections/ControlTowerSection'
import BriefingSection from './sections/BriefingSection'
import ActionCenterSection from './sections/ActionCenterSection'
import ExcessRadarSection from './sections/ExcessRadarSection'
import NetworkMapSection from './sections/NetworkMapSection'
import ForecastAccuracySection from './sections/ForecastAccuracySection'
import CoverageSection from './sections/CoverageSection'
import { GlobalFilterBar, type GlobalFilters, EMPTY_FILTERS, deriveFilterOptions, fmtPct, healthClass, coverageClass, wmapeClass, FULFILLMENT_TARGET_PCT } from './sections/commandCenter'

const AGENT_1_ID = 'recommendation-reasoning'
const AGENT_2_ID = 'exception-analysis'

const THEME_VARS: React.CSSProperties & Record<string, string> = {
  '--background': '220 15% 97%',
  '--foreground': '220 20% 15%',
  '--card': '0 0% 100%',
  '--card-foreground': '220 20% 15%',
  '--primary': '220 75% 50%',
  '--primary-foreground': '0 0% 100%',
  '--muted': '220 10% 90%',
  '--muted-foreground': '220 10% 45%',
  '--accent': '160 65% 40%',
  '--accent-foreground': '0 0% 100%',
  '--destructive': '0 70% 50%',
  '--destructive-foreground': '0 0% 100%',
  '--border': '220 15% 88%',
  '--input': '220 15% 88%',
  '--ring': '220 75% 50%',
  '--radius': '0.125rem',
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: '' }
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
          <div className="text-center p-8 max-w-md">
            <h2 className="text-xl font-semibold mb-2">Something went wrong</h2>
            <p className="text-muted-foreground mb-4 text-sm">{this.state.error}</p>
            <button onClick={() => this.setState({ hasError: false, error: '' })} className="px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm">Try again</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// Auth removed for v1 - no login screen needed

const NAV_GROUPS = [
  { group: 'Command Center', items: [
    { id: 'briefing', label: 'Briefing', icon: Sunrise },
    { id: 'actions', label: 'Action Center', icon: AlertTriangle },
    { id: 'excess', label: 'Excess Radar', icon: PackageX },
    { id: 'coverage', label: 'Coverage', icon: Layers },
    { id: 'network', label: 'Network Map', icon: Network },
    { id: 'accuracy', label: 'Forecast Accuracy', icon: Target },
    { id: 'control', label: 'Control Tower', icon: Activity },
  ] },
  { group: 'Planning', items: [
    { id: 'dashboard', label: 'Data & Run', icon: LayoutDashboard },
    { id: 'recommendations', label: 'Recommendations', icon: List },
    { id: 'scenarios', label: 'Scenarios', icon: FlaskConical },
    { id: 'optimized', label: 'Optimized Plan', icon: Settings2 },
  ] },
  { group: 'Analytics', items: [
    { id: 'visualizations', label: 'Visualizations', icon: BarChart3 },
    { id: 'pivot', label: 'Pivot Builder', icon: Table },
    { id: 'history', label: 'History', icon: History },
    { id: 'compare', label: 'Compare', icon: ArrowLeftRight },
  ] },
]
// Screens that get the persistent metric strip + global filter bar.
// Briefing is network-level only (no filter bar). Coverage has its own local filter bar.
const COMMAND_CENTER_SCREENS = new Set(['actions', 'excess', 'network', 'accuracy'])

const AGENTS = [
  { id: AGENT_1_ID, name: 'Recommendation Reasoning', purpose: 'Generates business reasoning for transfers' },
  { id: AGENT_2_ID, name: 'Insight Analysis', purpose: 'Classifies edge cases and planning insights' },
]

export default function Page() {
  const [screen, setScreen] = useState('briefing')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null)
  const [useSample, setUseSample] = useState(false)

  const [runs, setRuns] = useState<any[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [currentRunId, setCurrentRunId] = useState<string | null>(null)
  const [recommendations, setRecommendations] = useState<any[]>([])
  const [exceptions, setExceptions] = useState<any[]>([])
  // Command-center state (PRD §5/§6): the loaded run object, its predecessor (for deltas),
  // the NodeState snapshot, and the global filter selection.
  const [currentRun, setCurrentRun] = useState<any | null>(null)
  const [prevRun, setPrevRun] = useState<any | null>(null)
  const [nodeStates, setNodeStates] = useState<any[]>([])
  const [filters, setFilters] = useState<GlobalFilters>(EMPTY_FILTERS)
  const [flaggingExceptions, setFlaggingExceptions] = useState(false)
  const [viewingRunId, setViewingRunId] = useState<string | null>(null)
  const [compareInitialRunId, setCompareInitialRunId] = useState<string | null>(null)
  const [genStep, setGenStep] = useState(0)
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState('')
  const [genProgress, setGenProgress] = useState('')
  const [model, setModel] = useState('anthropic/claude-3.5-haiku')

  const loadRuns = useCallback(async (): Promise<any[]> => {
    setRunsLoading(true)
    let sorted: any[] = []
    try {
      const res = await fetch('/api/runs', { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) {
        sorted = [...data.data].sort((a: any, b: any) => new Date(b.run_timestamp).getTime() - new Date(a.run_timestamp).getTime())
        setRuns(sorted)
      }
    } catch {}
    setRunsLoading(false)
    return sorted
  }, [])

  const loadRecommendations = useCallback(async (runId: string) => {
    try {
      const res = await fetch(`/api/recommendations?run_id=${runId}`, { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) {
        setRecommendations(data.data.sort((a: any, b: any) => (a.rank ?? 0) - (b.rank ?? 0)))
      }
    } catch {}
  }, [])

  const loadExceptions = useCallback(async (runId: string) => {
    try {
      const insightsRes = await fetch(`/api/insights?run_id=${runId}`, { credentials: 'include' })
      const insightsData = await insightsRes.json()
      if (insightsData?.success && Array.isArray(insightsData.data) && insightsData.data.length > 0) {
        setExceptions(insightsData.data)
        return
      }
      const res = await fetch(`/api/exceptions?run_id=${runId}`, { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) setExceptions(data.data)
    } catch {}
  }, [])

  const loadNodeStates = useCallback(async (runId: string) => {
    try {
      const res = await fetch(`/api/node-states?run_id=${runId}`, { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) setNodeStates(data.data)
      else setNodeStates([])
    } catch { setNodeStates([]) }
  }, [])

  // Load the full command-center dataset for a run: run object + predecessor + recs/insights/node-states.
  const loadCommandCenter = useCallback(async (runList: any[]) => {
    if (!Array.isArray(runList) || runList.length === 0) {
      setCurrentRun(null); setPrevRun(null); setNodeStates([]); return
    }
    const sorted = [...runList].sort((a, b) => new Date(b.run_timestamp).getTime() - new Date(a.run_timestamp).getTime())
    const latest = sorted[0]
    setCurrentRun(latest)
    setCurrentRunId(latest._id)
    setPrevRun(latest.prev_run_id ? (sorted.find(r => r._id === latest.prev_run_id) || sorted[1] || null) : (sorted[1] || null))
    await Promise.all([
      loadRecommendations(latest._id),
      loadExceptions(latest._id),
      loadNodeStates(latest._id),
    ])
  }, [loadRecommendations, loadExceptions, loadNodeStates])

  const fetchRecsForRun = useCallback(async (runId: string): Promise<any[]> => {
    try {
      const res = await fetch(`/api/recommendations?run_id=${runId}`, { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) {
        return data.data.sort((a: any, b: any) => (a.rank ?? 0) - (b.rank ?? 0))
      }
    } catch {}
    return []
  }, [])

  const handleCompareRun = useCallback((runId: string) => {
    setCompareInitialRunId(runId)
    setScreen('compare')
  }, [])

  const handleScenarioCreated = useCallback(async (runId: string) => {
    setCurrentRunId(runId)
    await loadRecommendations(runId)
    await loadExceptions(runId)
    await loadRuns()
    setScreen('recommendations')
  }, [loadRecommendations, loadExceptions, loadRuns])

  // On mount: load runs and hydrate the command center from the most recent run (PRD §6.1).
  useEffect(() => { loadRuns().then(r => loadCommandCenter(r)) }, [loadRuns, loadCommandCenter])

  useEffect(() => {
    if (useSample) {
      setRuns([
        { _id: 'sample1', run_timestamp: '2026-04-25T10:30:00Z', input_file_summary: 'Cluster: cluster.csv; Inventory: inv.csv; Norms: norms.csv; Forecast: fc.csv; Lead Times: lt.csv', total_recommendations: 28, total_exceptions: 4, status: 'completed' },
        { _id: 'sample2', run_timestamp: '2026-04-24T08:15:00Z', input_file_summary: 'Weekly rebalancing run', total_recommendations: 15, total_exceptions: 2, status: 'completed' },
      ])
      setRecommendations([
        { _id: 'sr1', run_id: 'sample1', rank: 1, sku: 'SKU-A1001', source_node: 'N01', dest_node: 'N05', source_node_name: 'Mumbai DC', dest_node_name: 'Pune Store', transfer_qty: 250, dispatch_date: '2026-04-26', arrival_date: '2026-04-28', priority_score: 87, reasoning: 'Pune Store projected to run out in 0.8 days. Mumbai DC has surplus of 1,200 units with 18.5 DOH remaining post-transfer. Shortest lead time route at 2 days.', status: 'pending', dest_projected_doh_before: 0.8, dest_projected_doh_after: 8.2, source_doh_after_transfer: 18.5, source_current_stock: 1200, dest_current_stock: 45, source_forecast_qty: 320, dest_forecast_qty: 520 },
        { _id: 'sr2', run_id: 'sample1', rank: 2, sku: 'SKU-B2050', source_node: 'N02', dest_node: 'N08', source_node_name: 'Delhi DC', dest_node_name: 'Noida Hub', transfer_qty: 180, dispatch_date: '2026-04-26', arrival_date: '2026-04-27', priority_score: 79, reasoning: 'Noida Hub demand velocity is highest in cluster. Delhi DC can fulfill without dropping below norm.', status: 'approved', dest_projected_doh_before: 1.5, dest_projected_doh_after: 6.8, source_doh_after_transfer: 14.2, source_current_stock: 890, dest_current_stock: 120, source_forecast_qty: 210, dest_forecast_qty: 380 },
        { _id: 'sr3', run_id: 'sample1', rank: 3, sku: 'SKU-C3022', source_node: 'N03', dest_node: 'N12', source_node_name: 'Bangalore DC', dest_node_name: 'Mysore Store', transfer_qty: 100, dispatch_date: '2026-04-27', arrival_date: '2026-04-29', priority_score: 65, reasoning: 'Moderate shortfall at Mysore Store. Bangalore DC is the only source in cluster with available surplus.', status: 'pending', dest_projected_doh_before: 2.1, dest_projected_doh_after: 5.4, source_doh_after_transfer: 11.0, source_current_stock: 650, dest_current_stock: 80, source_forecast_qty: 180, dest_forecast_qty: 290 },
      ])
      setExceptions([
        { _id: 'se1', run_id: 'sample1', exception_type: 'no_feasible_source', sku: 'SKU-D4010', node: 'N15', description: 'No surplus sources available for SKU-D4010 at Jaipur Store. All cluster nodes below norm.', severity: 'critical', suggested_action: 'Trigger emergency procurement or inter-cluster transfer.' },
        { _id: 'se2', run_id: 'sample1', exception_type: 'high_risk_sku', sku: 'SKU-A1001', node: 'N05', description: 'Projected DOH < 1.0 (0.8) — stockout imminent at Pune Store.', severity: 'critical', suggested_action: 'Expedite transfer and consider air freight.' },
      ])
      setCurrentRunId('sample1')
    } else {
      loadRuns()
      setRecommendations([])
      setExceptions([])
      setCurrentRunId(null)
    }
  }, [useSample, loadRuns])

  const handleGenerateComplete = useCallback(async (runId: string) => {
    setCurrentRunId(runId)
    await loadRecommendations(runId)
    await loadExceptions(runId)
    await loadNodeStates(runId)
    const r = await loadRuns()
    await loadCommandCenter(r)
    // Land on the Briefing so the planner sees the morning view after a fresh run.
    setScreen('briefing')
  }, [loadRecommendations, loadExceptions, loadNodeStates, loadRuns, loadCommandCenter])

  const handleUpdateStatus = useCallback(async (id: string, status: string) => {
    try {
      await fetch('/api/recommendations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id, status }),
      })
      setRecommendations(prev => prev.map(r => r._id === id ? { ...r, status } : r))
    } catch {}
  }, [])

  const handleBulkUpdateStatus = useCallback(async (ids: string[], status: string) => {
    if (ids.length === 0) return
    try {
      await Promise.all(ids.map(id => fetch('/api/recommendations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id, status }),
      })))
      const idSet = new Set(ids)
      setRecommendations(prev => prev.map(r => r._id && idSet.has(r._id) ? { ...r, status } : r))
    } catch {}
  }, [])

  const handleFlagExceptions = useCallback(async () => {
    if (!currentRunId) return
    setFlaggingExceptions(true)
    setActiveAgentId(AGENT_2_ID)
    try {
      const recsPayload = JSON.stringify(recommendations.slice(0, 20).map(r => ({
        rank: r.rank, sku: r.sku, source_node: r.source_node, dest_node: r.dest_node,
        transfer_qty: r.transfer_qty, dest_projected_doh_before: r.dest_projected_doh_before,
      })))
      const result = await callAIAgent(
        `Analyze these inventory transfer recommendations for planning insights and edge cases:\n${recsPayload}`,
        AGENT_2_ID,
        { model }
      )
      if (result?.success) {
        const agentExceptions = result?.response?.result?.exceptions
        if (Array.isArray(agentExceptions) && agentExceptions.length > 0) {
          await fetch('/api/exceptions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(agentExceptions.map((ex: any) => ({ ...ex, run_id: currentRunId }))),
          })
          await fetch('/api/insights', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(agentExceptions.map((ex: any) => ({ ...ex, run_id: currentRunId, insight_type: ex.insight_type || ex.exception_type }))),
          })
          await loadExceptions(currentRunId)
        }
      }
    } catch {}
    setActiveAgentId(null)
    setFlaggingExceptions(false)
  }, [currentRunId, recommendations, loadExceptions, model])

  const handleGenerateReasoning = useCallback(async (rec: any) => {
    // Build network context: all recommendations for the same SKU
    const sameSkuRecs = recommendations.filter((r: any) => r.sku === rec.sku && r._id !== rec._id)

    const networkSourceStock = recommendations
      .filter((r: any) => r.sku === rec.sku)
      .reduce((sum: number, r: any) => sum + (r.source_current_stock || 0), 0)
    const networkSourceForecast = recommendations
      .filter((r: any) => r.sku === rec.sku)
      .reduce((sum: number, r: any) => sum + (r.source_forecast_qty || 0), 0)
    const networkDestStock = recommendations
      .filter((r: any) => r.sku === rec.sku)
      .reduce((sum: number, r: any) => sum + (r.dest_current_stock || 0), 0)
    const networkDestForecast = recommendations
      .filter((r: any) => r.sku === rec.sku)
      .reduce((sum: number, r: any) => sum + (r.dest_forecast_qty || 0), 0)

    const primaryRec = {
      rank: rec.rank,
      sku: rec.sku,
      source_node: rec.source_node,
      source_node_name: rec.source_node_name,
      dest_node: rec.dest_node,
      dest_node_name: rec.dest_node_name,
      transfer_qty: rec.transfer_qty,
      priority_score: rec.priority_score,
      source_current_stock: rec.source_current_stock,
      source_forecast_qty: rec.source_forecast_qty,
      dest_current_stock: rec.dest_current_stock,
      dest_forecast_qty: rec.dest_forecast_qty,
      dest_projected_doh_before: rec.dest_projected_doh_before,
      dest_projected_doh_after: rec.dest_projected_doh_after,
      source_doh_after_transfer: rec.source_doh_after_transfer,
    }

    const networkContext = {
      same_sku_recommendations: sameSkuRecs.map((r: any) => ({
        rank: r.rank,
        source_node_name: r.source_node_name,
        dest_node_name: r.dest_node_name,
        transfer_qty: r.transfer_qty,
        source_current_stock: r.source_current_stock,
        source_forecast_qty: r.source_forecast_qty,
        dest_current_stock: r.dest_current_stock,
        dest_forecast_qty: r.dest_forecast_qty,
        dest_projected_doh_before: r.dest_projected_doh_before,
      })),
      network_aggregates: {
        total_source_stock: networkSourceStock,
        total_source_forecast: networkSourceForecast,
        total_source_excess: networkSourceStock - networkSourceForecast,
        total_dest_stock: networkDestStock,
        total_dest_forecast: networkDestForecast,
        total_dest_shortfall: Math.max(0, networkDestForecast - networkDestStock),
        shortfall_exceeds_excess: (networkDestForecast - networkDestStock) > (networkSourceStock - networkSourceForecast),
      },
    }

    const promptMessage =
      `Analyze this inventory transfer recommendation and explain WHY it was chosen using the data below.\n\n` +
      `=== PRIMARY RECOMMENDATION ===\n${JSON.stringify(primaryRec, null, 2)}\n\n` +
      `=== NETWORK CONTEXT (same SKU: ${rec.sku}) ===\n${JSON.stringify(networkContext, null, 2)}\n\n` +
      `Instructions:\n` +
      `1. SOURCE: State the source warehouse, its stock, forecast, and excess (stock - forecast). Use actual numbers.\n` +
      `2. DESTINATION: State the dest warehouse, its stock, forecast, projected DOH before transfer, and implied shortfall. Use actual numbers.\n` +
      `3. NETWORK: State total source excess (${networkContext.network_aggregates.total_source_excess}) and total dest shortfall (${networkContext.network_aggregates.total_dest_shortfall}) for SKU ${rec.sku} across the network. State whether shortfall > excess.\n` +
      `4. TRADE-OFF: If multiple transfers exist for this SKU, explain which was prioritized and why. If only one, explain why this source was the only viable option.`

    const result = await callAIAgent(promptMessage, AGENT_1_ID, { model })

    if (result?.success) {
      const agentRecs = result?.response?.result?.recommendations
      if (Array.isArray(agentRecs) && agentRecs.length > 0) {
        const ar = agentRecs[0]
        if (ar?.reasoning) {
          // Update in DB
          await fetch('/api/recommendations', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ id: rec._id, reasoning: ar.reasoning }),
          })
          // Update local state
          setRecommendations(prev => prev.map(r => r._id === rec._id ? { ...r, reasoning: ar.reasoning } : r))
        }
      }
    }
  }, [model, recommendations])

  const handleViewRun = useCallback(async (runId: string) => {
    setCurrentRunId(runId)
    setViewingRunId(runId)
    await loadRecommendations(runId)
    await loadExceptions(runId)
    setScreen('recommendations')
  }, [loadRecommendations, loadExceptions])

  const filterOptions = useMemo(
    () => deriveFilterOptions([...recommendations, ...nodeStates]),
    [recommendations, nodeStates],
  )

  const runSummary = {
    lastRunDate: runs[0]?.run_timestamp ? new Date(runs[0].run_timestamp).toLocaleDateString() : 'Never',
    recsGenerated: runs[0]?.total_recommendations ?? 0,
    exceptionsFlagged: runs[0]?.total_insights ?? runs[0]?.total_exceptions ?? 0,
    runsThisWeek: runs.filter((r: any) => {
      const d = new Date(r.run_timestamp)
      const now = new Date()
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
      return d >= weekAgo
    }).length,
  }

  return (
    <ErrorBoundary>
      <div style={THEME_VARS} className="min-h-screen bg-background text-foreground font-sans">
            <div className="flex h-screen overflow-hidden">
              <div className={`${sidebarOpen ? 'w-48' : 'w-12'} flex-shrink-0 bg-card border-r border-border flex flex-col transition-all duration-200`}>
                <div className="h-12 flex items-center justify-center border-b border-border">
                  <button onClick={() => setSidebarOpen(p => !p)} className="p-1 hover:bg-muted rounded-sm">
                    {sidebarOpen ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                </div>
                <nav className="flex-1 py-2 space-y-1 overflow-y-auto">
                  {NAV_GROUPS.map(grp => (
                    <div key={grp.group} className="space-y-0.5">
                      {sidebarOpen
                        ? <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">{grp.group}</p>
                        : <div className="mx-3 my-1 border-t border-border/60" />}
                      {grp.items.map(item => {
                        const Icon = item.icon
                        const active = screen === item.id
                        return (
                          <button key={item.id} title={item.label} onClick={() => { setScreen(item.id); if (item.id !== 'recommendations') setViewingRunId(null) }} className={`w-full flex items-center gap-2 px-3 py-2 text-xs transition-colors ${active ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'}`}>
                            <Icon className="w-4 h-4 flex-shrink-0" />
                            {sidebarOpen && <span>{item.label}</span>}
                          </button>
                        )
                      })}
                    </div>
                  ))}
                </nav>
                {sidebarOpen && (
                  <div className="p-3 border-t border-border">
                    <p className="text-[10px] text-muted-foreground font-semibold mb-2">AGENTS</p>
                    {AGENTS.map(a => (
                      <div key={a.id} className="flex items-center gap-1.5 mb-1.5">
                        <div className={`w-1.5 h-1.5 rounded-full ${activeAgentId === a.id ? 'bg-green-500 animate-pulse' : 'bg-muted-foreground/30'}`} />
                        <span className="text-[10px] text-muted-foreground truncate">{a.name}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="h-12 border-b border-border bg-card flex items-center justify-between px-4">
                  <div className="flex items-center gap-4">
                    <h1 className="text-sm font-semibold">Inventory Command Center</h1>
                    {/* Persistent metric strip (PRD §5) — position now + outcomes when actuals present. */}
                    {currentRun && (
                      <div className="hidden md:flex items-center gap-4 pl-4 border-l border-border">
                        {[
                          { label: 'Norm Cov', v: currentRun.zonal_norm_coverage_pct ?? 0, cls: coverageClass(currentRun.zonal_norm_coverage_pct ?? 0, 'norm') },
                          { label: 'SS Cov', v: currentRun.zonal_ss_coverage_pct ?? 0, cls: coverageClass(currentRun.zonal_ss_coverage_pct ?? 0, 'ss') },
                          ...(currentRun.has_actuals ? [
                            { label: 'Sales Fulfil', v: currentRun.sales_zonal_fulfillment_pct ?? 0, cls: healthClass(currentRun.sales_zonal_fulfillment_pct ?? 0), suffix: `/ ${FULFILLMENT_TARGET_PCT}%` },
                            { label: 'WMAPE', v: currentRun.wmape_pct ?? 0, cls: wmapeClass(currentRun.wmape_pct ?? 0) },
                          ] : [
                            { label: 'Zonal Fulfil (proj)', v: currentRun.zonal_fulfillment_pct ?? 0, cls: healthClass(currentRun.zonal_fulfillment_pct ?? 0), suffix: `/ ${FULFILLMENT_TARGET_PCT}%` },
                          ]),
                        ].map((m: any) => (
                          <div key={m.label} className="flex items-center gap-1.5">
                            <span className="text-[10px] text-muted-foreground">{m.label}</span>
                            <span className={`text-xs font-semibold ${m.cls}`}>{fmtPct(m.v)}</span>
                            {m.suffix && <span className="text-[10px] text-muted-foreground/70">{m.suffix}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {generating && (
                      <div className="flex items-center gap-2 text-xs text-primary">
                        <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                        <span>{genProgress || 'Processing...'}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <Switch id="sample-toggle" checked={useSample} onCheckedChange={setUseSample} className="scale-75" />
                      <Label htmlFor="sample-toggle" className="text-xs text-muted-foreground cursor-pointer">Sample Data</Label>
                    </div>
                    <Separator orientation="vertical" className="h-5" />
                    <Select value={model} onValueChange={setModel} disabled={generating}>
                      <SelectTrigger className="h-7 text-xs w-44 rounded-sm">
                        <SelectValue placeholder="Select model" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="anthropic/claude-3.5-haiku">Claude 3.5 Haiku (fast)</SelectItem>
                        <SelectItem value="moonshotai/kimi-k2.6">Kimi K2.6 (capable)</SelectItem>
                        <SelectItem value="openai/gpt-4o-mini">GPT-4o Mini (cheap)</SelectItem>
                      </SelectContent>
                    </Select>
                    <Separator orientation="vertical" className="h-5" />
                    <span className="text-xs text-muted-foreground">v2.0</span>
                  </div>
                </div>

                {COMMAND_CENTER_SCREENS.has(screen) && (
                  <GlobalFilterBar filters={filters} setFilters={setFilters} options={filterOptions} />
                )}
                <ScrollArea className="flex-1">
                  {screen === 'briefing' && (
                    <BriefingSection run={currentRun} prevRun={prevRun} runs={runs} recommendations={recommendations} exceptions={exceptions} nodeStates={nodeStates} filters={EMPTY_FILTERS} onNavigate={setScreen} />
                  )}
                  {screen === 'actions' && (
                    <ActionCenterSection run={currentRun} nodeStates={nodeStates} recommendations={recommendations} filters={filters} onNavigate={setScreen} />
                  )}
                  {screen === 'excess' && (
                    <ExcessRadarSection run={currentRun} nodeStates={nodeStates} filters={filters} onNavigate={setScreen} />
                  )}
                  {screen === 'coverage' && (
                    <CoverageSection run={currentRun} nodeStates={nodeStates} onNavigate={setScreen} />
                  )}
                  {screen === 'dashboard' && (
                    <DashboardSection
                      runSummary={runSummary}
                      onGenerateComplete={handleGenerateComplete}
                      activeAgentId={activeAgentId}
                      setActiveAgentId={setActiveAgentId}
                      genStep={genStep}
                      setGenStep={setGenStep}
                      generating={generating}
                      setGenerating={setGenerating}
                      genError={genError}
                      setGenError={setGenError}
                      genProgress={genProgress}
                      setGenProgress={setGenProgress}
                      setRecommendations={setRecommendations}
                      setExceptions={setExceptions}
                      setCurrentRunId={setCurrentRunId}
                      loadRuns={async () => { await loadRuns() }}
                      model={model}
                    />
                  )}
                  {screen === 'recommendations' && (
                    <RecommendationsSection recommendations={recommendations} exceptions={exceptions} runId={currentRunId || ''} readOnly={!!viewingRunId} onUpdateStatus={handleUpdateStatus} onBulkUpdateStatus={handleBulkUpdateStatus} onFlagExceptions={handleFlagExceptions} flaggingExceptions={flaggingExceptions} activeAgentId={activeAgentId} onGenerateReasoning={handleGenerateReasoning} model={model} />
                  )}
                  {screen === 'scenarios' && (
                    <ScenariosSection currentRunId={currentRunId} recommendations={recommendations} onScenarioCreated={handleScenarioCreated} />
                  )}
                  {screen === 'optimized' && (
                    <OptimizedPlanSection currentRunId={currentRunId} recommendations={recommendations} onPlanBuilt={async () => { await loadRuns() }} />
                  )}
                  {screen === 'control' && (
                    <ControlTowerSection currentRunId={currentRunId} recommendations={recommendations} insights={exceptions} />
                  )}
                  {screen === 'network' && (
                    <NetworkMapSection run={currentRun} nodeStates={nodeStates} recommendations={recommendations} filters={filters} onNavigate={setScreen} />
                  )}
                  {screen === 'accuracy' && (
                    <ForecastAccuracySection run={currentRun} runs={runs} nodeStates={nodeStates} filters={filters} onNavigate={setScreen} model={model} />
                  )}
                  {screen === 'visualizations' && (
                    <VisualizationsSection recommendations={recommendations} exceptions={exceptions} />
                  )}
                  {screen === 'pivot' && (
                    <PivotBuilderSection recommendations={recommendations} model={model} />
                  )}
                  {screen === 'history' && (
                    <HistorySection runs={runs} loading={runsLoading} onViewRun={handleViewRun} onCompareRun={handleCompareRun} />
                  )}
                  {screen === 'compare' && (
                    <CompareSection runs={runs} loadRecsForRun={fetchRecsForRun} initialRunAId={compareInitialRunId} />
                  )}
                </ScrollArea>
              </div>
            </div>
      </div>
    </ErrorBoundary>
  )
}
