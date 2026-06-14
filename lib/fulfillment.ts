/**
 * Fulfillment simulation (PRD §4.5) + NodeState snapshot builder (PRD §4.3).
 *
 * Cluster/Zonal Fulfillment via a demand-allocation waterfall over post-pipeline effective stock:
 *   1. same-cluster stock → cluster demand   = cluster-fulfilled (and zone-fulfilled)
 *   2. residual → parent deep reserve (same zone) leftover = zone-fulfilled only
 *   3. residual beyond zone                    = neither
 *
 * Pure, deterministic, no LLM. All metric math comes from lib/metrics.ts (PRD §7.9).
 */

import type {
  FulfillmentResult,
  NetworkTier,
  NodeStateRow,
  ParsedInputs,
  PlanningInputV2,
} from './types'
import {
  availabilityPct,
  classifyPosition,
  excessValue,
  normUnits,
  projectedDoh,
  riskValue,
  shortfallQty,
  surplusQty,
} from './metrics'
import { buildSkuDimensionLookup } from './planningV2'

interface NodeMeta {
  node_id: string
  node_name: string
  cluster_id: string
  zone: string
  tier: NetworkTier
  parent_node_id?: string
}

function buildNodeMeta(inputs: ParsedInputs): { meta: Map<string, NodeMeta>; derived: boolean } {
  const meta = new Map<string, NodeMeta>()
  let derived = false

  // First pass: explicit fields where present.
  inputs.clusters.forEach(c => {
    const explicitTier = (c.tier || '').trim().toLowerCase()
    const tier: NetworkTier = explicitTier === 'deep' || explicitTier === 'forward'
      ? (explicitTier as NetworkTier)
      : (() => { derived = true; return (c.node_type || '').toLowerCase().includes('distribution') ? 'deep' : 'forward' })()
    const zone = (c.zone || '').trim() || (() => { derived = true; return c.cluster_id || 'Unzoned' })()
    meta.set(c.node_id, {
      node_id: c.node_id,
      node_name: c.node_name || c.node_id,
      cluster_id: c.cluster_id || c.node_id,
      zone,
      tier,
      parent_node_id: (c.parent_node_id || '').trim() || undefined,
    })
  })

  // Second pass: derive missing parents for forward nodes → a deep node in the same zone.
  const deepByZone = new Map<string, string>()
  meta.forEach(m => { if (m.tier === 'deep' && !deepByZone.has(m.zone)) deepByZone.set(m.zone, m.node_id) })
  meta.forEach(m => {
    if (m.tier === 'forward' && !m.parent_node_id) {
      const parent = deepByZone.get(m.zone)
      if (parent) { m.parent_node_id = parent; derived = true }
    }
  })

  return { meta, derived }
}

export function computeFulfillment(
  inputs: ParsedInputs,
  planning: PlanningInputV2,
): { fulfillment: FulfillmentResult; nodeStates: NodeStateRow[] } {
  const { meta, derived } = buildNodeMeta(inputs)
  const dimsFor = buildSkuDimensionLookup(planning)
  const aspBySku = new Map(planning.sku_economics.map(e => [e.sku, e.asp]))

  // ── stock, demand, norm, min lead-time ───────────────────────────────────
  const stockMap = new Map<string, number>()
  inputs.inventory.forEach(inv => stockMap.set(`${inv.node_id}__${inv.sku}`, Number(inv.current_stock || 0)))

  const demandSum = new Map<string, number>()
  const demandDays = new Map<string, Set<string>>()
  inputs.forecast.forEach(f => {
    const k = `${f.node_id}__${f.sku}`
    demandSum.set(k, (demandSum.get(k) || 0) + Number(f.forecast_qty || 0))
    if (!demandDays.has(k)) demandDays.set(k, new Set())
    demandDays.get(k)!.add(f.date)
  })

  const normMap = new Map<string, number>()
  inputs.norms.forEach(n => normMap.set(`${n.node_id}__${n.sku}`, Number(n.min_doh || 0)))

  const minLtByNode = new Map<string, number>()
  inputs.leadTimes.forEach(lt => {
    const v = Math.max(1, Number(lt.lead_time_days || 1))
    const cur = minLtByNode.get(lt.dest_node_id)
    if (cur === undefined || v < cur) minLtByNode.set(lt.dest_node_id, v)
  })

  // All (node, sku) keys that have either stock or demand.
  const allKeys = new Set<string>(Array.from(stockMap.keys()).concat(Array.from(demandSum.keys())))

  // ── NodeState rows (non-healthy only persisted; PRD §4.3 volume guard) ────
  const nodeStates: NodeStateRow[] = []
  // Availability accumulation for the zone×tier heatmap (demand/norm-weighted).
  const zoneTierAcc = new Map<string, { availWeighted: number; weight: number; nodes: Set<string> }>()

  allKeys.forEach(k => {
    const [node_id, sku] = k.split('__')
    const m = meta.get(node_id)
    if (!m) return
    const stock = stockMap.get(k) ?? 0
    const totalDemand = demandSum.get(k) ?? 0
    const days = demandDays.get(k)?.size || 1
    const avgDaily = totalDemand / days
    const normDoh = normMap.get(k) ?? 0
    const lt = minLtByNode.get(node_id) ?? 1
    const projDoh = projectedDoh(stock, avgDaily, lt)
    const surplus = surplusQty(stock, avgDaily, normDoh)
    const short = shortfallQty(stock, avgDaily, normDoh)
    const avail = availabilityPct(stock, avgDaily, normDoh)
    const position = classifyPosition(stock, avgDaily, normDoh)
    const asp = aspBySku.get(sku)

    // Zone×tier availability rollup (weight by norm target units; skip undefined demand/norm).
    const w = normUnits(normDoh, avgDaily)
    if (w > 0) {
      const zk = `${m.zone}__${m.tier}`
      if (!zoneTierAcc.has(zk)) zoneTierAcc.set(zk, { availWeighted: 0, weight: 0, nodes: new Set() })
      const acc = zoneTierAcc.get(zk)!
      acc.availWeighted += avail * w
      acc.weight += w
      acc.nodes.add(node_id)
    }

    if (position === 'healthy') return
    const dims = dimsFor(sku)
    nodeStates.push({
      node_id, sku,
      node_name: m.node_name,
      cluster_id: m.cluster_id,
      zone: m.zone,
      tier: m.tier,
      parent_node_id: m.parent_node_id,
      bu: dims.bu, vertical: dims.vertical, category: dims.category,
      seller_type: dims.seller_type, seller_id: dims.seller_id,
      current_stock: stock,
      norm_doh: normDoh,
      avg_daily_demand: Math.round(avgDaily * 100) / 100,
      projected_doh: Number.isFinite(projDoh) ? Math.round(projDoh * 100) / 100 : 999,
      surplus_qty: Math.round(surplus * 100) / 100,
      shortfall_qty: Math.round(short * 100) / 100,
      availability_pct: Math.round(avail * 10) / 10,
      asp,
      excess_value: Math.round(excessValue(surplus, asp) * 100) / 100,
      risk_value: Math.round(riskValue(short, asp) * 100) / 100,
      position,
    })
  })

  // ── Fulfillment waterfall (per SKU, conserving stock; then aggregate) ─────
  // cluster → { zone, demand, stock }
  const skus = new Set<string>()
  allKeys.forEach(k => skus.add(k.split('__')[1]))

  const clusterAgg = new Map<string, { zone: string; demand: number; clusterFilled: number; zoneFilled: number }>()
  const zoneAgg = new Map<string, { demand: number; zoneFilled: number }>()
  // Which cluster is the deep reserve's home cluster, per zone.
  const deepClusterByZone = new Map<string, string>()
  meta.forEach(m => { if (m.tier === 'deep' && !deepClusterByZone.has(m.zone)) deepClusterByZone.set(m.zone, m.cluster_id) })

  skus.forEach(sku => {
    // demand & stock per cluster for this sku
    const cDemand = new Map<string, number>()
    const cStock = new Map<string, number>()
    const cZone = new Map<string, string>()
    meta.forEach(m => {
      const k = `${m.node_id}__${sku}`
      const d = demandSum.get(k) ?? 0
      const s = stockMap.get(k) ?? 0
      if (d === 0 && s === 0) return
      cDemand.set(m.cluster_id, (cDemand.get(m.cluster_id) || 0) + d)
      cStock.set(m.cluster_id, (cStock.get(m.cluster_id) || 0) + s)
      cZone.set(m.cluster_id, m.zone)
    })

    // Step 1: same-cluster fill.
    const residual = new Map<string, number>()
    cDemand.forEach((demand, cid) => {
      const stock = cStock.get(cid) ?? 0
      const filled = Math.min(demand, stock)
      residual.set(cid, demand - filled)
      const zone = cZone.get(cid) || 'Unzoned'
      const a = clusterAgg.get(cid) || { zone, demand: 0, clusterFilled: 0, zoneFilled: 0 }
      a.demand += demand; a.clusterFilled += filled; a.zoneFilled += filled
      clusterAgg.set(cid, a)
      const za = zoneAgg.get(zone) || { demand: 0, zoneFilled: 0 }
      za.demand += demand; za.zoneFilled += filled
      zoneAgg.set(zone, za)
    })

    // Step 2: deep-reserve leftover serves forward residuals within the same zone.
    const byZone = new Map<string, string[]>()
    cZone.forEach((zone, cid) => { if (!byZone.has(zone)) byZone.set(zone, []); byZone.get(zone)!.push(cid) })
    byZone.forEach((clusterIds, zone) => {
      const deepCid = deepClusterByZone.get(zone)
      if (!deepCid) return
      const deepLeftover = Math.max(0, (cStock.get(deepCid) ?? 0) - (cDemand.get(deepCid) ?? 0))
      if (deepLeftover <= 0) return
      const forwardResiduals = clusterIds.filter(cid => cid !== deepCid && (residual.get(cid) ?? 0) > 0)
      const totalResidual = forwardResiduals.reduce((s, cid) => s + (residual.get(cid) ?? 0), 0)
      if (totalResidual <= 0) return
      // Proportional allocation of leftover across forward residuals (deterministic).
      forwardResiduals.forEach(cid => {
        const share = (residual.get(cid) ?? 0) / totalResidual
        const alloc = Math.min(residual.get(cid) ?? 0, deepLeftover * share)
        const a = clusterAgg.get(cid)!
        a.zoneFilled += alloc
        zoneAgg.get(zone)!.zoneFilled += alloc
      })
    })
  })

  const totalDemand = Array.from(zoneAgg.values()).reduce((s, z) => s + z.demand, 0)
  const totalClusterFilled = Array.from(clusterAgg.values()).reduce((s, c) => s + c.clusterFilled, 0)
  const totalZoneFilled = Array.from(zoneAgg.values()).reduce((s, z) => s + z.zoneFilled, 0)
  const pct = (num: number, den: number) => den > 0 ? Math.round((num / den) * 1000) / 10 : 100

  const per_cluster = Array.from(clusterAgg.entries()).map(([cluster_id, a]) => ({
    cluster_id, zone: a.zone, demand: Math.round(a.demand),
    cluster_filled: Math.round(a.clusterFilled), zone_filled: Math.round(a.zoneFilled),
    cluster_fulfillment_pct: pct(a.clusterFilled, a.demand),
    zonal_fulfillment_pct: pct(a.zoneFilled, a.demand),
  }))
  const per_zone = Array.from(zoneAgg.entries()).map(([zone, z]) => ({
    zone, demand: Math.round(z.demand), zone_filled: Math.round(z.zoneFilled),
    zonal_fulfillment_pct: pct(z.zoneFilled, z.demand),
  }))
  const zone_tier_availability = Array.from(zoneTierAcc.entries()).map(([zk, acc]) => {
    const [zone, tier] = zk.split('__')
    return { zone, tier: tier as NetworkTier, availability_pct: acc.weight > 0 ? Math.round((acc.availWeighted / acc.weight) * 10) / 10 : 100, node_count: acc.nodes.size }
  })
  // Network availability = norm-weighted average across all zone×tier buckets.
  const availTotals = Array.from(zoneTierAcc.values()).reduce((s, a) => ({ w: s.w + a.weight, x: s.x + a.availWeighted }), { w: 0, x: 0 })
  const networkAvailability = availTotals.w > 0 ? Math.round((availTotals.x / availTotals.w) * 10) / 10 : 100

  return {
    fulfillment: {
      cluster_fulfillment_pct: pct(totalClusterFilled, totalDemand),
      zonal_fulfillment_pct: pct(totalZoneFilled, totalDemand),
      availability_pct: networkAvailability,
      per_cluster, per_zone, zone_tier_availability,
      hierarchy_derived: derived,
    },
    nodeStates,
  }
}
