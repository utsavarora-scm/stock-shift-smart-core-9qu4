import type {
  ParsedInputs, Recommendation, RebalanceException, SourceCandidate,
  RejectionReason, TransferType, StockBreakdown, EffectiveStockTrace, EngineTrace, SourcePresence,
} from './types'
import { resolveCoords } from './cityCoords'
import { clampTransferQty, transferShortfallQty } from './metrics'

export interface RebalanceOptions {
  topN?: number
  minTransferQty?: number
  weights?: { shortfall: number; demand: number; leadTime: number }
  restrictToCluster?: boolean
  /** Per-(node,sku) effective-stock decomposition (computeStockBreakdown) for the X-Ray engine trace. */
  stockBreakdown?: Map<string, StockBreakdown>
  /** Which optional effective-stock source files were uploaded — for honest component-leaf completeness. */
  sourcesPresent?: SourcePresence
}

/**
 * Effective-stock decomposition for one (node,sku), for the engine trace. Falls back to treating all
 * stock as on-hand when no breakdown is supplied (e.g. unit tests calling rebalance without options),
 * preserving the invariant that the four components sum to effective_stock.
 */
function effTrace(breakdown: Map<string, StockBreakdown> | undefined, nodeId: string, sku: string, fallbackStock: number): EffectiveStockTrace {
  const b = breakdown?.get(`${nodeId}__${sku}`)
  if (b) {
    return { ...b, effective_stock: b.on_hand + b.in_transit + b.scheduled_po_inbound + b.returns }
  }
  return { on_hand: fallbackStock, in_transit: 0, scheduled_po_inbound: 0, returns: 0, open_po_qty: 0, effective_stock: fallbackStock }
}

export interface RebalanceResult {
  recommendations: Recommendation[]
  exceptions: RebalanceException[]
}

const DEFAULTS = {
  topN: 50,
  minTransferQty: 10,
  weights: { shortfall: 0.5, demand: 0.3, leadTime: 0.2 },
  restrictToCluster: false,
}

const SUGGESTED_ACTIONS: Record<string, string> = {
  no_feasible_source: 'Trigger emergency procurement or inter-cluster transfer.',
  high_risk_sku: 'Expedite transfer and consider air freight.',
  circular_risk: 'Review transfer logic to eliminate circular dependency.',
  invalid_transfer: 'Review source/destination assignment.',
}

export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.trim().split('\n')
  if (lines.length === 0) return { headers: [], rows: [] }
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/"/g, ''))
  const rows = lines.slice(1).filter(l => l.trim()).map((line, idx) => {
    const vals = line.split(',').map(v => v.trim().replace(/"/g, ''))
    const row: Record<string, string> = {}
    headers.forEach((h, i) => { row[h] = vals[i] || '' })
    ;(row as any)._row = idx + 2  // 1-based, header = row 1; accessible as ForecastRow._row / InventoryRow._row
    return row
  })
  return { headers, rows }
}

interface Shortfall {
  node_id: string
  sku: string
  projected_doh: number
  norm_doh: number
  shortfall_qty: number
  avg_daily: number
  current_stock: number
  lead_time: number // the dest-inbound lead time used in projected_doh (≠ chosen source lane LT)
}

interface CandidateEval {
  node_id: string
  cluster_id: string
  surplus: number
  lt: number | null
  passes: boolean
  initial_reason: RejectionReason | null
}

export function rebalance(inputs: ParsedInputs, options?: RebalanceOptions): RebalanceResult {
  const opts = {
    topN: options?.topN ?? DEFAULTS.topN,
    minTransferQty: options?.minTransferQty ?? DEFAULTS.minTransferQty,
    weights: { ...DEFAULTS.weights, ...options?.weights },
    restrictToCluster: options?.restrictToCluster ?? DEFAULTS.restrictToCluster,
    stockBreakdown: options?.stockBreakdown,
    sourcesPresent: options?.sourcesPresent,
  }
  const { clusters, inventory, norms, forecast, leadTimes } = inputs

  const clusterMap: Record<string, { node_name: string; cluster_id: string; lat?: number; lng?: number }> = {}
  clusters.forEach(c => {
    const coords = resolveCoords(c.node_name, c.latitude, c.longitude)
    clusterMap[c.node_id] = {
      node_name: c.node_name,
      cluster_id: c.cluster_id,
      lat: coords?.lat,
      lng: coords?.lng,
    }
  })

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
        const shortfallQty = transferShortfallQty(normDoh, projectedDoh, daily)
        shortfalls.push({ node_id: nodeId, sku, projected_doh: projectedDoh, norm_doh: normDoh, shortfall_qty: shortfallQty, avg_daily: daily, current_stock: stock, lead_time: minLt })
      }
    })
  })

  const recs: Recommendation[] = []
  const exceptions: RebalanceException[] = []

  shortfalls.forEach(sf => {
    const destClusterId = clusterMap[sf.node_id]?.cluster_id || ''

    const evals: CandidateEval[] = []
    allNodes.forEach(srcNode => {
      if (srcNode === sf.node_id) return
      const srcClusterId = clusterMap[srcNode]?.cluster_id || ''

      const srcKey = `${srcNode}__${sf.sku}`
      const srcStock = stockMap[srcKey] ?? 0
      const srcDaily = avgDemand[srcKey] ?? 0
      const srcNorm = normMap[srcKey] ?? 0
      const lt = ltMap[`${srcNode}__${sf.node_id}`]
      const hasLane = lt !== undefined
      const srcSurplus = srcStock - (srcDaily * srcNorm)

      if (opts.restrictToCluster && srcClusterId !== destClusterId) {
        evals.push({
          node_id: srcNode, cluster_id: srcClusterId, surplus: srcSurplus,
          lt: hasLane ? lt : null, passes: false, initial_reason: 'cluster_restricted',
        })
        return
      }

      let initial: RejectionReason | null = null
      let passes = false

      if (!hasLane) {
        initial = 'no_lead_time'
      } else if (srcSurplus <= 0) {
        initial = 'no_surplus'
      } else {
        const postTransferDoh = srcDaily > 0 ? (srcStock - Math.min(sf.shortfall_qty, srcSurplus)) / srcDaily : 999
        if (postTransferDoh < srcNorm) {
          initial = 'below_norm_after_transfer'
        } else {
          passes = true
        }
      }

      evals.push({
        node_id: srcNode,
        cluster_id: srcClusterId,
        surplus: srcSurplus,
        lt: hasLane ? lt : null,
        passes,
        initial_reason: initial,
      })
    })

    const viable = evals.filter(e => e.passes)

    if (viable.length === 0) {
      exceptions.push({
        exception_type: 'no_feasible_source', sku: sf.sku, node: sf.node_id,
        description: `No feasible source for ${sf.sku} at node ${sf.node_id}. Projected DOH: ${sf.projected_doh.toFixed(1)}`,
        severity: sf.projected_doh < 1 ? 'critical' : 'high',
        suggested_action: SUGGESTED_ACTIONS.no_feasible_source,
      })
      if (sf.projected_doh < 1) {
        exceptions.push({
          exception_type: 'high_risk_sku', sku: sf.sku, node: sf.node_id,
          description: `Projected DOH < 1.0 (${sf.projected_doh.toFixed(2)}) for ${sf.sku} at ${sf.node_id}`,
          severity: 'critical',
          suggested_action: SUGGESTED_ACTIONS.high_risk_sku,
        })
      }
      return
    }

    let winner: CandidateEval = viable[0]
    for (let i = 1; i < viable.length; i++) {
      const c = viable[i]
      if (c.lt! < winner.lt! || (c.lt === winner.lt && c.surplus > winner.surplus)) winner = c
    }

    const rejectedSources: SourceCandidate[] = evals
      .filter(e => e.node_id !== winner.node_id)
      .map(e => {
        let reason: RejectionReason
        if (e.initial_reason !== null) {
          reason = e.initial_reason
        } else if (e.lt! > winner.lt!) {
          reason = 'worse_lead_time'
        } else {
          reason = 'smaller_surplus'
        }
        return {
          node_id: e.node_id,
          node_name: clusterMap[e.node_id]?.node_name || e.node_id,
          cluster_id: e.cluster_id,
          current_stock: stockMap[`${e.node_id}__${sf.sku}`] ?? 0,
          surplus: Math.round(e.surplus * 10) / 10,
          lead_time_days: e.lt,
          rejection_reason: reason,
        }
      })

    const transferQty = clampTransferQty(opts.minTransferQty, sf.shortfall_qty, winner.surplus)
    const srcKey = `${winner.node_id}__${sf.sku}`
    const srcStock = stockMap[srcKey] ?? 0
    const srcDaily = avgDemand[srcKey] ?? 1
    const srcDohAfter = srcDaily > 0 ? (srcStock - transferQty) / srcDaily : 999
    const destDohBefore = sf.projected_doh
    const destDohAfter = sf.avg_daily > 0 ? (sf.current_stock + transferQty) / sf.avg_daily : 999

    const shortfallSeverity = Math.max(0, (sf.norm_doh - sf.projected_doh) / sf.norm_doh) * 100
    const demandVelocity = (sf.avg_daily / maxDailyDemand) * 100
    const ltPenalty = (winner.lt! / maxLt) * 100
    const priorityScore = Math.round(
      (shortfallSeverity * opts.weights.shortfall) +
      (demandVelocity * opts.weights.demand) -
      (ltPenalty * opts.weights.leadTime)
    )

    const today = new Date()
    const dispatch = new Date(today); dispatch.setDate(dispatch.getDate() + 1)
    const arrival = new Date(dispatch); arrival.setDate(arrival.getDate() + winner.lt!)

    const transferType: TransferType = winner.cluster_id === destClusterId ? 'intra-cluster' : 'inter-cluster'

    // X-Ray engine trace (Chunk 1): the EXACT intermediates that produced transfer_qty, captured here
    // so the drill-down is value-preserving. shortfall_qty + source_surplus are the actual clamp inputs;
    // projected_doh uses sf.lead_time (a dest-inbound LT), distinct from chosen_source_lead_time (winner.lt).
    const srcAvgDaily = avgDemand[srcKey] ?? 0
    const srcNorm = normMap[srcKey] ?? 0
    const engineTrace: EngineTrace = {
      shortfall_qty: sf.shortfall_qty,
      dest_avg_daily: sf.avg_daily,
      dest_norm_doh: sf.norm_doh,
      source_surplus: winner.surplus,
      source_avg_daily: srcAvgDaily,
      source_norm_doh: srcNorm,
      projected_doh: sf.projected_doh,
      projected_doh_lead_time: sf.lead_time,
      min_transfer_qty: opts.minTransferQty,
      chosen_source_lead_time: winner.lt!,
      dest_effective: effTrace(opts.stockBreakdown, sf.node_id, sf.sku, sf.current_stock),
      source_effective: effTrace(opts.stockBreakdown, winner.node_id, sf.sku, srcStock),
      sources_present: opts.sourcesPresent,
    }

    recs.push({
      rank: 0,
      sku: sf.sku,
      source_node: winner.node_id,
      dest_node: sf.node_id,
      source_node_name: clusterMap[winner.node_id]?.node_name || winner.node_id,
      dest_node_name: clusterMap[sf.node_id]?.node_name || sf.node_id,
      source_cluster_id: winner.cluster_id,
      dest_cluster_id: destClusterId,
      transfer_type: transferType,
      transfer_qty: transferQty,
      dispatch_date: dispatch.toISOString().split('T')[0],
      arrival_date: arrival.toISOString().split('T')[0],
      priority_score: priorityScore,
      shortfall_severity: Math.round(shortfallSeverity * 100) / 100,
      demand_velocity: Math.round(demandVelocity * 100) / 100,
      lt_penalty: Math.round(ltPenalty * 100) / 100,
      source_lat: clusterMap[winner.node_id]?.lat,
      source_lng: clusterMap[winner.node_id]?.lng,
      dest_lat: clusterMap[sf.node_id]?.lat,
      dest_lng: clusterMap[sf.node_id]?.lng,
      dest_projected_doh_before: Math.round(destDohBefore * 10) / 10,
      dest_projected_doh_after: Math.round(destDohAfter * 10) / 10,
      source_doh_after_transfer: Math.round(srcDohAfter * 10) / 10,
      source_current_stock: srcStock,
      dest_current_stock: stockMap[`${sf.node_id}__${sf.sku}`] ?? 0,
      source_forecast_qty: demandMap[srcKey] ?? 0,
      dest_forecast_qty: demandMap[`${sf.node_id}__${sf.sku}`] ?? 0,
      rejected_sources: rejectedSources,
      engine_trace: engineTrace,
      reasoning: '',
      status: 'pending',
    })

    if (sf.projected_doh < 1) {
      exceptions.push({
        exception_type: 'high_risk_sku', sku: sf.sku, node: sf.node_id,
        description: `Projected DOH < 1.0 (${sf.projected_doh.toFixed(2)}) for ${sf.sku} at ${sf.node_id}`,
        severity: 'critical',
        suggested_action: SUGGESTED_ACTIONS.high_risk_sku,
      })
    }
  })

  const transferPairs = new Set<string>()
  recs.forEach(r => {
    const fwd = `${r.source_node}__${r.dest_node}__${r.sku}`
    const rev = `${r.dest_node}__${r.source_node}__${r.sku}`
    if (transferPairs.has(rev)) {
      exceptions.push({
        exception_type: 'circular_risk', sku: r.sku,
        node: `${r.source_node}->${r.dest_node}`,
        description: `Circular transfer detected for ${r.sku} between ${r.source_node} and ${r.dest_node}`,
        severity: 'medium',
        suggested_action: SUGGESTED_ACTIONS.circular_risk,
      })
    }
    transferPairs.add(fwd)
  })

  recs.sort((a, b) => b.priority_score - a.priority_score)
  const top = recs.slice(0, opts.topN)
  top.forEach((r, i) => { r.rank = i + 1 })

  return { recommendations: top, exceptions }
}
