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
  CoverageRow,
  EffectiveStockTrace,
  FulfillmentResult,
  NetworkTier,
  NodeStateRow,
  NormalizedActual,
  ParsedInputs,
  PlanningInputV2,
  Recommendation,
  SalesFulfillmentResult,
  SourcePresence,
  StockBreakdown,
} from './types'
import {
  availabilityPct,
  classifyBand,
  excessValue,
  normCoverage,
  normUnits,
  projectedDoh,
  riskValue,
  safetyStockUnits,
  shortfallQty,
  ssCoverage,
  surplusQty,
  nationalSufficient as isNationalSufficient,
  orderUpToLevel,
  DEFAULT_REVIEW_FREQ_DAYS,
  SS_FALLBACK_FRACTION,
  EXCESS_NORM_MULTIPLIER,
} from './metrics'
import { buildSkuDimensionLookup } from './planningV2'
import { planAction } from './actionPlanner'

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

function recommendationLeadTimeDays(rec?: Recommendation): number | undefined {
  if (!rec?.dispatch_date || !rec?.arrival_date) return undefined
  const dispatch = new Date(rec.dispatch_date).getTime()
  const arrival = new Date(rec.arrival_date).getTime()
  if (!Number.isFinite(dispatch) || !Number.isFinite(arrival)) return undefined
  return Math.max(1, Math.round((arrival - dispatch) / 86400000))
}

const pct1 = (num: number, den: number) => den > 0 ? Math.round((num / den) * 1000) / 10 : 100

interface WaterfallResult {
  cluster_fulfillment_pct: number
  zonal_fulfillment_pct: number
  per_cluster: FulfillmentResult['per_cluster']
  per_zone: FulfillmentResult['per_zone']
  total_demand: number
}

/**
 * Demand-allocation waterfall (PRD §4.5): for each SKU, same-cluster stock fills cluster demand
 * (cluster + zone fulfilled), then the deep-reserve leftover serves forward residuals within the
 * zone (zone fulfilled only). Pure — works for either forecast demand (projected) or actual
 * demand (post-hoc), depending on the `demandSum` passed in.
 */
function runWaterfall(
  meta: Map<string, NodeMeta>,
  demandSum: Map<string, number>,
  stockMap: Map<string, number>,
): WaterfallResult {
  const skus = new Set<string>()
  demandSum.forEach((_v, k) => skus.add(k.split('__')[1]))
  stockMap.forEach((_v, k) => skus.add(k.split('__')[1]))

  const clusterAgg = new Map<string, { zone: string; demand: number; clusterFilled: number; zoneFilled: number }>()
  const zoneAgg = new Map<string, { demand: number; zoneFilled: number }>()
  const deepClusterByZone = new Map<string, string>()
  meta.forEach(m => { if (m.tier === 'deep' && !deepClusterByZone.has(m.zone)) deepClusterByZone.set(m.zone, m.cluster_id) })

  skus.forEach(sku => {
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
      forwardResiduals.forEach(cid => {
        const share = (residual.get(cid) ?? 0) / totalResidual
        const alloc = Math.min(residual.get(cid) ?? 0, deepLeftover * share)
        const a = clusterAgg.get(cid)!
        a.zoneFilled += alloc
        zoneAgg.get(zone)!.zoneFilled += alloc
      })
    })
  })

  const total_demand = Array.from(zoneAgg.values()).reduce((s, z) => s + z.demand, 0)
  const totalClusterFilled = Array.from(clusterAgg.values()).reduce((s, c) => s + c.clusterFilled, 0)
  const totalZoneFilled = Array.from(zoneAgg.values()).reduce((s, z) => s + z.zoneFilled, 0)

  const per_cluster = Array.from(clusterAgg.entries()).map(([cluster_id, a]) => ({
    cluster_id, zone: a.zone, demand: Math.round(a.demand),
    cluster_filled: Math.round(a.clusterFilled), zone_filled: Math.round(a.zoneFilled),
    cluster_fulfillment_pct: pct1(a.clusterFilled, a.demand),
    zonal_fulfillment_pct: pct1(a.zoneFilled, a.demand),
  }))
  const per_zone = Array.from(zoneAgg.entries()).map(([zone, z]) => ({
    zone, demand: Math.round(z.demand), zone_filled: Math.round(z.zoneFilled),
    zonal_fulfillment_pct: pct1(z.zoneFilled, z.demand),
  }))

  return {
    cluster_fulfillment_pct: pct1(totalClusterFilled, total_demand),
    zonal_fulfillment_pct: pct1(totalZoneFilled, total_demand),
    per_cluster, per_zone, total_demand,
  }
}

/** Map a per-(node,sku) StockBreakdown → the persisted trace (adds the derived effective_stock total). */
function toEffectiveTrace(b?: StockBreakdown): EffectiveStockTrace | undefined {
  if (!b) return undefined
  return { ...b, effective_stock: b.on_hand + b.in_transit + b.scheduled_po_inbound + b.returns }
}

export function computeFulfillment(
  inputs: ParsedInputs,
  planning: PlanningInputV2,
  recommendations: Recommendation[] = [],
  breakdown?: Map<string, StockBreakdown>,
  sourcesPresent?: SourcePresence,
): { fulfillment: FulfillmentResult; nodeStates: NodeStateRow[] } {
  const { meta, derived } = buildNodeMeta(inputs)
  const dimsFor = buildSkuDimensionLookup(planning)
  const econBySku = new Map(planning.sku_economics.map(e => [e.sku, e]))
  const aspBySku = new Map(planning.sku_economics.map(e => [e.sku, e.asp]))
  const DEFAULT_TRANSFER_COST = 8 // inter-cluster default ₹/unit (deep→forward); lane override wins
  const DEFAULT_INTRA_TRANSFER_COST = 4
  const laneCostByKey = new Map(planning.lane_overrides.filter(l => l.cost_per_unit !== undefined).map(l => [`${l.source_node_id}__${l.dest_node_id}`, l.cost_per_unit as number]))
  const recByDestSku = new Map(recommendations.map(r => [`${r.dest_node}__${r.sku}`, r]))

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

  // Remediation inputs (PRD remediation §1/§3): SS days, open-PO qty, national rollup.
  const ssDaysMap = new Map<string, number>()
  planning.safety_stock.forEach(s => ssDaysMap.set(`${s.node_id}__${s.sku}`, s.safety_stock_days))
  // open_po_qty = OPEN-status POs only (the subtracted buy-signal term). scheduled/in_transit POs are
  // already folded into effective stock by buildEffectiveInputs, so summing them here would double-count.
  // received/cancelled/expired are excluded (an expired PO no longer suppresses a fresh order — Step 0c).
  const openPoQtyMap = new Map<string, number>()
  planning.purchase_orders
    .filter(p => p.status === 'open')
    .forEach(p => { const k = `${p.node_id}__${p.sku}`; openPoQtyMap.set(k, (openPoQtyMap.get(k) || 0) + p.qty) })

  // National rollup per SKU: Σ effective stock, Σ norm units, Σ daily demand across nodes.
  const natEff = new Map<string, number>(); const natNorm = new Map<string, number>(); const natDaily = new Map<string, number>()
  allKeys.forEach(k => {
    const [node_id, sku] = k.split('__')
    if (!meta.get(node_id)) return
    const stock = stockMap.get(k) ?? 0
    const avgDaily = (demandSum.get(k) ?? 0) / (demandDays.get(k)?.size || 1)
    const normDoh = normMap.get(k) ?? 0
    natEff.set(sku, (natEff.get(sku) || 0) + stock)
    natNorm.set(sku, (natNorm.get(sku) || 0) + normUnits(normDoh, avgDaily))
    natDaily.set(sku, (natDaily.get(sku) || 0) + avgDaily)
  })

  // ── NodeState rows: non-healthy + review-eligible healthy (PRD volume guard) ──
  const nodeStates: NodeStateRow[] = []
  const zoneTierAcc = new Map<string, { availWeighted: number; weight: number; nodes: Set<string> }>()
  // Coverage rollups (PRD §7.9): stock vs norm (ROP) and vs safety stock. Per-SKU accumulators so
  // a surplus of one SKU never masks another SKU's shortfall when computing the pooled headline.
  const covClusterSku = new Map<string, { stock: number; norm: number; ss: number }>()
  const covZoneSku = new Map<string, { stock: number; norm: number; ss: number }>()
  const covCluster = new Map<string, { zone: string; stock: number; norm: number; ss: number; nodes: Set<string> }>()
  const covZone = new Map<string, { stock: number; norm: number; ss: number; nodes: Set<string> }>()

  allKeys.forEach(k => {
    const [node_id, sku] = k.split('__')
    const m = meta.get(node_id)
    if (!m) return
    const stock = stockMap.get(k) ?? 0 // EFFECTIVE stock — POs + in-transit already folded in
    const avgDaily = (demandSum.get(k) ?? 0) / (demandDays.get(k)?.size || 1)
    const normDoh = normMap.get(k) ?? 0
    const lt = minLtByNode.get(node_id) ?? 1
    const projDoh = projectedDoh(stock, avgDaily, lt)
    const surplus = surplusQty(stock, avgDaily, normDoh)
    const short = shortfallQty(stock, avgDaily, normDoh)
    const avail = availabilityPct(stock, avgDaily, normDoh)
    const normTarget = normUnits(normDoh, avgDaily)
    // Fallback SS = a fraction of norm (not = norm) so a Replenish band exists without safety_stock.csv.
    const ssDays = ssDaysMap.get(k) ?? normDoh * SS_FALLBACK_FRACTION
    const ssUnits = safetyStockUnits(ssDays, avgDaily)
    const band = classifyBand(stock, ssUnits, normTarget, avgDaily)
    const asp = aspBySku.get(sku)

    // Zone×tier availability rollup (norm-weighted).
    if (normTarget > 0) {
      const zk = `${m.zone}__${m.tier}`
      if (!zoneTierAcc.has(zk)) zoneTierAcc.set(zk, { availWeighted: 0, weight: 0, nodes: new Set() })
      const acc = zoneTierAcc.get(zk)!
      acc.availWeighted += avail * normTarget; acc.weight += normTarget; acc.nodes.add(node_id)
    }

    // Coverage accumulation (ALL keys, before the volume guard, so healthy nodes' stock counts).
    const cks = `${m.cluster_id}__${sku}`
    const c1 = covClusterSku.get(cks) || { stock: 0, norm: 0, ss: 0 }
    c1.stock += stock; c1.norm += normTarget; c1.ss += ssUnits; covClusterSku.set(cks, c1)
    const zks = `${m.zone}__${sku}`
    const z1 = covZoneSku.get(zks) || { stock: 0, norm: 0, ss: 0 }
    z1.stock += stock; z1.norm += normTarget; z1.ss += ssUnits; covZoneSku.set(zks, z1)
    const cc = covCluster.get(m.cluster_id) || { zone: m.zone, stock: 0, norm: 0, ss: 0, nodes: new Set<string>() }
    cc.stock += stock; cc.norm += normTarget; cc.ss += ssUnits; cc.nodes.add(node_id); covCluster.set(m.cluster_id, cc)
    const zz = covZone.get(m.zone) || { stock: 0, norm: 0, ss: 0, nodes: new Set<string>() }
    zz.stock += stock; zz.norm += normTarget; zz.ss += ssUnits; zz.nodes.add(node_id); covZone.set(m.zone, zz)

    // Volume guard (PRD §4.3): persist non-healthy always; healthy ONLY if genuinely due for a
    // periodic top-up at the default review cadence (stock below the order-up-to level S). This
    // bounds the persisted set to near-reorder healthy nodes rather than every healthy SKU.
    if (band === 'healthy' && !(avgDaily > 0 && stock < orderUpToLevel(normDoh, DEFAULT_REVIEW_FREQ_DAYS, avgDaily))) return

    const openPoQty = openPoQtyMap.get(k) ?? 0
    const natSuff = isNationalSufficient(natEff.get(sku) ?? 0, natNorm.get(sku) ?? 0)
    const natExcess = (natEff.get(sku) ?? 0) >= EXCESS_NORM_MULTIPLIER * (natNorm.get(sku) ?? 0)
    const linkedTransfer = recByDestSku.get(k)
    const networkSurplus = (natEff.get(sku) ?? 0) - (natNorm.get(sku) ?? 0) > 0
    const viableTransfer = Boolean(linkedTransfer) || networkSurplus
    const ndaily = natDaily.get(sku) ?? 0
    const nationalCoverDays = ndaily > 0 ? (natEff.get(sku) ?? 0) / ndaily : 999
    // §7b-B/C signals: transfer cost (parent-lane override or inter-cluster default), unit margin, vendor LT, transfer LT.
    const econ = econBySku.get(sku)
    const marginRate = econ?.margin_pct !== undefined ? (econ.margin_pct > 1 ? econ.margin_pct / 100 : econ.margin_pct) : 0
    const marginPerUnit = econ?.asp !== undefined ? econ.asp * marginRate : 0
    const linkedTransferLt = recommendationLeadTimeDays(linkedTransfer)
    const transferCostPerUnit = linkedTransfer
      ? (laneCostByKey.get(`${linkedTransfer.source_node}__${linkedTransfer.dest_node}`) ?? (linkedTransfer.transfer_type === 'intra-cluster' ? DEFAULT_INTRA_TRANSFER_COST : DEFAULT_TRANSFER_COST))
      : (laneCostByKey.get(`${m.parent_node_id}__${node_id}`) ?? DEFAULT_TRANSFER_COST)
    const vendorLeadDays = econ?.vendor_lead_days ?? 0
    const transferLt = linkedTransferLt ?? lt
    const action = planAction({
      band, effectiveStock: stock, ssUnits, normUnits: normTarget, normDoh, avgDailyDemand: avgDaily,
      nationalSufficient: natSuff, openPoQty, viableTransfer, reviewFreqDays: DEFAULT_REVIEW_FREQ_DAYS,
      transferCostPerUnit, marginPerUnit, vendorLeadDays, transferLt,
    })
    const dims = dimsFor(sku)
    nodeStates.push({
      node_id, sku,
      node_name: m.node_name, cluster_id: m.cluster_id, zone: m.zone, tier: m.tier, parent_node_id: m.parent_node_id,
      bu: dims.bu, vertical: dims.vertical, category: dims.category, seller_type: dims.seller_type, seller_id: dims.seller_id,
      current_stock: Math.round(stock * 100) / 100,
      effective_stock_breakdown: toEffectiveTrace(breakdown?.get(k)),
      sources_present: sourcesPresent,
      norm_doh: normDoh,
      avg_daily_demand: Math.round(avgDaily * 100) / 100,
      projected_doh: Number.isFinite(projDoh) ? Math.round(projDoh * 100) / 100 : 999,
      surplus_qty: Math.round(surplus * 100) / 100,
      shortfall_qty: Math.round(short * 100) / 100,
      availability_pct: Math.round(avail * 10) / 10,
      asp,
      excess_value: Math.round(excessValue(surplus, asp) * 100) / 100,
      risk_value: Math.round(riskValue(short, asp) * 100) / 100,
      position: band,
      safety_stock_units: Math.round(ssUnits * 100) / 100,
      norm_units: Math.round(normTarget * 100) / 100,
      national_cover_days: Number.isFinite(nationalCoverDays) ? Math.round(nationalCoverDays * 10) / 10 : 999,
      national_sufficient: natSuff,
      national_excess: natExcess,
      open_po_qty: Math.round(openPoQty * 100) / 100,
      recommended_action: action.action,
      action_rationale: action.rationale,
      action_qty: action.qty,
      action_severity: action.severity,
      requires_approval: action.requiresApproval,
      bridge_qty: action.bridgeQty,
      auto_execute_eligible: action.autoEligible,
      viable_transfer: viableTransfer,
      transfer_cost_per_unit: transferCostPerUnit,
      margin_per_unit: Math.round(marginPerUnit * 100) / 100,
      vendor_lead_days: vendorLeadDays,
      transfer_lt: transferLt,
    })
  })

  // ── Fulfillment waterfall (projected, from forecast demand) ───────────────
  const wf = runWaterfall(meta, demandSum, stockMap)

  const zone_tier_availability = Array.from(zoneTierAcc.entries()).map(([zk, acc]) => {
    const [zone, tier] = zk.split('__')
    return { zone, tier: tier as NetworkTier, availability_pct: acc.weight > 0 ? Math.round((acc.availWeighted / acc.weight) * 10) / 10 : 100, node_count: acc.nodes.size }
  })
  // Network availability = norm-weighted average across all zone×tier buckets.
  const availTotals = Array.from(zoneTierAcc.values()).reduce((s, a) => ({ w: s.w + a.weight, x: s.x + a.availWeighted }), { w: 0, x: 0 })
  const networkAvailability = availTotals.w > 0 ? Math.round((availTotals.x / availTotals.w) * 10) / 10 : 100

  // ── Coverage rollups ──────────────────────────────────────────────────────
  // Headline = norm/SS met at a pooling scope: surplus poolable within a cluster (cluster scope)
  // or within a zone (zonal scope), capped per (group, sku) so it can't be masked across SKUs.
  // Zonal ≥ cluster (more pooling), mirroring zonal ≥ cluster fulfillment.
  const pooledCoverage = (m: Map<string, { stock: number; norm: number; ss: number }>, field: 'norm' | 'ss') => {
    let met = 0, tot = 0
    m.forEach(v => { const target = v[field]; if (target > 0) { met += Math.min(v.stock, target); tot += target } })
    return tot > 0 ? Math.round((met / tot) * 1000) / 10 : 100
  }
  const round1 = (n: number) => Math.round(n * 10) / 10
  // Per-group rows cap at SKU level (same as pooledCoverage headline) so over-stock in one SKU
  // cannot inflate the zone/cluster number by masking a shortfall in another SKU.
  const groupCoverage = (
    skuMap: Map<string, { stock: number; norm: number; ss: number }>,
    prefix: string,
    field: 'norm' | 'ss',
  ): number => {
    let met = 0, tot = 0
    skuMap.forEach((v, k) => {
      if (k.startsWith(prefix + '__')) { const target = v[field]; if (target > 0) { met += Math.min(v.stock, target); tot += target } }
    })
    return tot > 0 ? round1((met / tot) * 100) : 100
  }
  const per_zone_coverage: CoverageRow[] = Array.from(covZone.entries()).map(([zone, v]) => ({
    key: zone, zone, stock: Math.round(v.stock), norm_units: Math.round(v.norm), ss_units: Math.round(v.ss),
    norm_coverage_pct: groupCoverage(covZoneSku, zone, 'norm'),
    ss_coverage_pct: groupCoverage(covZoneSku, zone, 'ss'),
    node_count: v.nodes.size,
  }))
  const per_cluster_coverage: CoverageRow[] = Array.from(covCluster.entries()).map(([cluster_id, v]) => ({
    key: cluster_id, zone: v.zone, stock: Math.round(v.stock), norm_units: Math.round(v.norm), ss_units: Math.round(v.ss),
    norm_coverage_pct: groupCoverage(covClusterSku, cluster_id, 'norm'),
    ss_coverage_pct: groupCoverage(covClusterSku, cluster_id, 'ss'),
    node_count: v.nodes.size,
  }))

  return {
    fulfillment: {
      cluster_fulfillment_pct: wf.cluster_fulfillment_pct,
      zonal_fulfillment_pct: wf.zonal_fulfillment_pct,
      availability_pct: networkAvailability,
      per_cluster: wf.per_cluster, per_zone: wf.per_zone, zone_tier_availability,
      zonal_norm_coverage_pct: pooledCoverage(covZoneSku, 'norm'),
      cluster_norm_coverage_pct: pooledCoverage(covClusterSku, 'norm'),
      zonal_ss_coverage_pct: pooledCoverage(covZoneSku, 'ss'),
      cluster_ss_coverage_pct: pooledCoverage(covClusterSku, 'ss'),
      per_zone_coverage, per_cluster_coverage,
      hierarchy_derived: derived,
    },
    nodeStates,
  }
}

/**
 * Post-hoc Sales Fulfillment (PRD §8.1) — runs the same zone/cluster waterfall over REALIZED
 * (actual) demand instead of forecast. Answers: "of the demand that actually occurred, how much
 * was served from the same cluster / same zone?" Returns zeroed result when actuals is empty.
 */
export function computeSalesFulfillment(
  inputs: ParsedInputs,
  actuals: NormalizedActual[],
): SalesFulfillmentResult {
  const empty: SalesFulfillmentResult = { cluster_fulfillment_pct: 0, zonal_fulfillment_pct: 0, per_cluster: [], per_zone: [], total_actual_demand: 0 }
  if (!actuals || actuals.length === 0) return empty
  const { meta } = buildNodeMeta(inputs)
  const stockMap = new Map<string, number>()
  inputs.inventory.forEach(inv => stockMap.set(`${inv.node_id}__${inv.sku}`, Number(inv.current_stock || 0)))
  const demandSum = new Map<string, number>()
  actuals.forEach(a => { const k = `${a.node_id}__${a.sku}`; demandSum.set(k, (demandSum.get(k) || 0) + a.actual_qty) })

  const wf = runWaterfall(meta, demandSum, stockMap)
  return {
    cluster_fulfillment_pct: wf.cluster_fulfillment_pct,
    zonal_fulfillment_pct: wf.zonal_fulfillment_pct,
    per_cluster: wf.per_cluster,
    per_zone: wf.per_zone,
    total_actual_demand: Math.round(wf.total_demand),
  }
}
