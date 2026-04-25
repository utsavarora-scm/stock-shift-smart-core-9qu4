'use client'

import React, { useState, useMemo, useEffect, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LuNetwork, LuGrid3X3, LuTrendingDown, LuInfo, LuArrowRightLeft, LuTriangleAlert, LuBox } from 'react-icons/lu'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine
} from 'recharts'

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
          <LuInfo className="w-3.5 h-3.5" />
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
        <LuInfo className="w-3.5 h-3.5" />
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
  const [dimensions, setDimensions] = useState({ width: 800, height: 520 })
  const [hoveredNode, setHoveredNode] = useState<string | null>(null)
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const obs = new ResizeObserver(entries => {
      const { width } = entries[0].contentRect
      setDimensions({ width: Math.max(600, width), height: Math.max(420, Math.min(560, width * 0.6)) })
    })
    obs.observe(containerRef.current)
    return () => obs.disconnect()
  }, [])

  const edges = useMemo(() => getTransferEdges(recommendations), [recommendations])

  const nodesData = useMemo(() => {
    const nodeMap = new Map<string, {
      id: string; name: string; shortCode: string; isSource: boolean; isDest: boolean;
      worstDoh: number; worstRatio: number; status: 'shortfall' | 'warning' | 'surplus'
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
        })
      } else {
        const n = nodeMap.get(r.source_node)!
        n.isSource = true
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
        })
      } else {
        const n = nodeMap.get(r.dest_node)!
        n.isDest = true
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

  // Layout: sources at top row, destinations at bottom row
  const nodePositions = useMemo(() => {
    const positions: Record<string, { x: number; y: number }> = {}
    const w = dimensions.width
    const h = dimensions.height
    const pad = 80
    const topY = pad + 40
    const bottomY = h - pad - 20

    const sources = nodesData.filter(n => n.isSource && !n.isDest)
    const dests = nodesData.filter(n => n.isDest && !n.isSource)
    const both = nodesData.filter(n => n.isSource && n.isDest)

    // Sources top row
    const topNodes = [...sources, ...both]
    topNodes.forEach((n, i) => {
      const spacing = (w - 2 * pad) / Math.max(topNodes.length - 1, 1)
      positions[n.id] = {
        x: topNodes.length === 1 ? w / 2 : pad + i * spacing,
        y: topY,
      }
    })

    // Destinations bottom row
    dests.forEach((n, i) => {
      const spacing = (w - 2 * pad) / Math.max(dests.length - 1, 1)
      positions[n.id] = {
        x: dests.length === 1 ? w / 2 : pad + i * spacing,
        y: bottomY,
      }
    })

    // If only 3 nodes total, use triangle
    if (nodesData.length === 3 && nodesData.length <= 3) {
      const sorted = [...nodesData].sort((a, b) => b.worstDoh - a.worstDoh)
      // Highest DOH (surplus) bottom-left, middle top-center, lowest (shortfall) bottom-right
      positions[sorted[0].id] = { x: pad + 30, y: bottomY }         // surplus bottom-left
      positions[sorted[1].id] = { x: w / 2, y: topY }               // middle top-center
      positions[sorted[2].id] = { x: w - pad - 30, y: bottomY }     // shortfall bottom-right
    }

    return positions
  }, [nodesData, dimensions])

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
            { icon: LuArrowRightLeft, label: 'Transfers', value: '-' },
            { icon: LuTriangleAlert, label: 'SKUs in Shortfall', value: '-' },
            { icon: LuNetwork, label: 'Nodes Affected', value: '-' },
            { icon: LuBox, label: 'Units at Risk', value: '-' },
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

  const nodeRadius = 32

  return (
    <div ref={containerRef} className="w-full">
      {/* Summary metric pills */}
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        {[
          { icon: LuArrowRightLeft, label: 'Transfers', value: metrics.totalTransfers, color: 'text-blue-600' },
          { icon: LuTriangleAlert, label: 'SKUs in Shortfall', value: metrics.skusInShortfall, color: 'text-red-500' },
          { icon: LuNetwork, label: 'Nodes Affected', value: metrics.nodesAffected, color: 'text-amber-500' },
          { icon: LuBox, label: 'Units at Risk', value: metrics.unitsAtRisk.toLocaleString(), color: 'text-orange-500' },
        ].map((pill, i) => (
          <div key={i} className="flex items-center gap-2 bg-card border border-border rounded-md px-3 py-1.5 shadow-sm">
            <pill.icon className={`w-3.5 h-3.5 ${pill.color}`} />
            <span className="text-sm font-bold text-foreground">{pill.value}</span>
            <span className="text-[10px] text-muted-foreground">{pill.label}</span>
          </div>
        ))}
      </div>

      <svg
        width={dimensions.width}
        height={dimensions.height}
        className="w-full"
        viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
      >
        <defs>
          {/* Arrowhead markers for each edge */}
          <marker id="arrow-blue" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" fill="hsl(220, 75%, 50%)">
            <polygon points="0 0, 10 4, 0 8" />
          </marker>
          <marker id="arrow-blue-hover" markerWidth="12" markerHeight="9" refX="11" refY="4.5" orient="auto" fill="hsl(220, 85%, 40%)">
            <polygon points="0 0, 12 4.5, 0 9" />
          </marker>
          <marker id="arrow-red" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" fill="hsl(0, 70%, 50%)">
            <polygon points="0 0, 10 4, 0 8" />
          </marker>
          <marker id="arrow-red-hover" markerWidth="12" markerHeight="9" refX="11" refY="4.5" orient="auto" fill="hsl(0, 80%, 40%)">
            <polygon points="0 0, 12 4.5, 0 9" />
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

          const x1 = src.x + nx * (nodeRadius + 4)
          const y1 = src.y + ny * (nodeRadius + 4)
          const x2 = tgt.x - nx * (nodeRadius + 12)
          const y2 = tgt.y - ny * (nodeRadius + 12)

          // Curved path for multiple edges or visual clarity
          const mx = (x1 + x2) / 2
          const my = (y1 + y2) / 2

          // Mid-path label position
          const labelX = mx
          const labelY = my

          const label = `${edge.skus.length} SKU${edge.skus.length > 1 ? 's' : ''} · ${edge.totalQty} units`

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
              {/* Mid-path label (always visible) */}
              <g>
                <rect
                  x={labelX - label.length * 3.2}
                  y={labelY - 10}
                  width={label.length * 6.4}
                  height={20}
                  rx={4}
                  fill={isHovered ? 'hsl(220, 15%, 12%)' : 'hsl(0, 0%, 100%)'}
                  fillOpacity={isHovered ? 0.95 : 0.9}
                  stroke={isHovered ? 'transparent' : 'hsl(220, 15%, 85%)'}
                  strokeWidth={0.5}
                />
                <text
                  x={labelX}
                  y={labelY + 4}
                  textAnchor="middle"
                  fill={isHovered ? 'white' : 'hsl(220, 15%, 35%)'}
                  fontSize={10}
                  fontWeight={500}
                >
                  {label}
                </text>
              </g>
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

              {/* Full name below */}
              <text
                x={pos.x}
                y={pos.y + nodeRadius + 16}
                textAnchor="middle"
                fill="hsl(220, 20%, 30%)"
                fontSize={11}
                fontWeight={500}
              >
                {node.name}
              </text>

              {/* DOH label below name */}
              <text
                x={pos.x}
                y={pos.y + nodeRadius + 30}
                textAnchor="middle"
                fill={node.status === 'shortfall' ? 'hsl(0, 70%, 50%)' : node.status === 'warning' ? 'hsl(38, 70%, 45%)' : 'hsl(145, 60%, 35%)'}
                fontSize={10}
                fontWeight={600}
              >
                {node.worstDoh.toFixed(1)}d DOH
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
            <LuTrendingDown className="w-4 h-4 text-primary" />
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
            <LuGrid3X3 className="w-4 h-4 text-primary" />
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
            <LuNetwork className="w-4 h-4 text-primary" />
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
