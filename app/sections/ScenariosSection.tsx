'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { FlaskConical, Loader2, Plus } from 'lucide-react'
import { stableUid } from '@/lib/planningV2'

interface ScenariosSectionProps {
  currentRunId: string | null
  recommendations: any[]
  onScenarioCreated: (runId: string) => Promise<void> | void
}

export default function ScenariosSection({ currentRunId, recommendations, onScenarioCreated }: ScenariosSectionProps) {
  const [name, setName] = useState('Demand uplift scenario')
  const [demandUpliftPct, setDemandUpliftPct] = useState('10')
  const [delayedPoDays, setDelayedPoDays] = useState('')
  const [vendorDelayDays, setVendorDelayDays] = useState('')
  const [targetDohOverride, setTargetDohOverride] = useState('')
  const [laneClosureSource, setLaneClosureSource] = useState('')
  const [laneClosureDest, setLaneClosureDest] = useState('')
  const [scenarios, setScenarios] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const loadScenarios = useCallback(async () => {
    if (!currentRunId) return
    const res = await fetch(`/api/scenarios?base_run_id=${currentRunId}`, { credentials: 'include' })
    const data = await res.json()
    if (data?.success && Array.isArray(data.data)) setScenarios(data.data)
  }, [currentRunId])

  useEffect(() => { loadScenarios() }, [loadScenarios])

  const createScenario = async () => {
    if (!currentRunId || recommendations.length === 0) {
      setError('Load a base run before creating a scenario.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const uplift = Number(demandUpliftPct || 0)
      const scenarioRes = await fetch('/api/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          base_run_id: currentRunId,
          name,
          scope_type: 'global',
          demand_uplift_pct: uplift,
          delayed_po_days: Number(delayedPoDays || 0),
          vendor_delay_days: Number(vendorDelayDays || 0),
          target_doh_override: Number(targetDohOverride || 0),
          lane_closure_source: laneClosureSource,
          lane_closure_dest: laneClosureDest,
        }),
      })
      const scenarioData = await scenarioRes.json()
      const scenario = scenarioData?.data
      if (!scenario?._id) throw new Error(scenarioData?.error || 'Failed to create scenario')

      const qtyFactor = 1 + Math.max(0, uplift) / 100
      const runRes = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          run_timestamp: new Date().toISOString(),
          input_file_summary: `Scenario: ${name}; Base run: ${currentRunId}`,
          total_recommendations: recommendations.length,
          total_exceptions: 0,
          status: 'completed',
          run_version: 'v2_scenario',
          base_run_id: currentRunId,
          scenario_id: scenario._id,
          feature_flags: { scenario: true },
          objective_config: { demand_uplift_pct: uplift },
        }),
      })
      const runData = await runRes.json()
      const runId = runData?.data?._id
      if (!runId) throw new Error(runData?.error || 'Failed to create scenario run')

      const cloned = recommendations.map((r, idx) => {
        const transfer_qty = Math.max(1, Math.round(Number(r.transfer_qty || 0) * qtyFactor))
        const shortfall_uid = stableUid('sf', [runId, scenario._id, r.dest_node, r.sku, r.dispatch_date])
        const alternative_group_uid = stableUid('alt', [shortfall_uid])
        const candidate_uid = stableUid('cand', [shortfall_uid, 'transfer', r.source_node, r.dest_node, r.arrival_date])
        return {
          ...r,
          _id: undefined,
          run_id: runId,
          rank: idx + 1,
          status: 'pending',
          transfer_qty,
          priority_score: Math.round(Number(r.priority_score || 0) + uplift),
          protected_units: transfer_qty,
          shortfall_uid,
          alternative_group_uid,
          candidate_uid,
          gmv_protected: r.gmv_protected ? Math.round(Number(r.gmv_protected) * qtyFactor) : undefined,
          margin_saved: r.margin_saved ? Math.round(Number(r.margin_saved) * qtyFactor) : undefined,
          transfer_cost: r.transfer_cost ? Math.round(Number(r.transfer_cost) * qtyFactor) : undefined,
          net_benefit: r.net_benefit ? Math.round(Number(r.net_benefit) * qtyFactor) : undefined,
          reasoning: '',
        }
      })

      await fetch('/api/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(cloned),
      })
      await fetch('/api/scenarios', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: scenario._id, scenario_run_id: runId }),
      })
      await loadScenarios()
      await onScenarioCreated(runId)
    } catch (e: any) {
      setError(e?.message || 'Scenario creation failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4 p-6">
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <FlaskConical className="w-4 h-4" />Scenario Planning
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-4 gap-3">
            <div>
              <Label className="text-xs">Scenario Name</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Demand Uplift %</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={demandUpliftPct} onChange={e => setDemandUpliftPct(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Delayed PO Days</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={delayedPoDays} onChange={e => setDelayedPoDays(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Vendor Delay Days</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={vendorDelayDays} onChange={e => setVendorDelayDays(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Target DOH Override</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={targetDohOverride} onChange={e => setTargetDohOverride(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Closed Lane Source</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={laneClosureSource} onChange={e => setLaneClosureSource(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Closed Lane Destination</Label>
              <Input className="h-8 text-xs rounded-sm mt-1" value={laneClosureDest} onChange={e => setLaneClosureDest(e.target.value)} />
            </div>
            <div className="flex items-end">
              <Button onClick={createScenario} disabled={loading || !currentRunId} className="h-8 rounded-sm text-xs">
                {loading ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <Plus className="w-3 h-3 mr-1" />}
                Create Scenario Run
              </Button>
            </div>
          </div>
          {error && <div className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-sm p-2">{error}</div>}
        </CardContent>
      </Card>

      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">Scenario History</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="h-[360px]">
            <Table>
              <TableHeader>
                <TableRow className="text-xs">
                  <TableHead>Name</TableHead>
                  <TableHead>Uplift</TableHead>
                  <TableHead>Scenario Run</TableHead>
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {scenarios.length === 0 && (
                  <TableRow><TableCell colSpan={4} className="text-center py-8 text-sm text-muted-foreground">No scenarios for the current run.</TableCell></TableRow>
                )}
                {scenarios.map(s => (
                  <TableRow key={s._id} className="text-xs">
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell>{s.demand_uplift_pct || 0}%</TableCell>
                    <TableCell>{s.scenario_run_id ? <Badge variant="outline" className="rounded-sm text-[10px]">{s.scenario_run_id}</Badge> : '-'}</TableCell>
                    <TableCell>{s.created_at ? new Date(s.created_at).toLocaleString() : '-'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  )
}
