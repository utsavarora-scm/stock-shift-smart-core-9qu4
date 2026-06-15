'use client'

/**
 * Network Map (PRD §6.4) — visual 2-tier topology.
 * Deep reserves as zone spine; forward reserves hanging off their parent.
 * Node color = worst health band across all SKUs. Transfer arrows sized by qty.
 */

import React, { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Boxes, ArrowRight } from 'lucide-react'
import { type GlobalFilters, matchesFilters, fmtNum, fmtPct, healthClass } from './commandCenter'

interface NetworkMapProps {
  run: any | null
  nodeStates: any[]
  recommendations: any[]
  filters: GlobalFilters
  onNavigate: (screen: string) => void
}

type NodePosition = 'below_ss' | 'below_norm' | 'healthy' | 'excess'
const POS_RANK: Record<string, number> = { below_ss: 0, below_norm: 1, excess: 2, healthy: 3 }
const POS_COLOR: Record<string, string> = {
  below_ss: '#ef4444',
  below_norm: '#f59e0b',
  excess: '#3b82f6',
  healthy: '#10b981',
}
const POS_LABEL: Record<string, string> = {
  below_ss: 'Critical',
  below_norm: 'Replenish',
  excess: 'Excess',
  healthy: 'Healthy',
}

interface NodeMeta {
  node_id: string
  node_name: string
  zone: string
  tier: string
  parent_node_id?: string
  worst_position: NodePosition
  avg_availability: number
  sku_count: number
}

const ZONE_W = 220
const MARGIN_X = 30
const MARGIN_Y = 20
const DEEP_Y = 90
const FWD_Y = 210
const FWD_SPACING = 90
const DEEP_R = 22
const FWD_R = 16

export default function NetworkMapSection({ run, nodeStates, recommendations, filters, onNavigate }: NetworkMapProps) {
  const fNodes = useMemo(() => nodeStates.filter(n => matchesFilters(n, filters)), [nodeStates, filters])

  // Aggregate nodeStates by node_id → worst position + avg availability.
  const nodes: NodeMeta[] = useMemo(() => {
    const acc = new Map<string, { node_id: string; node_name: string; zone: string; tier: string; parent_node_id?: string; positions: NodePosition[]; avails: number[] }>()
    fNodes.forEach(ns => {
      if (!ns.node_id) return
      const e = acc.get(ns.node_id)
      if (!e) {
        acc.set(ns.node_id, { node_id: ns.node_id, node_name: ns.node_name || ns.node_id, zone: ns.zone || 'Unzoned', tier: ns.tier || 'forward', parent_node_id: ns.parent_node_id, positions: [ns.position], avails: [ns.availability_pct ?? 100] })
      } else {
        e.positions.push(ns.position)
        e.avails.push(ns.availability_pct ?? 100)
      }
    })
    return Array.from(acc.values()).map(e => {
      const worst = e.positions.reduce((w, p) => (POS_RANK[p] ?? 3) < (POS_RANK[w] ?? 3) ? p : w, 'healthy' as NodePosition)
      return { node_id: e.node_id, node_name: e.node_name, zone: e.zone, tier: e.tier, parent_node_id: e.parent_node_id, worst_position: worst, avg_availability: e.avails.reduce((s, v) => s + v, 0) / e.avails.length, sku_count: e.positions.length }
    })
  }, [fNodes])

  // Aggregate transfer flows.
  const flows = useMemo(() => {
    const m = new Map<string, number>()
    recommendations.forEach(r => {
      if (!r.source_node || !r.dest_node) return
      const k = `${r.source_node}||${r.dest_node}`
      m.set(k, (m.get(k) || 0) + (r.transfer_qty || 0))
    })
    return m
  }, [recommendations])

  const maxFlow = useMemo(() => Math.max(...Array.from(flows.values()), 1), [flows])

  // Compute SVG positions.
  const { positions, zones, svgWidth, svgHeight } = useMemo(() => {
    const zones = Array.from(new Set(nodes.map(n => n.zone))).sort()
    const pos = new Map<string, { x: number; y: number }>()

    zones.forEach((zone, zi) => {
      const zoneX = MARGIN_X + zi * ZONE_W + ZONE_W / 2
      const deep = nodes.filter(n => n.zone === zone && n.tier === 'deep')
      const fwd = nodes.filter(n => n.zone === zone && n.tier !== 'deep')

      deep.forEach((n, i) => {
        const offsetX = (deep.length > 1) ? (i - (deep.length - 1) / 2) * 60 : 0
        pos.set(n.node_id, { x: zoneX + offsetX, y: DEEP_Y })
      })

      const totalFwdW = (fwd.length - 1) * FWD_SPACING
      fwd.forEach((n, i) => {
        pos.set(n.node_id, { x: zoneX - totalFwdW / 2 + i * FWD_SPACING, y: FWD_Y })
      })
    })

    const allX = Array.from(pos.values()).map(p => p.x)
    const svgWidth = Math.max(zones.length * ZONE_W + 2 * MARGIN_X, 400)
    return { positions: pos, zones, svgWidth, svgHeight: FWD_Y + FWD_R + 60 + MARGIN_Y }
  }, [nodes])

  const [hovered, setHovered] = React.useState<string | null>(null)

  if (!run) {
    return (
      <div className="p-6">
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-10 text-center">
            <Boxes className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-sm text-muted-foreground">No run data — go to <button onClick={() => onNavigate('dashboard')} className="text-primary hover:underline">Data &amp; Run</button> to generate one.</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (nodes.length === 0) {
    return (
      <div className="p-6">
        <Card className="border shadow-none rounded-sm">
          <CardContent className="p-8 text-center">
            <p className="text-sm text-muted-foreground">No node-state data for this run. Upload cluster_definition with zone/tier columns and re-run.</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  const hoveredNode = hovered ? nodes.find(n => n.node_id === hovered) : null

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">Network Map</h2>
          <p className="text-xs text-muted-foreground mt-0.5">{nodes.length} nodes across {zones.length} zone{zones.length !== 1 ? 's' : ''} · {flows.size} active transfer flows · node color = worst band</p>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          {Object.entries(POS_COLOR).map(([pos, color]) => (
            <span key={pos} className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: color }} />
              {POS_LABEL[pos]}
            </span>
          ))}
        </div>
      </div>

      <Card className="border shadow-none rounded-sm">
        <CardContent className="p-4 overflow-x-auto">
          <svg width={svgWidth} height={svgHeight} className="font-sans text-[11px]">
            {/* Zone labels + dividers */}
            {zones.map((zone, zi) => {
              const zoneX = MARGIN_X + zi * ZONE_W + ZONE_W / 2
              return (
                <g key={zone}>
                  <text x={zoneX} y={18} textAnchor="middle" fill="currentColor" className="fill-muted-foreground text-[11px] font-semibold" fontSize={11}>{zone}</text>
                  {zi > 0 && <line x1={MARGIN_X + zi * ZONE_W} y1={0} x2={MARGIN_X + zi * ZONE_W} y2={svgHeight} stroke="currentColor" strokeOpacity={0.1} strokeDasharray="4 3" />}
                  <text x={zoneX} y={DEEP_Y - DEEP_R - 6} textAnchor="middle" fill="currentColor" className="fill-muted-foreground" fontSize={9}>DEEP</text>
                  <text x={zoneX} y={FWD_Y + FWD_R + 14} textAnchor="middle" fill="currentColor" className="fill-muted-foreground" fontSize={9}>FORWARD</text>
                </g>
              )
            })}

            {/* Parent→child hierarchy lines (forward receives from its deep parent) */}
            {nodes.filter(n => n.tier !== 'deep' && n.parent_node_id).map(n => {
              const src = positions.get(n.parent_node_id!)
              const dst = positions.get(n.node_id)
              if (!src || !dst) return null
              return <line key={`hier-${n.node_id}`} x1={src.x} y1={src.y + DEEP_R} x2={dst.x} y2={dst.y - FWD_R} stroke="currentColor" strokeOpacity={0.15} strokeWidth={1.5} strokeDasharray="5 3" />
            })}

            {/* Transfer flow arrows */}
            {Array.from(flows.entries()).map(([k, qty]) => {
              const [srcId, dstId] = k.split('||')
              const src = positions.get(srcId)
              const dst = positions.get(dstId)
              if (!src || !dst) return null
              const srcR = nodes.find(n => n.node_id === srcId)?.tier === 'deep' ? DEEP_R : FWD_R
              const dstR = nodes.find(n => n.node_id === dstId)?.tier === 'deep' ? DEEP_R : FWD_R
              const thickness = Math.max(1.5, (qty / maxFlow) * 5)
              const dx = dst.x - src.x, dy = dst.y - src.y
              const len = Math.sqrt(dx * dx + dy * dy) || 1
              const ux = dx / len, uy = dy / len
              const x1 = src.x + ux * srcR, y1 = src.y + uy * srcR
              const x2 = dst.x - ux * (dstR + 5), y2 = dst.y - uy * (dstR + 5)
              return (
                <g key={k} opacity={0.6}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#6366f1" strokeWidth={thickness} strokeLinecap="round" />
                  <polygon points={`0,-4 4,4 -4,4`} fill="#6366f1" transform={`translate(${x2},${y2}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI + 90})`} />
                  <text x={(x1 + x2) / 2 + 6} y={(y1 + y2) / 2 - 3} fontSize={9} fill="#6366f1">{fmtNum(qty)}</text>
                </g>
              )
            })}

            {/* Nodes */}
            {nodes.map(n => {
              const p = positions.get(n.node_id)
              if (!p) return null
              const r = n.tier === 'deep' ? DEEP_R : FWD_R
              const color = POS_COLOR[n.worst_position] || '#10b981'
              const isHovered = hovered === n.node_id
              return (
                <g key={n.node_id} style={{ cursor: 'pointer' }} onMouseEnter={() => setHovered(n.node_id)} onMouseLeave={() => setHovered(null)}>
                  <circle cx={p.x} cy={p.y} r={r + (isHovered ? 3 : 0)} fill={color} opacity={isHovered ? 1 : 0.85} stroke="white" strokeWidth={2} />
                  <text x={p.x} y={p.y + r + 11} textAnchor="middle" fill="currentColor" fontSize={10} className="fill-foreground">{n.node_name.length > 12 ? n.node_name.slice(0, 11) + '…' : n.node_name}</text>
                </g>
              )
            })}
          </svg>
        </CardContent>
      </Card>

      {/* Node detail panel on hover */}
      {hoveredNode && (
        <Card className="border shadow-none rounded-sm bg-muted/30">
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: POS_COLOR[hoveredNode.worst_position] }} />
              {hoveredNode.node_name}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <div className="grid grid-cols-4 gap-3 text-xs">
              <div><p className="text-muted-foreground">Zone</p><p className="font-medium">{hoveredNode.zone}</p></div>
              <div><p className="text-muted-foreground">Tier</p><p className="font-medium capitalize">{hoveredNode.tier}</p></div>
              <div><p className="text-muted-foreground">Worst band</p><Badge variant="outline" className={`text-[10px] ${hoveredNode.worst_position === 'below_ss' ? 'border-red-300 text-red-700' : hoveredNode.worst_position === 'below_norm' ? 'border-amber-300 text-amber-700' : hoveredNode.worst_position === 'excess' ? 'border-blue-300 text-blue-700' : 'border-emerald-300 text-emerald-700'}`}>{POS_LABEL[hoveredNode.worst_position]}</Badge></div>
              <div><p className="text-muted-foreground">Avg avail.</p><p className={`font-medium ${healthClass(hoveredNode.avg_availability)}`}>{fmtPct(hoveredNode.avg_availability)}</p></div>
            </div>
            <div className="mt-2 flex gap-2">
              <button onClick={() => onNavigate('actions')} className="text-[11px] text-primary hover:underline flex items-center gap-0.5">Action Center <ArrowRight className="w-3 h-3" /></button>
              {hoveredNode.worst_position === 'excess' && <button onClick={() => onNavigate('excess')} className="text-[11px] text-primary hover:underline flex items-center gap-0.5">Excess Radar <ArrowRight className="w-3 h-3" /></button>}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Per-zone summary table */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">Zone Summary</CardTitle></CardHeader>
        <CardContent className="p-0">
          <table className="text-xs w-full">
            <thead><tr className="text-muted-foreground border-y border-border">
              <th className="text-left font-medium py-1.5 px-4">Zone</th>
              <th className="text-right font-medium py-1.5 px-3">Zonal Fulfillment</th>
              <th className="text-center font-medium py-1.5 px-3">Critical</th>
              <th className="text-center font-medium py-1.5 px-3">Replenish</th>
              <th className="text-center font-medium py-1.5 px-3">Excess</th>
              <th className="text-center font-medium py-1.5 px-3">Nodes</th>
            </tr></thead>
            <tbody>
              {zones.map(zone => {
                const zoneNodes = nodes.filter(n => n.zone === zone)
                const perZone = (run?.zone_rollups?.per_zone || []).find((z: any) => z.zone === zone)
                const critical = zoneNodes.filter(n => n.worst_position === 'below_ss').length
                const replenish = zoneNodes.filter(n => n.worst_position === 'below_norm').length
                const excess = zoneNodes.filter(n => n.worst_position === 'excess').length
                return (
                  <tr key={zone} className="border-b border-border/50 hover:bg-muted/30">
                    <td className="py-1.5 px-4 font-medium">{zone}</td>
                    <td className={`py-1.5 px-3 text-right font-medium ${healthClass(perZone?.zonal_fulfillment_pct)}`}>{perZone ? fmtPct(perZone.zonal_fulfillment_pct) : '—'}</td>
                    <td className="py-1.5 px-3 text-center">{critical > 0 ? <span className="text-red-600 font-semibold">{critical}</span> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="py-1.5 px-3 text-center">{replenish > 0 ? <span className="text-amber-600">{replenish}</span> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="py-1.5 px-3 text-center">{excess > 0 ? <span className="text-blue-600">{excess}</span> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="py-1.5 px-3 text-center text-muted-foreground">{zoneNodes.length}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  )
}
