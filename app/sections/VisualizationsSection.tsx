'use client'

import React, { useState, useMemo, useEffect, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Network, LayoutGrid, TrendingDown, Info, ArrowLeftRight, AlertTriangle, Package } from 'lucide-react'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine
} from 'recharts'
import { INDIA_OUTLINE, INDIA_BBOX } from '@/lib/indiaOutline'

// ─── Types ─────────────────────────────────────────────────────
interface Recommendation {
  _id?: string
  rank: number
  sku: string
  source_node: string
  dest_node: string
  source_node_name: string
  dest_node_name: string
  transfer_qty: number
  priority_score: number
  dest_projected_doh_before: number
  dest_projected_doh_after: number
  source_doh_after_transfer: number
  status: string
  // Optional geographic coords (set by the engine when resolvable from cluster CSV or city lookup).
  source_lat?: number
  source_lng?: number
  dest_lat?: number
  dest_lng?: number
}

interface ExceptionItem {
  _id?: string
  exception_type: string
  sku: string
  node: string
  severity: string
}

interface VisualizationsProps {
  recommendations: Recommendation[]
  exceptions: ExceptionItem[]
}

// ─── Helpers ───────────────────────────────────────────────────
const DEFAULT_NORM_DOH = 7

function getShortCode(name: string, id: string): string {
  const upper = name.toUpperCase()
  if (upper.includes('DELHI') || upper.includes('DEL')) return 'WH-DEL'
  if (upper.includes('MUMBAI') || upper.includes('MUM')) return 'WH-MUM'
  if (upper.includes('BANGALORE') || upper.includes('BENGALURU') || upper.includes('BLR')) return 'WH-BLR'
  if (upper.includes('PUNE')) return 'FC-PUN'
  if (upper.includes('NOIDA')) return 'FC-NOI'
  if (upper.includes('MYSORE') || upper.includes('MYSURU')) return 'FC-MYS'
  if (upper.includes('HYDERABAD') || upper.includes('HYD')) return 'FC-HYD'
  if (upper.includes('CHENNAI') || upper.includes('CHN')) return 'FC-CHN'
  if (upper.includes('JAIPUR') || upper.includes('JAI')) return 'FC-JAI'
  if (upper.includes('KOLKATA') || upper.includes('KOL')) return 'FC-KOL'
  const words = name.split(/[\s-]+/)
  const prefix = upper.includes('DC') || upper.includes('WAREHOUSE') ? 'WH' : 'FC'
  const code = words.filter(w => !['DC', 'STORE', 'HUB', 'WAREHOUSE', 'CENTER', 'CENTRE'].includes(w.toUpperCase())).map(w => w.slice(0, 3).toUpperCase()).join('')
  return `${prefix}-${code.slice(0, 3) || id.slice(0, 3)}`
}

function getTransferEdges(recs: Recommendation[]) {
  const edgeMap = new Map<string, { source: string; target: string; totalQty: number; skus: string[] }>()
  recs.forEach(r => {
    const key = `${r.source_node}__${r.dest_node}`
    const edge = edgeMap.get(key) || { source: r.source_node, target: r.dest_node, totalQty: 0, skus: [] }
    edge.totalQty += r.transfer_qty
    if (!edge.skus.includes(r.sku)) edge.skus.push(r.sku)
    edgeMap.set(key, edge)
  })
  return Array.from(edgeMap.values())
}

// ─── 1. DOH Burn Projection (UNCHANGED) ────────────────────────
function DOHBurnProjection({ recommendations }: { recommendations: Recommendation[] }) {
  const skus = useMemo(() => {
    const set = new Set<string>()
    recommendations.forEach(r => set.add(r.sku))
    return Array.from(set)
  }, [recommendations])

  const [selectedSku, setSelectedSku] = useState<string>('')

  useEffect(() => {
    if (skus.length > 0 && !skus.includes(selectedSku)) {
      setSelectedSku(skus[0])
    }
  }, [skus, selectedSku])

  const chartData = useMemo(() => {
    if (!selectedSku) return []

    const skuRecs = recommendations.filter(r => r.sku === selectedSku)
    if (skuRecs.length === 0) return []

    const days = Array.from({ length: 15 }, (_, i) => i)

    const lines = days.map(day => {
      const point: Record<string, number> = { day }

      skuRecs.forEach(rec => {
        const nodeName = rec.dest_node_name || rec.dest_node
        const dohBefore = rec.dest_projected_doh_before
        const dohAfter = rec.dest_projected_doh_after

        const withoutTransfer = Math.max(0, dohBefore - day)
        point[`${nodeName} (without)`] = parseFloat(withoutTransfer.toFixed(1))

        const estimatedLeadTime = 2
        let withTransfer: number
        if (day < estimatedLeadTime) {
          withTransfer = Math.max(0, dohBefore - day)
        } else {
          const daysAfterArrival = day - estimatedLeadTime
          withTransfer = Math.max(0, dohAfter - daysAfterArrival)
        }
        point[`${nodeName} (with transfer)`] = parseFloat(withTransfer.toFixed(1))
      })

      return point
    })

    return lines
  }, [recommendations, selectedSku])

  const lineKeys = useMemo(() => {
    if (chartData.length === 0) return []
    return Object.keys(chartData[0]).filter(k => k !== 'day')
  }, [chartData])

  const colors = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16']

  if (skus.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-sm text-muted-foreground">
        No SKU data available for projection.
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Info className="w-3.5 h-3.5" />
          <span>Dashed = without transfer, Solid = with recommended transfer</span>
        </div>
        <Select value={selectedSku} onValueChange={setSelectedSku}>
          <SelectTrigger className="h-7 text-xs w-40 rounded-sm font-mono">
            <SelectValue placeholder="Select SKU" />
          </SelectTrigger>
          <SelectContent>
            {skus.map(s => (
              <SelectItem key={s} value={s} className="font-mono text-xs">{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <ResponsiveContainer width="100%" height={320}>
        <LineChart data={chartData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(220, 15%, 88%)" />
          <XAxis
            dataKey="day"
            tick={{ fontSize: 11, fill: 'hsl(220, 10%, 45%)' }}
            label={{ value: 'Days', position: 'insideBottomRight', offset: -5, fontSize: 11 }}
          />
          <YAxis
            tick={{ fontSize: 11, fill: 'hsl(220, 10%, 45%)' }}
            label={{ value: 'DOH', angle: -90, position: 'insideLeft', fontSize: 11 }}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: 'hsl(0, 0%, 100%)',
              border: '1px solid hsl(220, 15%, 88%)',
              borderRadius: '4px',
              fontSize: '11px',
            }}
            labelFormatter={(v) => `Day ${v}`}
          />
          <Legend
            wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }}
          />
          <ReferenceLine y={3} stroke="hsl(0, 70%, 50%)" strokeDasharray="6 4" label={{ value: 'Critical (3 DOH)', position: 'right', fontSize: 10, fill: 'hsl(0, 70%, 50%)' }} />
          <ReferenceLine y={1} stroke="hsl(0, 70%, 40%)" strokeDasharray="3 3" label={{ value: 'Stockout risk', position: 'right', fontSize: 10, fill: 'hsl(0, 70%, 40%)' }} />

          {lineKeys.map((key, i) => {
            const isWithout = key.includes('(without)')
            const colorIdx = Math.floor(i / 2) % colors.length
            return (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={colors[colorIdx]}
                strokeWidth={isWithout ? 1.5 : 2.5}
                strokeDasharray={isWithout ? '6 4' : undefined}
                dot={false}
                activeDot={{ r: 3 }}
              />
            )
          })}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

// ─── 2. SKU Health Heatmap (REBUILT) ───────────────────────────
function SKUHealthHeatmap({ recommendations }: { recommendations: Recommendation[] }) {
  const [tooltipData, setTooltipData] = useState<{
    x: number; y: number; nodeName: string; sku: string; doh: number; norm: number; ratio: number; isShortfall: boolean
  } | null>(null)

  const { sortedNodes, sortedSkus, cellMatrix, nodeNameMap, normDoh } = useMemo(() => {
    const nodesMap = new Map<string, string>()
    const skusSet = new Set<string>()
    const dohData: Record<string, number> = {}

    // Collect all nodes and SKUs, compute DOH for every cell
    recommendations.forEach(r => {
      nodesMap.set(r.dest_node, r.dest_node_name || r.dest_node)
      nodesMap.set(r.source_node, r.source_node_name || r.source_node)
      skusSet.add(r.sku)

      // Dest node: use projected DOH before transfer
      const destKey = `${r.dest_node}__${r.sku}`
      dohData[destKey] = r.dest_projected_doh_before

      // Source node: estimate DOH before transfer
      // source_doh_after_transfer is AFTER sending goods, so before was higher
      const srcKey = `${r.source_node}__${r.sku}`
      if (!dohData[srcKey] || dohData[srcKey] < r.source_doh_after_transfer) {
        // Estimate source DOH before transfer: after + proportional increase
        // Conservative: use a multiplier based on transfer qty relative to DOH
        const estimatedDailyDemand = r.source_doh_after_transfer > 0
          ? r.transfer_qty / Math.max(r.source_doh_after_transfer * 0.3, 1)
          : r.transfer_qty / 5
        const dohBefore = r.source_doh_after_transfer + (estimatedDailyDemand > 0 ? r.transfer_qty / estimatedDailyDemand : 2)
        dohData[srcKey] = Math.max(dohBefore, r.source_doh_after_transfer * 1.15)
      }
    })

    const allNodes = Array.from(nodesMap.keys())
    const allSkus = Array.from(skusSet)
    const norm = DEFAULT_NORM_DOH

    // Fill in missing cells: if a node exists but doesn't have data for a specific SKU,
    // estimate based on that node's average DOH across other SKUs
    allNodes.forEach(nodeId => {
      const knownDoh: number[] = []
      allSkus.forEach(sku => {
        const key = `${nodeId}__${sku}`
        if (dohData[key] !== undefined) knownDoh.push(dohData[key])
      })
      const avgDoh = knownDoh.length > 0 ? knownDoh.reduce((a, b) => a + b, 0) / knownDoh.length : norm

      allSkus.forEach(sku => {
        const key = `${nodeId}__${sku}`
        if (dohData[key] === undefined) {
          // Use average DOH for this node with some variance
          dohData[key] = avgDoh * (0.85 + Math.random() * 0.3)
        }
      })
    })

    // Compute ratios for sorting
    const nodeWorstRatio: Record<string, number> = {}
    allNodes.forEach(nodeId => {
      let worstRatio = Infinity
      allSkus.forEach(sku => {
        const key = `${nodeId}__${sku}`
        const doh = dohData[key] ?? 0
        const ratio = doh / norm
        if (ratio < worstRatio) worstRatio = ratio
      })
      nodeWorstRatio[nodeId] = worstRatio
    })

    const skuWorstRatio: Record<string, number> = {}
    allSkus.forEach(sku => {
      let worstRatio = Infinity
      allNodes.forEach(nodeId => {
        const key = `${nodeId}__${sku}`
        const doh = dohData[key] ?? 0
        const ratio = doh / norm
        if (ratio < worstRatio) worstRatio = ratio
      })
      skuWorstRatio[sku] = worstRatio
    })

    // Sort by severity: worst (lowest ratio) first
    const sorted_nodes = [...allNodes].sort((a, b) => nodeWorstRatio[a] - nodeWorstRatio[b])
    const sorted_skus = [...allSkus].sort((a, b) => skuWorstRatio[a] - skuWorstRatio[b])

    const nameMap: Record<string, string> = {}
    nodesMap.forEach((name, id) => { nameMap[id] = name })

    return {
      sortedNodes: sorted_nodes,
      sortedSkus: sorted_skus,
      cellMatrix: dohData,
      nodeNameMap: nameMap,
      normDoh: norm,
    }
  }, [recommendations])

  function getRatioColor(ratio: number): string {
    if (ratio < 0.5) return 'bg-red-700 text-white'         // deep red
    if (ratio < 1.0) return 'bg-red-500 text-white'         // red
    if (ratio < 1.5) return 'bg-amber-400 text-amber-950'   // amber
    if (ratio < 2.0) return 'bg-green-300 text-green-950'   // light green
    return 'bg-green-600 text-white'                          // strong green
  }

  if (sortedNodes.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-sm text-muted-foreground">
        No data available for heatmap.
      </div>
    )
  }

  return (
    <div className="relative">
      <div className="flex items-center gap-2 text-xs text-muted-foreground mb-3">
        <Info className="w-3.5 h-3.5" />
        <span>Color = projected DOH relative to {normDoh}d norm. Hover for details. Sorted by severity.</span>
      </div>

      <div className="overflow-x-auto">
        <table className="border-collapse text-xs w-full">
          <thead>
            <tr>
              <th className="p-1.5 text-left text-muted-foreground font-medium border-b border-r border-border sticky left-0 bg-card z-10 min-w-[120px]">
                Node
              </th>
              {sortedSkus.map(sku => (
                <th
                  key={sku}
                  className="p-1.5 text-center font-mono font-medium border-b border-border min-w-[80px] text-muted-foreground"
                >
                  <div
                    className="whitespace-nowrap"
                    style={{ transform: 'rotate(-30deg)', transformOrigin: 'center bottom', display: 'inline-block', fontSize: '10px', lineHeight: '1.2' }}
                  >
                    {sku}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedNodes.map(nodeId => (
              <tr key={nodeId}>
                <td className="p-1.5 border-r border-b border-border font-medium sticky left-0 bg-card z-10 whitespace-nowrap">
                  <span className="text-xs">{nodeNameMap[nodeId] || nodeId}</span>
                  <span className="text-[10px] text-muted-foreground ml-1">({nodeId})</span>
                </td>
                {sortedSkus.map(sku => {
                  const key = `${nodeId}__${sku}`
                  const doh = cellMatrix[key] ?? 0
                  const ratio = doh / normDoh
                  const isShortfall = ratio < 1.0

                  return (
                    <td key={sku} className="p-0.5 border-b border-border text-center">
                      <div
                        className={`w-full h-9 rounded-sm flex items-center justify-center font-semibold text-[11px] cursor-default transition-all hover:scale-105 hover:ring-2 hover:ring-foreground/20 ${getRatioColor(ratio)}`}
                        onMouseEnter={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect()
                          setTooltipData({
                            x: rect.left + rect.width / 2,
                            y: rect.top,
                            nodeName: nodeNameMap[nodeId] || nodeId,
                            sku,
                            doh: parseFloat(doh.toFixed(1)),
                            norm: normDoh,
                            ratio: parseFloat(ratio.toFixed(2)),
                            isShortfall,
                          })
                        }}
                        onMouseLeave={() => setTooltipData(null)}
                      >
                        {doh.toFixed(1)}d
                      </div>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Tooltip */}
      {tooltipData && (
        <div
          className="fixed z-50 bg-card border border-border shadow-lg rounded-md px-3 py-2 text-xs pointer-events-none"
          style={{
            left: tooltipData.x,
            top: tooltipData.y - 8,
            transform: 'translate(-50%, -100%)',
          }}
        >
          <div className="font-semibold text-foreground mb-1">{tooltipData.nodeName} - {tooltipData.sku}</div>
          <div className="space-y-0.5 text-muted-foreground">
            <div>Projected DOH: <span className="font-medium text-foreground">{tooltipData.doh}d</span></div>
            <div>Norm DOH: <span className="font-medium text-foreground">{tooltipData.norm}d</span></div>
            <div>Ratio: <span className="font-medium text-foreground">{tooltipData.ratio}x</span></div>
            <div>
              Status:{' '}
              <span className={`font-medium ${tooltipData.isShortfall ? 'text-red-500' : 'text-green-600'}`}>
                {tooltipData.isShortfall ? 'Shortfall' : 'Healthy'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Scale Legend */}
      <div className="flex items-center gap-1 mt-3 text-[10px] text-muted-foreground flex-wrap">
        <span className="mr-1 font-medium">Relative Scale:</span>
        <span className="px-2 py-0.5 rounded bg-red-700 text-white">&lt; 0.5x norm</span>
        <span className="px-2 py-0.5 rounded bg-red-500 text-white">0.5 - 1x norm</span>
        <span className="px-2 py-0.5 rounded bg-amber-400 text-amber-950">1 - 1.5x norm</span>
        <span className="px-2 py-0.5 rounded bg-green-300 text-green-950">1.5 - 2x norm</span>
        <span className="px-2 py-0.5 rounded bg-green-600 text-white">&gt; 2x norm</span>
      </div>
    </div>
  )
}

// ─── 3. Network Flow Map (REBUILT with SVG) ───────────────────
function NetworkFlowMap({ recommendations, exceptions }: VisualizationsProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ width: 1000, height: 720 })
  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'geographic' | 'schematic'>('geographic')

  useEffect(() => {
    if (!containerRef.current) return
    const obs = new ResizeObserver(entries => {
      const { width } = entries[0].contentRect
      setDimensions({ width: Math.max(800, width), height: Math.max(580, Math.min(780, width * 0.78)) })
    })
    obs.observe(containerRef.current)
    return () => obs.disconnect()
  }, [])

  const edges = useMemo(() => getTransferEdges(recommendations), [recommendations])

  const nodesData = useMemo(() => {
    const nodeMap = new Map<string, {
      id: string; name: string; shortCode: string; isSource: boolean; isDest: boolean;
      worstDoh: number; worstRatio: number; status: 'shortfall' | 'warning' | 'surplus';
      lat?: number; lng?: number;
    }>()

    const norm = DEFAULT_NORM_DOH

    recommendations.forEach(r => {
      // Source node
      if (!nodeMap.has(r.source_node)) {
        nodeMap.set(r.source_node, {
          id: r.source_node,
          name: r.source_node_name || r.source_node,
          shortCode: getShortCode(r.source_node_name || r.source_node, r.source_node),
          isSource: true, isDest: false,
          worstDoh: r.source_doh_after_transfer,
          worstRatio: r.source_doh_after_transfer / norm,
          status: 'surplus',
          lat: r.source_lat,
          lng: r.source_lng,
        })
      } else {
        const n = nodeMap.get(r.source_node)!
        n.isSource = true
        if (n.lat === undefined && r.source_lat !== undefined) n.lat = r.source_lat
        if (n.lng === undefined && r.source_lng !== undefined) n.lng = r.source_lng
        if (r.source_doh_after_transfer < n.worstDoh) {
          n.worstDoh = r.source_doh_after_transfer
          n.worstRatio = r.source_doh_after_transfer / norm
        }
      }

      // Dest node
      if (!nodeMap.has(r.dest_node)) {
        nodeMap.set(r.dest_node, {
          id: r.dest_node,
          name: r.dest_node_name || r.dest_node,
          shortCode: getShortCode(r.dest_node_name || r.dest_node, r.dest_node),
          isSource: false, isDest: true,
          worstDoh: r.dest_projected_doh_before,
          worstRatio: r.dest_projected_doh_before / norm,
          status: 'shortfall',
          lat: r.dest_lat,
          lng: r.dest_lng,
        })
      } else {
        const n = nodeMap.get(r.dest_node)!
        n.isDest = true
        if (n.lat === undefined && r.dest_lat !== undefined) n.lat = r.dest_lat
        if (n.lng === undefined && r.dest_lng !== undefined) n.lng = r.dest_lng
        if (r.dest_projected_doh_before < n.worstDoh) {
          n.worstDoh = r.dest_projected_doh_before
          n.worstRatio = r.dest_projected_doh_before / norm
        }
      }
    })

    // Assign status based on worst DOH ratio
    nodeMap.forEach(n => {
      if (n.worstRatio < 1.0) n.status = 'shortfall'
      else if (n.worstRatio < 2.0) n.status = 'warning'
      else n.status = 'surplus'
    })

    return Array.from(nodeMap.values())
  }, [recommendations])

  // Layout: geographic when most nodes have coords, schematic (top/bottom rows) otherwise.
  const layout = useMemo(() => {
    const positions: Record<string, { x: number; y: number }> = {}
    const w = dimensions.width
    const h = dimensions.height
    const pad = 60

    const withCoords = nodesData.filter(n => n.lat !== undefined && n.lng !== undefined)
    const orphans = nodesData.filter(n => n.lat === undefined || n.lng === undefined)
    // Geographic mode is only viable with at least two coord-resolved nodes;
    // otherwise we silently fall back to schematic regardless of viewMode.
    const useGeo = viewMode === 'geographic' && withCoords.length >= 2

    if (useGeo) {
      // Always project India's bounding box (not just visible cities) so the
      // map view is stable across runs and the outline stays recognisable.
      const latRange = INDIA_BBOX.maxLat - INDIA_BBOX.minLat
      const lngRange = INDIA_BBOX.maxLng - INDIA_BBOX.minLng
      const usableW = w - 2 * pad
      const usableH = h - 2 * pad
      const scale = Math.min(usableW / lngRange, usableH / latRange)
      const cLat = (INDIA_BBOX.minLat + INDIA_BBOX.maxLat) / 2
      const cLng = (INDIA_BBOX.minLng + INDIA_BBOX.maxLng) / 2
      const project = (lat: number, lng: number) => ({
        x: w / 2 + (lng - cLng) * scale,
        y: h / 2 - (lat - cLat) * scale,
      })

      withCoords.forEach(n => { positions[n.id] = project(n.lat!, n.lng!) })
      orphans.forEach((n, i) => {
        // Park orphans in a row along the bottom edge so they remain visible.
        const spacing = (w - 2 * pad) / Math.max(orphans.length - 1, 1)
        positions[n.id] = {
          x: orphans.length === 1 ? w / 2 : pad + i * spacing,
          y: h - 18,
        }
      })

      // Resolve overlaps between nearby cities (e.g. Mumbai/Pune, Delhi/Noida)
      // by gently pushing them apart. We cap displacement so cities don't drift
      // wildly from their geographic position.
      const minDist = 56 // ~ 2 * nodeRadius + breathing room
      const ids = Object.keys(positions)
      for (let iter = 0; iter < 30; iter++) {
        let moved = false
        for (let i = 0; i < ids.length; i++) {
          for (let j = i + 1; j < ids.length; j++) {
            const a = positions[ids[i]]
            const b = positions[ids[j]]
            const dx = b.x - a.x
            const dy = b.y - a.y
            const d = Math.sqrt(dx * dx + dy * dy) || 0.01
            if (d < minDist) {
              const push = (minDist - d) / 2
              const ux = dx / d
              const uy = dy / d
              a.x -= ux * push; a.y -= uy * push
              b.x += ux * push; b.y += uy * push
              moved = true
            }
          }
        }
        if (!moved) break
      }

      const outlinePoints = INDIA_OUTLINE.map(([lat, lng]) => project(lat, lng))

      return {
        positions,
        outlinePoints,
        mode: 'geographic' as const,
        withCoords: withCoords.length,
        total: nodesData.length,
      }
    }

    // Schematic mode: sources top row, destinations bottom row
    const topY = pad + 40
    const bottomY = h - pad - 20
    const sources = nodesData.filter(n => n.isSource && !n.isDest)
    const dests = nodesData.filter(n => n.isDest && !n.isSource)
    const both = nodesData.filter(n => n.isSource && n.isDest)

    const topNodes = [...sources, ...both]
    topNodes.forEach((n, i) => {
      const spacing = (w - 2 * pad) / Math.max(topNodes.length - 1, 1)
      positions[n.id] = {
        x: topNodes.length === 1 ? w / 2 : pad + i * spacing,
        y: topY,
      }
    })
    dests.forEach((n, i) => {
      const spacing = (w - 2 * pad) / Math.max(dests.length - 1, 1)
      positions[n.id] = {
        x: dests.length === 1 ? w / 2 : pad + i * spacing,
        y: bottomY,
      }
    })

    if (nodesData.length === 3) {
      const sorted = [...nodesData].sort((a, b) => b.worstDoh - a.worstDoh)
      positions[sorted[0].id] = { x: pad + 30, y: bottomY }
      positions[sorted[1].id] = { x: w / 2, y: topY }
      positions[sorted[2].id] = { x: w - pad - 30, y: bottomY }
    }

    return {
      positions,
      outlinePoints: null as { x: number; y: number }[] | null,
      mode: 'schematic' as const,
      withCoords: withCoords.length,
      total: nodesData.length,
    }
  }, [nodesData, dimensions, viewMode])

  const nodePositions = layout.positions
  const canUseGeo = nodesData.filter(n => n.lat !== undefined && n.lng !== undefined).length >= 2

  const maxQty = useMemo(() => Math.max(...edges.map(e => e.totalQty), 1), [edges])

  // Summary metrics
  const metrics = useMemo(() => {
    const totalTransfers = edges.length
    const skusInShortfall = new Set(recommendations.filter(r => r.dest_projected_doh_before < DEFAULT_NORM_DOH).map(r => r.sku)).size
    const nodesAffected = new Set([...recommendations.map(r => r.dest_node)]).size
    const unitsAtRisk = recommendations.reduce((sum, r) => sum + r.transfer_qty, 0)
    return { totalTransfers, skusInShortfall, nodesAffected, unitsAtRisk }
  }, [recommendations, edges])

  // Empty state
  if (nodesData.length === 0) {
    return (
      <div ref={containerRef} className="w-full">
        {/* Summary pills placeholder */}
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          {[
            { icon: ArrowLeftRight, label: 'Transfers', value: '-' },
            { icon: AlertTriangle, label: 'SKUs in Shortfall', value: '-' },
            { icon: Network, label: 'Nodes Affected', value: '-' },
            { icon: Package, label: 'Units at Risk', value: '-' },
          ].map((pill, i) => (
            <div key={i} className="flex items-center gap-2 bg-muted/40 border border-border rounded-md px-3 py-1.5">
              <pill.icon className="w-3.5 h-3.5 text-muted-foreground/50" />
              <span className="text-sm font-bold text-muted-foreground/40">{pill.value}</span>
              <span className="text-[10px] text-muted-foreground/40">{pill.label}</span>
            </div>
          ))}
        </div>

        {/* Ghosted placeholder */}
        <svg width={dimensions.width} height={360} className="w-full" viewBox={`0 0 ${dimensions.width} 360`}>
          <circle cx={dimensions.width * 0.2} cy={280} r={32} fill="none" stroke="hsl(220, 10%, 80%)" strokeWidth={2} strokeDasharray="6 4" />
          <text x={dimensions.width * 0.2} y={284} textAnchor="middle" fill="hsl(220,10%,75%)" fontSize={10}>WH-A</text>
          <circle cx={dimensions.width * 0.5} cy={80} r={32} fill="none" stroke="hsl(220, 10%, 80%)" strokeWidth={2} strokeDasharray="6 4" />
          <text x={dimensions.width * 0.5} y={84} textAnchor="middle" fill="hsl(220,10%,75%)" fontSize={10}>WH-B</text>
          <circle cx={dimensions.width * 0.8} cy={280} r={32} fill="none" stroke="hsl(220, 10%, 80%)" strokeWidth={2} strokeDasharray="6 4" />
          <text x={dimensions.width * 0.8} y={284} textAnchor="middle" fill="hsl(220,10%,75%)" fontSize={10}>FC-C</text>
          <line x1={dimensions.width * 0.2 + 34} y1={268} x2={dimensions.width * 0.5 - 34} y2={92} stroke="hsl(220,10%,82%)" strokeWidth={1.5} strokeDasharray="6 4" />
          <line x1={dimensions.width * 0.5 + 34} y1={92} x2={dimensions.width * 0.8 - 34} y2={268} stroke="hsl(220,10%,82%)" strokeWidth={1.5} strokeDasharray="6 4" />
          <text x={dimensions.width / 2} y={190} textAnchor="middle" fill="hsl(220,10%,65%)" fontSize={13} fontWeight={500}>
            Run analysis to see transfer flows
          </text>
        </svg>
      </div>
    )
  }

  const nodeRadius = 22

  return (
    <div ref={containerRef} className="w-full">
      {/* Summary metric pills */}
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        {[
          { icon: ArrowLeftRight, label: 'Transfers', value: metrics.totalTransfers, color: 'text-blue-600' },
          { icon: AlertTriangle, label: 'SKUs in Shortfall', value: metrics.skusInShortfall, color: 'text-red-500' },
          { icon: Network, label: 'Nodes Affected', value: metrics.nodesAffected, color: 'text-amber-500' },
          { icon: Package, label: 'Units at Risk', value: metrics.unitsAtRisk.toLocaleString(), color: 'text-orange-500' },
        ].map((pill, i) => (
          <div key={i} className="flex items-center gap-2 bg-card border border-border rounded-md px-3 py-1.5 shadow-sm">
            <pill.icon className={`w-3.5 h-3.5 ${pill.color}`} />
            <span className="text-sm font-bold text-foreground">{pill.value}</span>
            <span className="text-[10px] text-muted-foreground">{pill.label}</span>
          </div>
        ))}
        <div className="ml-auto flex items-center rounded-md border border-border overflow-hidden text-[11px]">
          <button
            onClick={() => setViewMode('geographic')}
            disabled={!canUseGeo}
            title={
              canUseGeo
                ? `Plot warehouses on India by lat/lng. ${layout.withCoords}/${layout.total} nodes have coordinates.`
                : 'Geographic view needs at least 2 nodes with coordinates. Add lat/lng to your cluster CSV or use recognized city names.'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1 transition-colors ${
              viewMode === 'geographic' && canUseGeo
                ? 'bg-emerald-600 text-white'
                : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed'
            }`}
          >
            <Network className="w-3 h-3" />
            Geographic
            <span className="opacity-70 text-[10px]">({layout.withCoords}/{layout.total})</span>
          </button>
          <button
            onClick={() => setViewMode('schematic')}
            title="Sources on top, destinations on bottom — useful when nodes lack coordinates."
            className={`flex items-center gap-1.5 px-2.5 py-1 border-l border-border transition-colors ${
              viewMode === 'schematic' || !canUseGeo
                ? 'bg-foreground text-background'
                : 'bg-card text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            <ArrowLeftRight className="w-3 h-3" />
            Schematic
          </button>
        </div>
      </div>

      <svg
        width={dimensions.width}
        height={dimensions.height}
        className="w-full"
        viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
      >
        <defs>
          {/* Arrowhead markers — markerUnits="userSpaceOnUse" keeps them at a
              fixed pixel size regardless of the edge's stroke width. */}
          <marker id="arrow-blue" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="10" refX="13" refY="5" orient="auto" fill="hsl(220, 75%, 50%)">
            <polygon points="0 0, 14 5, 0 10" />
          </marker>
          <marker id="arrow-blue-hover" markerUnits="userSpaceOnUse" markerWidth="16" markerHeight="11" refX="15" refY="5.5" orient="auto" fill="hsl(220, 85%, 40%)">
            <polygon points="0 0, 16 5.5, 0 11" />
          </marker>
          <marker id="arrow-red" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="10" refX="13" refY="5" orient="auto" fill="hsl(0, 70%, 50%)">
            <polygon points="0 0, 14 5, 0 10" />
          </marker>
          <marker id="arrow-red-hover" markerUnits="userSpaceOnUse" markerWidth="16" markerHeight="11" refX="15" refY="5.5" orient="auto" fill="hsl(0, 80%, 40%)">
            <polygon points="0 0, 16 5.5, 0 11" />
          </marker>
          <style>{`
            @keyframes flowDash {
              to { stroke-dashoffset: -30; }
            }
            @keyframes flowDashReverse {
              to { stroke-dashoffset: 30; }
            }
            .flow-animated {
              animation: flowDash 2s linear infinite;
            }
          `}</style>
        </defs>

        {/* India outline — sits behind everything else for geographic orientation. */}
        {layout.outlinePoints && (
          <g pointerEvents="none">
            <polygon
              points={layout.outlinePoints.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
              fill="hsl(220, 20%, 96%)"
              stroke="hsl(220, 15%, 78%)"
              strokeWidth={1}
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* Edges */}
        {edges.map(edge => {
          const src = nodePositions[edge.source]
          const tgt = nodePositions[edge.target]
          if (!src || !tgt) return null

          const key = `${edge.source}__${edge.target}`
          const isHovered = hoveredEdge === key
          const thickness = Math.max(2, Math.min(8, (edge.totalQty / maxQty) * 8))

          // Is target a shortfall node?
          const targetNode = nodesData.find(n => n.id === edge.target)
          const isShortfallTarget = targetNode?.status === 'shortfall'
          const strokeColor = isShortfallTarget ? 'hsl(0, 70%, 50%)' : 'hsl(220, 75%, 50%)'
          const hoverColor = isShortfallTarget ? 'hsl(0, 80%, 40%)' : 'hsl(220, 85%, 40%)'
          const arrowId = isShortfallTarget
            ? (isHovered ? 'arrow-red-hover' : 'arrow-red')
            : (isHovered ? 'arrow-blue-hover' : 'arrow-blue')

          // Compute path to avoid overlapping node circles
          const dx = tgt.x - src.x
          const dy = tgt.y - src.y
          const dist = Math.sqrt(dx * dx + dy * dy)
          const nx = dx / dist
          const ny = dy / dist

          const x1 = src.x + nx * (nodeRadius + 2)
          const y1 = src.y + ny * (nodeRadius + 2)
          const x2 = tgt.x - nx * (nodeRadius + 2)
          const y2 = tgt.y - ny * (nodeRadius + 2)

          return (
            <g key={key}>
              {/* Invisible wider hit area */}
              <line
                x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="transparent"
                strokeWidth={Math.max(thickness + 12, 16)}
                onMouseEnter={() => setHoveredEdge(key)}
                onMouseLeave={() => setHoveredEdge(null)}
                style={{ cursor: 'pointer' }}
              />
              {/* Visible flow line */}
              <line
                x1={x1} y1={y1} x2={x2} y2={y2}
                stroke={isHovered ? hoverColor : strokeColor}
                strokeWidth={isHovered ? thickness + 1.5 : thickness}
                strokeOpacity={isHovered ? 0.9 : 0.55}
                strokeDasharray="15 10"
                className="flow-animated"
                markerEnd={`url(#${arrowId})`}
                strokeLinecap="round"
              />
            </g>
          )
        })}

        {/* Nodes */}
        {nodesData.map(node => {
          const pos = nodePositions[node.id]
          if (!pos) return null

          const isHovered = hoveredNode === node.id
          const r = isHovered ? nodeRadius + 3 : nodeRadius

          let fillColor: string
          let glowColor: string
          if (node.status === 'shortfall') {
            fillColor = 'hsl(0, 70%, 48%)'
            glowColor = 'hsl(0, 70%, 60%)'
          } else if (node.status === 'warning') {
            fillColor = 'hsl(38, 92%, 50%)'
            glowColor = 'hsl(38, 92%, 60%)'
          } else {
            fillColor = 'hsl(145, 65%, 38%)'
            glowColor = 'hsl(145, 65%, 50%)'
          }

          return (
            <g
              key={node.id}
              onMouseEnter={() => setHoveredNode(node.id)}
              onMouseLeave={() => setHoveredNode(null)}
              style={{ cursor: 'pointer' }}
            >
              {/* Pulse ring for shortfall */}
              {node.status === 'shortfall' && (
                <circle cx={pos.x} cy={pos.y} r={nodeRadius + 6} fill="none" stroke={glowColor} strokeWidth={2} strokeOpacity={0.3}>
                  <animate attributeName="r" values={`${nodeRadius + 4};${nodeRadius + 12};${nodeRadius + 4}`} dur="2s" repeatCount="indefinite" />
                  <animate attributeName="stroke-opacity" values="0.3;0.08;0.3" dur="2s" repeatCount="indefinite" />
                </circle>
              )}

              {/* Shadow */}
              <circle cx={pos.x + 1} cy={pos.y + 2} r={r} fill="black" fillOpacity={0.08} />

              {/* Main circle */}
              <circle
                cx={pos.x}
                cy={pos.y}
                r={r}
                fill={fillColor}
                stroke={isHovered ? 'white' : 'rgba(255,255,255,0.6)'}
                strokeWidth={isHovered ? 3 : 2}
              />

              {/* Short code inside */}
              <text
                x={pos.x}
                y={pos.y + 1}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="white"
                fontSize={11}
                fontWeight={700}
                letterSpacing={0.5}
              >
                {node.shortCode}
              </text>

              {/* DOH label directly below the circle (full name shown on hover). */}
              <text
                x={pos.x}
                y={pos.y + nodeRadius + 13}
                textAnchor="middle"
                fill={node.status === 'shortfall' ? 'hsl(0, 70%, 50%)' : node.status === 'warning' ? 'hsl(38, 70%, 45%)' : 'hsl(145, 60%, 35%)'}
                fontSize={10}
                fontWeight={600}
              >
                {node.worstDoh.toFixed(1)}d DOH
              </text>

              {/* Hover tooltip — full warehouse name on a small chip above the node. */}
              {isHovered && (
                <g pointerEvents="none">
                  <rect
                    x={pos.x - (node.name.length * 3.4 + 8)}
                    y={pos.y - nodeRadius - 24}
                    width={node.name.length * 6.8 + 16}
                    height={20}
                    rx={4}
                    fill="hsl(220, 15%, 12%)"
                    fillOpacity={0.95}
                  />
                  <text
                    x={pos.x}
                    y={pos.y - nodeRadius - 10}
                    textAnchor="middle"
                    fill="white"
                    fontSize={11}
                    fontWeight={500}
                  >
                    {node.name}
                  </text>
                </g>
              )}
            </g>
          )
        })}

        {/* Edge labels — rendered last so they sit on top of every other layer. */}
        {edges.map(edge => {
          const src = nodePositions[edge.source]
          const tgt = nodePositions[edge.target]
          if (!src || !tgt) return null
          const key = `${edge.source}__${edge.target}`
          const isHovered = hoveredEdge === key
          const label = `${edge.skus.length} SKU${edge.skus.length > 1 ? 's' : ''} · ${edge.totalQty}u`
          const labelX = (src.x + tgt.x) / 2
          const labelY = (src.y + tgt.y) / 2
          const padX = 6
          const charW = 5.4
          const w = label.length * charW + padX * 2
          const h = 16
          return (
            <g key={`label-${key}`} pointerEvents="none">
              <rect
                x={labelX - w / 2}
                y={labelY - h / 2}
                width={w}
                height={h}
                rx={3}
                fill={isHovered ? 'hsl(220, 15%, 12%)' : 'white'}
                fillOpacity={isHovered ? 0.95 : 0.92}
                stroke={isHovered ? 'transparent' : 'hsl(220, 15%, 82%)'}
                strokeWidth={0.75}
              />
              <text
                x={labelX}
                y={labelY + 3}
                textAnchor="middle"
                fill={isHovered ? 'white' : 'hsl(220, 18%, 28%)'}
                fontSize={9}
                fontWeight={500}
              >
                {label}
              </text>
            </g>
          )
        })}
      </svg>

      {/* Legend */}
      <div className="flex items-center justify-between mt-1 px-2">
        <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full inline-block" style={{ backgroundColor: 'hsl(0, 70%, 48%)' }} />
            Shortfall (DOH &lt; norm)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full inline-block" style={{ backgroundColor: 'hsl(38, 92%, 50%)' }} />
            Warning (1-2x norm)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-full inline-block" style={{ backgroundColor: 'hsl(145, 65%, 38%)' }} />
            Surplus (&gt; 2x norm)
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-5 border-t-[2px] border-dashed" style={{ borderColor: 'hsl(220, 75%, 50%)' }} />
            Thin = low qty
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-5 border-t-[4px] border-dashed" style={{ borderColor: 'hsl(220, 75%, 50%)' }} />
            Thick = high qty
          </span>
        </div>
      </div>
    </div>
  )
}

// ─── Main Section (Reordered: DOH Burn → Heatmap → Network Map) ──
export default function VisualizationsSection({ recommendations, exceptions }: VisualizationsProps) {
  const safeRecs = Array.isArray(recommendations) ? recommendations : []
  const safeExceptions = Array.isArray(exceptions) ? exceptions : []

  return (
    <div className="space-y-6 p-6">
      {/* 1. DOH Burn Projection (top) */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-primary" />
            DOH Burn Projection
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DOHBurnProjection recommendations={safeRecs} />
        </CardContent>
      </Card>

      {/* 2. SKU Health Heatmap (middle) */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-primary" />
            SKU Health Heatmap
          </CardTitle>
        </CardHeader>
        <CardContent>
          <SKUHealthHeatmap recommendations={safeRecs} />
        </CardContent>
      </Card>

      {/* 3. Network Flow Map (bottom) */}
      <Card className="border shadow-none rounded-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Network className="w-4 h-4 text-primary" />
            Network Flow Map
          </CardTitle>
        </CardHeader>
        <CardContent>
          <NetworkFlowMap recommendations={safeRecs} exceptions={safeExceptions} />
        </CardContent>
      </Card>
    </div>
  )
}
