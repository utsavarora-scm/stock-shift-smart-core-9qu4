'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { AuthProvider, ProtectedRoute, LoginForm, RegisterForm, UserMenu } from 'lyzr-architect/client'
import { callAIAgent } from '@/lib/aiAgent'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Card, CardContent } from '@/components/ui/card'
import { LuLayoutDashboard, LuList, LuHistory, LuChevronLeft, LuChevronRight, LuChartNoAxesCombined } from 'react-icons/lu'
import DashboardSection from './sections/DashboardSection'
import RecommendationsSection from './sections/RecommendationsSection'
import HistorySection from './sections/HistorySection'
import VisualizationsSection from './sections/VisualizationsSection'

const AGENT_1_ID = '69ec68b90e3264a9041bab11'
const AGENT_2_ID = '69ec68b90e3264a9041bab13'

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

function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  return (
    <div style={THEME_VARS} className="min-h-screen flex items-center justify-center bg-background">
      <Card className="w-full max-w-sm border shadow-none rounded-sm">
        <CardContent className="p-6">
          <h2 className="text-lg font-semibold mb-1 text-center">Inventory Rebalancer</h2>
          <p className="text-xs text-muted-foreground text-center mb-4">{mode === 'login' ? 'Sign in to continue' : 'Create your account'}</p>
          {mode === 'login' ? (
            <LoginForm onSwitchToRegister={() => setMode('register')} />
          ) : (
            <RegisterForm onSwitchToLogin={() => setMode('login')} />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LuLayoutDashboard },
  { id: 'recommendations', label: 'Recommendations', icon: LuList },
  { id: 'visualizations', label: 'Visualizations', icon: LuChartNoAxesCombined },
  { id: 'history', label: 'History', icon: LuHistory },
]

const AGENTS = [
  { id: AGENT_1_ID, name: 'Recommendation Reasoning', purpose: 'Generates business reasoning for transfers' },
  { id: AGENT_2_ID, name: 'Exception Analysis', purpose: 'Classifies edge cases and exceptions' },
]

export default function Page() {
  const [screen, setScreen] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null)
  const [useSample, setUseSample] = useState(false)

  const [runs, setRuns] = useState<any[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [currentRunId, setCurrentRunId] = useState<string | null>(null)
  const [recommendations, setRecommendations] = useState<any[]>([])
  const [exceptions, setExceptions] = useState<any[]>([])
  const [flaggingExceptions, setFlaggingExceptions] = useState(false)
  const [viewingRunId, setViewingRunId] = useState<string | null>(null)
  const [genStep, setGenStep] = useState(0)
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState('')
  const [genProgress, setGenProgress] = useState('')

  const loadRuns = useCallback(async () => {
    setRunsLoading(true)
    try {
      const res = await fetch('/api/runs', { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) {
        setRuns(data.data.sort((a: any, b: any) => new Date(b.run_timestamp).getTime() - new Date(a.run_timestamp).getTime()))
      }
    } catch {}
    setRunsLoading(false)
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
      const res = await fetch(`/api/exceptions?run_id=${runId}`, { credentials: 'include' })
      const data = await res.json()
      if (data?.success && Array.isArray(data.data)) setExceptions(data.data)
    } catch {}
  }, [])

  useEffect(() => { loadRuns() }, [loadRuns])

  useEffect(() => {
    if (useSample) {
      setRuns([
        { _id: 'sample1', run_timestamp: '2026-04-25T10:30:00Z', input_file_summary: 'Cluster: cluster.csv; Inventory: inv.csv; Norms: norms.csv; Forecast: fc.csv; Lead Times: lt.csv', total_recommendations: 28, total_exceptions: 4, status: 'completed' },
        { _id: 'sample2', run_timestamp: '2026-04-24T08:15:00Z', input_file_summary: 'Weekly rebalancing run', total_recommendations: 15, total_exceptions: 2, status: 'completed' },
      ])
      setRecommendations([
        { _id: 'sr1', run_id: 'sample1', rank: 1, sku: 'SKU-A1001', source_node: 'N01', dest_node: 'N05', source_node_name: 'Mumbai DC', dest_node_name: 'Pune Store', transfer_qty: 250, dispatch_date: '2026-04-26', arrival_date: '2026-04-28', priority_score: 87, reasoning: 'Pune Store projected to run out in 0.8 days. Mumbai DC has surplus of 1,200 units with 18.5 DOH remaining post-transfer. Shortest lead time route at 2 days.', status: 'pending', dest_projected_doh_before: 0.8, dest_projected_doh_after: 8.2, source_doh_after_transfer: 18.5 },
        { _id: 'sr2', run_id: 'sample1', rank: 2, sku: 'SKU-B2050', source_node: 'N02', dest_node: 'N08', source_node_name: 'Delhi DC', dest_node_name: 'Noida Hub', transfer_qty: 180, dispatch_date: '2026-04-26', arrival_date: '2026-04-27', priority_score: 79, reasoning: 'Noida Hub demand velocity is highest in cluster. Delhi DC can fulfill without dropping below norm.', status: 'approved', dest_projected_doh_before: 1.5, dest_projected_doh_after: 6.8, source_doh_after_transfer: 14.2 },
        { _id: 'sr3', run_id: 'sample1', rank: 3, sku: 'SKU-C3022', source_node: 'N03', dest_node: 'N12', source_node_name: 'Bangalore DC', dest_node_name: 'Mysore Store', transfer_qty: 100, dispatch_date: '2026-04-27', arrival_date: '2026-04-29', priority_score: 65, reasoning: 'Moderate shortfall at Mysore Store. Bangalore DC is the only source in cluster with available surplus.', status: 'pending', dest_projected_doh_before: 2.1, dest_projected_doh_after: 5.4, source_doh_after_transfer: 11.0 },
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
    await loadRuns()
    setScreen('recommendations')
  }, [loadRecommendations, loadExceptions, loadRuns])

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
        `Analyze these inventory transfer recommendations for exceptions and edge cases:\n${recsPayload}`,
        AGENT_2_ID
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
          await loadExceptions(currentRunId)
        }
      }
    } catch {}
    setActiveAgentId(null)
    setFlaggingExceptions(false)
  }, [currentRunId, recommendations, loadExceptions])

  const handleViewRun = useCallback(async (runId: string) => {
    setCurrentRunId(runId)
    setViewingRunId(runId)
    await loadRecommendations(runId)
    await loadExceptions(runId)
    setScreen('recommendations')
  }, [loadRecommendations, loadExceptions])

  const runSummary = {
    lastRunDate: runs[0]?.run_timestamp ? new Date(runs[0].run_timestamp).toLocaleDateString() : 'Never',
    recsGenerated: runs[0]?.total_recommendations ?? 0,
    exceptionsFlagged: runs[0]?.total_exceptions ?? 0,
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
        <AuthProvider>
          <ProtectedRoute unauthenticatedFallback={<AuthScreen />}>
            <div className="flex h-screen overflow-hidden">
              <div className={`${sidebarOpen ? 'w-48' : 'w-12'} flex-shrink-0 bg-card border-r border-border flex flex-col transition-all duration-200`}>
                <div className="h-12 flex items-center justify-center border-b border-border">
                  <button onClick={() => setSidebarOpen(p => !p)} className="p-1 hover:bg-muted rounded-sm">
                    {sidebarOpen ? <LuChevronLeft className="w-4 h-4" /> : <LuChevronRight className="w-4 h-4" />}
                  </button>
                </div>
                <nav className="flex-1 py-2 space-y-0.5">
                  {NAV_ITEMS.map(item => {
                    const Icon = item.icon
                    const active = screen === item.id
                    return (
                      <button key={item.id} onClick={() => { setScreen(item.id); if (item.id !== 'recommendations') setViewingRunId(null) }} className={`w-full flex items-center gap-2 px-3 py-2 text-xs transition-colors ${active ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'}`}>
                        <Icon className="w-4 h-4 flex-shrink-0" />
                        {sidebarOpen && <span>{item.label}</span>}
                      </button>
                    )
                  })}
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
                  <h1 className="text-sm font-semibold">Inventory Rebalancer</h1>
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
                    <UserMenu />
                  </div>
                </div>

                <ScrollArea className="flex-1">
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
                      loadRuns={loadRuns}
                    />
                  )}
                  {screen === 'recommendations' && (
                    <RecommendationsSection recommendations={recommendations} exceptions={exceptions} runId={currentRunId || ''} readOnly={!!viewingRunId} onUpdateStatus={handleUpdateStatus} onFlagExceptions={handleFlagExceptions} flaggingExceptions={flaggingExceptions} activeAgentId={activeAgentId} />
                  )}
                  {screen === 'visualizations' && (
                    <VisualizationsSection recommendations={recommendations} exceptions={exceptions} />
                  )}
                  {screen === 'history' && (
                    <HistorySection runs={runs} loading={runsLoading} onViewRun={handleViewRun} />
                  )}
                </ScrollArea>
              </div>
            </div>
          </ProtectedRoute>
        </AuthProvider>
      </div>
    </ErrorBoundary>
  )
}
