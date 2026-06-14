'use client'

/**
 * Excess Radar (PRD §6.3) — overstock mirror of Stockout Watch, from NodeState excess rows.
 * Disposition respects the forward-can't-serve-cross-cluster rule (PRD §8.7):
 *   Redeploy  → same-SKU shortfall reachable within the rule (deep→zone, forward→own cluster or its deep)
 *   Hold      → same-SKU shortfall exists but is NOT reachable under the hierarchy rule
 *   Liquidate → no same-SKU shortfall anywhere in the network
 */

import React, { useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { type GlobalFilters, matchesFilters, fmtCurrency, fmtNum, fmtPct } from './commandCenter'

interface ExcessProps {
  nodeStates: any[]
  filters: GlobalFilters
  onNavigate: (screen: string) => void
}

type Mult = 1.5 | 2 | 3

interface ShortIdx { node_id: string; cluster_id: string; zone: string; parent_node_id: string; qty: number }

export default function ExcessRadarSection({ nodeStates, filters }: ExcessProps) {
  const [mult, setMult] = useState<Mult>(1.5)

  const shortfallBySku = useMemo(() => {
    const m = new Map<string, ShortIdx[]>()
    nodeStates.filter(n => n.position === 'shortfall').forEach(n => {
      if (!m.has(n.sku)) m.set(n.sku, [])
      m.get(n.sku)!.push({ node_id: n.node_id, cluster_id: n.cluster_id, zone: n.zone, parent_node_id: n.parent_node_id, qty: n.shortfall_qty })
    })
    return m
  }, [nodeStates])

  const rows = useMemo(() => {
    return nodeStates
      .filter(n => n.position === 'excess')
      .filter(n => matchesFilters(n, filters))
      .filter(n => {
        const target = (n.norm_doh || 0) * (n.avg_daily_demand || 0)
        return target > 0 ? n.current_stock > target * mult : true
      })
      .map(n => {
        const shorts = shortfallBySku.get(n.sku) || []
        // Reachable shortfalls under the hierarchy rule.
        const reachable = shorts.filter(s => {
          if (n.tier === 'deep') return s.zone === n.zone && s.node_id !== n.node_id
          // forward: only its own cluster, or back up to its parent deep
          return (s.cluster_id === n.cluster_id || s.node_id === n.parent_node_id) && s.node_id !== n.node_id
        })
        let disposition: 'Redeploy' | 'Hold' | 'Liquidate'
        if (reachable.length > 0) disposition = 'Redeploy'
        else if (shorts.length > 0) disposition = 'Hold'
        else disposition = 'Liquidate'
        return { n, disposition, reachable }
      })
      .sort((a, b) => (b.n.excess_value || 0) - (a.n.excess_value || 0))
  }, [nodeStates, filters, mult, shortfallBySku])

  const totalTied = rows.reduce((s, r) => s + (r.n.excess_value || 0), 0)
  const counts = { Redeploy: 0, Hold: 0, Liquidate: 0 } as Record<string, number>
  rows.forEach(r => { counts[r.disposition]++ })

  const dispoBadge = (d: string) => {
    const cls = d === 'Redeploy' ? 'border-emerald-300 text-emerald-700' : d === 'Liquidate' ? 'border-red-300 text-red-700' : 'border-amber-300 text-amber-700'
    return <Badge variant="outline" className={`text-[10px] ${cls}`}>{d}</Badge>
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Excess Radar</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {fmtNum(rows.length)} overstock SKU-nodes · {fmtCurrency(totalTied)} capital tied · {counts.Redeploy} redeploy / {counts.Hold} hold / {counts.Liquidate} liquidate
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground mr-1">Threshold</span>
          {([1.5, 2, 3] as Mult[]).map(m => (
            <button key={m} onClick={() => setMult(m)}
              className={`text-xs px-2 py-1 rounded-sm border ${mult === m ? 'bg-primary text-primary-foreground border-primary' : 'border-border hover:bg-muted/50'}`}>
              norm ×{m}
            </button>
          ))}
        </div>
      </div>

      <Card className="border shadow-none rounded-sm">
        <CardContent className="p-0 overflow-x-auto">
          <table className="text-xs w-full">
            <thead>
              <tr className="text-muted-foreground border-b border-border">
                <th className="text-left font-medium py-2 px-4">SKU</th>
                <th className="text-left font-medium py-2 px-2">Node</th>
                <th className="text-left font-medium py-2 px-2">Zone / Tier</th>
                <th className="text-right font-medium py-2 px-2">DOH</th>
                <th className="text-right font-medium py-2 px-2">Excess Qty</th>
                <th className="text-right font-medium py-2 px-2">₹ Tied</th>
                <th className="text-left font-medium py-2 px-3">Disposition</th>
                <th className="text-left font-medium py-2 px-4">Redeploy → </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={8} className="text-center text-muted-foreground py-8">No overstock at this threshold / filter.</td></tr>
              )}
              {rows.map(({ n, disposition, reachable }, i) => (
                <tr key={n._id || i} className="border-b border-border/50 hover:bg-muted/30">
                  <td className="py-2 px-4 font-mono text-[11px]">{n.sku}</td>
                  <td className="py-2 px-2">{n.node_name || n.node_id}</td>
                  <td className="py-2 px-2 text-muted-foreground">{n.zone || '—'} / {n.tier || '—'}</td>
                  <td className="py-2 px-2 text-right tabular-nums">{n.projected_doh}d</td>
                  <td className="py-2 px-2 text-right tabular-nums">{fmtNum(n.surplus_qty)}</td>
                  <td className="py-2 px-2 text-right tabular-nums font-medium">{fmtCurrency(n.excess_value)}</td>
                  <td className="py-2 px-3">{dispoBadge(disposition)}</td>
                  <td className="py-2 px-4 text-muted-foreground max-w-xs truncate">
                    {disposition === 'Redeploy'
                      ? reachable.slice(0, 3).map(r => r.node_id).join(', ') + (reachable.length > 3 ? ` +${reachable.length - 3}` : '')
                      : disposition === 'Liquidate' ? 'no network demand' : 'shortfall not reachable under hierarchy rule'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  )
}
