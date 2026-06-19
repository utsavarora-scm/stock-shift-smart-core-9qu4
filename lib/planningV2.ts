import type {
  AdvancedRawInputs,
  AdjustmentScopeType,
  CandidateActionType,
  CategoryMixConstraintRow,
  InTransitTransferRow,
  InputManifest,
  LaneOverrideRow,
  NormalizedAdjustmentAssumption,
  NormalizedCategoryMixConstraint,
  NormalizedInTransitTransfer,
  NormalizedLaneOverride,
  NormalizedPurchaseOrder,
  NormalizedSkuEconomics,
  NormalizedSkuMaster,
  NormalizedSafetyStock,
  NormalizedActual,
  ActualsRow,
  SafetyStockRow,
  PurchaseOrderRow,
  PurchaseOrderStatus,
  NormalizedWarehouseCapacity,
  ParsedInputs,
  PlanningInputV2,
  RebalanceException,
  Recommendation,
  RecommendationCandidate,
  StockBreakdown,
  SkuDimensions,
  SkuEconomicsRow,
  SkuMasterRow,
  DataQualityFlag,
  ValidationIssue,
  WarehouseCapacityRow,
} from './types'

import { buildDecisionBrief } from './decisionBrief'

const OPEN_STATUSES = new Set(['', 'open', 'scheduled', 'confirmed', 'in_transit', 'released'])
/** PO statuses that count as confirmed inbound → folded into effective stock (NOT 'open'). */
const PO_EFFECTIVE_INBOUND_STATUSES = new Set<PurchaseOrderStatus>(['scheduled', 'in_transit'])
/** PO statuses eligible to be expedited (supply not yet arrived). */
const PO_EXPEDITE_STATUSES = new Set<PurchaseOrderStatus>(['open', 'scheduled'])
const DEFAULT_INTRA_COST = 4
const DEFAULT_INTER_COST = 8

function blankToUndefined(value: unknown): string | undefined {
  const s = String(value ?? '').trim()
  return s === '' ? undefined : s
}

function parseNumber(value: unknown): number | undefined {
  const s = blankToUndefined(value)
  if (s === undefined) return undefined
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

function parseBool(value: unknown): boolean | undefined {
  const s = blankToUndefined(value)?.toLowerCase()
  if (s === undefined) return undefined
  if (['true', 'yes', 'y', '1'].includes(s)) return true
  if (['false', 'no', 'n', '0'].includes(s)) return false
  return undefined
}

function normalizeDate(value: unknown): string | undefined {
  const s = blankToUndefined(value)
  if (!s) return undefined
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().split('T')[0]
}

function issue(level: ValidationIssue['level'], file: string, message: string, row?: number, field?: string): ValidationIssue {
  return { level, file, row, field, message }
}

function deriveScope(row: { node_id?: string; sku?: string; category?: string; scope_type?: string }): AdjustmentScopeType {
  const explicit = blankToUndefined(row.scope_type)?.toLowerCase() as AdjustmentScopeType | undefined
  if (explicit && ['global', 'node', 'sku', 'category', 'node_sku', 'node_category'].includes(explicit)) return explicit
  if (row.node_id && row.sku) return 'node_sku'
  if (row.node_id && row.category) return 'node_category'
  if (row.sku) return 'sku'
  if (row.category) return 'category'
  if (row.node_id) return 'node'
  return 'global'
}

function hashString(input: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export function stableUid(prefix: string, parts: Array<string | number | undefined | null>): string {
  return `${prefix}_${hashString(parts.map(p => String(p ?? '')).join('|'))}`
}

/**
 * Map a raw status string → canonical PurchaseOrderStatus. Returns undefined for blank or
 * unrecognized input so the caller can REJECT the row (status is required; no silent default).
 */
function normalizePoStatus(raw: unknown): PurchaseOrderStatus | undefined {
  const s = blankToUndefined(raw)?.toLowerCase()
  if (s === undefined) return undefined
  if (s === 'open' || s === 'created') return 'open'
  if (s === 'scheduled') return 'scheduled'
  if (s === 'in_transit' || s === 'in-transit' || s === 'intransit') return 'in_transit'
  if (s === 'received' || s === 'closed' || s === 'completed') return 'received'
  if (s === 'cancelled' || s === 'canceled') return 'cancelled'
  if (s === 'expired') return 'expired'
  return undefined
}

/**
 * Unified PO ledger normalizer (replaces normalizeScheduledPos + normalizeOpenPos).
 * RETAINS every status — including received/cancelled/expired — so the ledger stays complete for
 * analytics; status-based filtering happens at CONSUMPTION (effective-stock fold, open_po_qty,
 * recommendations), never at ingest. appointment_date is optional (open POs may lack one).
 * Blank/unrecognized status rejects the row.
 *
 * Auto-expiry (Step 0c): an OPEN PO whose expiry_date is strictly before `asOf` (the run date) is
 * normalized to 'expired' — it stops being a credible supply signal, exactly like 'cancelled'.
 * scheduled/in_transit/received are NEVER auto-expired (supply already moving/arrived); an explicit
 * 'expired' status is accepted and retained.
 */
function normalizePurchaseOrders(rows: PurchaseOrderRow[] = [], issues: ValidationIssue[], prov?: { uploaded_at?: string; edited_by?: string }, asOf?: string): NormalizedPurchaseOrder[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const qty = parseNumber(row.qty)
    const missing = ['po_id', 'node_id', 'sku'].filter(k => !blankToUndefined((row as any)[k]))
    if (missing.length > 0 || qty === undefined) {
      issues.push(issue('error', 'purchase_orders.csv', `Row skipped. Missing or invalid required fields: ${missing.concat(qty === undefined ? ['qty'] : []).join(', ')}`, r))
      return []
    }
    let status = normalizePoStatus(row.status)
    if (status === undefined) {
      issues.push(issue('error', 'purchase_orders.csv', `Row skipped. status is required and must be one of open/scheduled/in_transit/received/cancelled/expired (got "${blankToUndefined(row.status) ?? ''}").`, r, 'status'))
      return []
    }
    const expiryDate = normalizeDate(row.expiry_date)
    // Auto-expire only OPEN POs that are strictly past their expiry vs the run date.
    if (status === 'open' && expiryDate && asOf && expiryDate < asOf) {
      status = 'expired'
      issues.push(issue('insight', 'purchase_orders.csv', `PO ${row.po_id} expired (expiry_date ${expiryDate} < run date ${asOf}); excluded from planning, retained for analytics.`, r, 'expiry_date'))
    }
    const expediteEligible = parseBool(row.expedite_eligible) ?? false
    const expediteLeadDays = parseNumber(row.expedite_lead_days)
    const expediteCost = parseNumber(row.expedite_cost_per_unit)
    if (expediteEligible && expediteLeadDays === undefined) {
      issues.push(issue('insight', 'purchase_orders.csv', `PO ${row.po_id} is expedite eligible but expedite_lead_days is blank; expedite alternative disabled.`, r, 'expedite_lead_days'))
    }
    if (expediteEligible && expediteLeadDays !== undefined && expediteCost === undefined) {
      issues.push(issue('warning', 'purchase_orders.csv', `PO ${row.po_id} expedite cost is blank; net benefit will be unavailable for that expedite option.`, r, 'expedite_cost_per_unit'))
    }
    return [{
      po_id: row.po_id.trim(),
      node_id: row.node_id.trim(),
      sku: row.sku.trim(),
      qty,
      status,
      vendor_id: blankToUndefined(row.vendor_id),
      raised_date: normalizeDate(row.raised_date),
      appointment_date: normalizeDate(row.appointment_date),
      expiry_date: expiryDate,
      expedite_eligible: expediteEligible,
      expedite_lead_days: expediteLeadDays,
      expedite_cost_per_unit: expediteCost,
      _prov: { source_file: 'purchase_orders.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by },
    }]
  })
}

function normalizeInTransit(rows: InTransitTransferRow[] = [], issues: ValidationIssue[], matchedPlanLineUids: Set<string>, prov?: { uploaded_at?: string; edited_by?: string }): NormalizedInTransitTransfer[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const qty = parseNumber(row.qty)
    const date = normalizeDate(row.expected_arrival_date)
    const missing = ['transfer_id', 'dest_node_id', 'sku'].filter(k => !blankToUndefined((row as any)[k]))
    if (missing.length > 0 || qty === undefined || !date) {
      issues.push(issue('error', 'in_transit_transfers.csv', `Row skipped. Missing or invalid required fields: ${missing.concat(qty === undefined ? ['qty'] : [], !date ? ['expected_arrival_date'] : []).join(', ')}`, r))
      return []
    }
    const linked = blankToUndefined(row.linked_plan_line_uid)
    let linkStatus: NormalizedInTransitTransfer['link_status'] = 'unlinked'
    if (linked) {
      linkStatus = matchedPlanLineUids.has(linked) ? 'matched' : 'unmatched'
      if (linkStatus === 'unmatched') {
        issues.push(issue('insight', 'in_transit_transfers.csv', `linked_plan_line_uid ${linked} did not match any optimized plan line; transfer still counts as inbound supply.`, r, 'linked_plan_line_uid'))
      }
    }
    return [{
      transfer_id: row.transfer_id.trim(),
      source_node_id: blankToUndefined(row.source_node_id),
      dest_node_id: row.dest_node_id.trim(),
      sku: row.sku.trim(),
      qty,
      expected_arrival_date: date,
      status: blankToUndefined(row.status)?.toLowerCase() || 'in_transit',
      linked_plan_line_uid: linked,
      link_status: linkStatus,
      _prov: { source_file: 'in_transit_transfers.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by },
    }]
  })
}

function normalizeAdjustments(rows: any[] = [], issues: ValidationIssue[], prov?: { uploaded_at?: string; edited_by?: string }): NormalizedAdjustmentAssumption[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const normalized: NormalizedAdjustmentAssumption = {
      scope_type: deriveScope(row),
      node_id: blankToUndefined(row.node_id),
      sku: blankToUndefined(row.sku),
      category: blankToUndefined(row.category),
      return_pct: parseNumber(row.return_pct),
      cancellation_pct: parseNumber(row.cancellation_pct),
      return_qty: parseNumber(row.return_qty),
      cancellation_qty: parseNumber(row.cancellation_qty),
      start_date: normalizeDate(row.start_date),
      end_date: normalizeDate(row.end_date),
      _prov: { source_file: 'adjustment_assumptions.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by },
    }
    const hasAdjustment =
      normalized.return_pct !== undefined ||
      normalized.cancellation_pct !== undefined ||
      normalized.return_qty !== undefined ||
      normalized.cancellation_qty !== undefined
    if (!hasAdjustment) {
      issues.push(issue('error', 'adjustment_assumptions.csv', 'Row skipped. At least one return/cancellation pct or qty is required.', r))
      return []
    }
    if (normalized.return_pct !== undefined && normalized.return_qty !== undefined) {
      issues.push(issue('warning', 'adjustment_assumptions.csv', 'return_qty overrides return_pct for this row.', r, 'return_pct'))
    }
    if (normalized.cancellation_pct !== undefined && normalized.cancellation_qty !== undefined) {
      issues.push(issue('warning', 'adjustment_assumptions.csv', 'cancellation_qty overrides cancellation_pct for this row.', r, 'cancellation_pct'))
    }
    return [normalized]
  })
}

function normalizeEconomics(rows: SkuEconomicsRow[] = [], issues: ValidationIssue[], prov?: { uploaded_at?: string; edited_by?: string }): NormalizedSkuEconomics[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    if (!blankToUndefined(row.sku)) {
      issues.push(issue('error', 'sku_economics.csv', 'Row skipped. sku is required.', r, 'sku'))
      return []
    }
    const packSize = parseNumber(row.pack_size)
    const moq = parseNumber(row.moq)
    const asp = parseNumber(row.asp)
    const margin = parseNumber(row.margin_pct)
    if (asp === undefined) issues.push(issue('insight', 'sku_economics.csv', `SKU ${row.sku} is missing asp; GMV protected will be unavailable.`, r, 'asp'))
    if (margin === undefined) issues.push(issue('insight', 'sku_economics.csv', `SKU ${row.sku} is missing margin_pct; net benefit will be unavailable.`, r, 'margin_pct'))
    return [{
      sku: row.sku.trim(),
      category: blankToUndefined(row.category),
      asp,
      margin_pct: margin,
      pack_size: packSize && packSize > 0 ? packSize : 1,
      moq: moq && moq > 0 ? moq : 0,
      vendor_id: blankToUndefined(row.vendor_id),
      vendor_lead_days: parseNumber(row.vendor_lead_days),
      vendor_cost_per_unit: parseNumber(row.vendor_cost_per_unit),
      _prov: { source_file: 'sku_economics.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by },
    }]
  })
}

function normalizeSkuMaster(rows: SkuMasterRow[] = [], issues: ValidationIssue[], prov?: { uploaded_at?: string; edited_by?: string }): NormalizedSkuMaster[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    if (!blankToUndefined(row.sku)) {
      issues.push(issue('error', 'sku_master.csv', 'Row skipped. sku is required.', r, 'sku'))
      return []
    }
    return [{
      sku: row.sku.trim(),
      bu: blankToUndefined(row.bu),
      vertical: blankToUndefined(row.vertical),
      category: blankToUndefined(row.category),
      seller_type: blankToUndefined(row.seller_type),
      seller_id: blankToUndefined(row.seller_id),
      brand: blankToUndefined(row.brand),
      description: blankToUndefined(row.description),
      _prov: { source_file: 'sku_master.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by },
    }]
  })
}

function normalizeSafetyStock(rows: SafetyStockRow[] = [], issues: ValidationIssue[], prov?: { uploaded_at?: string; edited_by?: string }): NormalizedSafetyStock[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const days = parseNumber(row.safety_stock_days)
    if (!blankToUndefined(row.node_id) || !blankToUndefined(row.sku) || days === undefined) {
      issues.push(issue('error', 'safety_stock.csv', 'Row skipped. node_id, sku, and safety_stock_days are required.', r))
      return []
    }
    return [{ node_id: row.node_id.trim(), sku: row.sku.trim(), safety_stock_days: days, _prov: { source_file: 'safety_stock.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by } }]
  })
}

function normalizeActuals(rows: ActualsRow[] = [], issues: ValidationIssue[], prov?: { uploaded_at?: string; edited_by?: string }): NormalizedActual[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const qty = parseNumber(row.actual_qty)
    const date = normalizeDate(row.date)
    if (!blankToUndefined(row.node_id) || !blankToUndefined(row.sku) || !date || qty === undefined) {
      issues.push(issue('error', 'actuals.csv', 'Row skipped. node_id, sku, date, and a numeric actual_qty are required.', r))
      return []
    }
    return [{ node_id: row.node_id.trim(), sku: row.sku.trim(), date, actual_qty: qty, _prov: { source_file: 'actuals.csv', row: r, uploaded_at: prov?.uploaded_at, edited_by: prov?.edited_by } }]
  })
}

function normalizeCapacity(rows: WarehouseCapacityRow[] = [], issues: ValidationIssue[]): NormalizedWarehouseCapacity[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const date = normalizeDate(row.date)
    const outbound = parseNumber(row.outbound_capacity_units)
    const inbound = parseNumber(row.inbound_capacity_units)
    if (!blankToUndefined(row.node_id) || !date || (outbound === undefined && inbound === undefined)) {
      issues.push(issue('error', 'warehouse_capacity.csv', 'Row skipped. node_id, date, and at least one capacity value are required.', r))
      return []
    }
    return [{ node_id: row.node_id.trim(), date, outbound_capacity_units: outbound, inbound_capacity_units: inbound }]
  })
}

function normalizeMix(rows: CategoryMixConstraintRow[] = [], issues: ValidationIssue[]): NormalizedCategoryMixConstraint[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const periodType = blankToUndefined(row.period_type)?.toLowerCase()
    const direction = blankToUndefined(row.direction)?.toLowerCase()
    const minPct = parseNumber(row.min_pct)
    const maxPct = parseNumber(row.max_pct)
    const maxUnits = parseNumber(row.max_units)
    if (!blankToUndefined(row.node_id) || !blankToUndefined(row.category) || !normalizeDate(row.period_start) || !['daily', 'weekly'].includes(periodType || '') || !['outbound', 'inbound', 'both'].includes(direction || '') || (minPct === undefined && maxPct === undefined && maxUnits === undefined)) {
      issues.push(issue('error', 'category_mix_constraints.csv', 'Row skipped. node_id, period_type, period_start, category, direction, and one constraint are required.', r))
      return []
    }
    return [{
      node_id: row.node_id.trim(),
      period_type: periodType as 'daily' | 'weekly',
      period_start: normalizeDate(row.period_start)!,
      category: row.category.trim(),
      direction: direction as 'outbound' | 'inbound' | 'both',
      min_pct: minPct,
      max_pct: maxPct,
      max_units: maxUnits,
    }]
  })
}

function normalizeLaneOverrides(rows: LaneOverrideRow[] = [], issues: ValidationIssue[]): NormalizedLaneOverride[] {
  return rows.flatMap((row, idx) => {
    const r = idx + 2
    const cost = parseNumber(row.cost_per_unit)
    const cap = parseNumber(row.lane_capacity_units)
    const closed = parseBool(row.is_closed)
    const lt = parseNumber(row.lead_time_days_override)
    if (!blankToUndefined(row.source_node_id) || !blankToUndefined(row.dest_node_id) || (cost === undefined && cap === undefined && closed === undefined && lt === undefined)) {
      issues.push(issue('error', 'lane_overrides.csv', 'Row skipped. source_node_id, dest_node_id, and at least one override are required.', r))
      return []
    }
    return [{
      source_node_id: row.source_node_id.trim(),
      dest_node_id: row.dest_node_id.trim(),
      cost_per_unit: cost,
      lane_capacity_units: cap,
      is_closed: closed,
      lead_time_days_override: lt,
    }]
  })
}

export function normalizeAdvancedInputs(raw: AdvancedRawInputs = {}, matchedPlanLineUids: Set<string> = new Set(), manifest?: InputManifest, asOf?: string): PlanningInputV2 {
  const validation_issues: ValidationIssue[] = []
  const fp = (name: string) => manifest?.files[name]
  // Run date for PO auto-expiry — normalized to YYYY-MM-DD so it compares against expiry_date (Step 0c).
  const runDate = normalizeDate(asOf)
  return {
    purchase_orders: normalizePurchaseOrders(raw.purchase_orders, validation_issues, fp('purchase_orders.csv'), runDate),
    in_transit_transfers: normalizeInTransit(raw.in_transit_transfers, validation_issues, matchedPlanLineUids, fp('in_transit_transfers.csv')),
    adjustment_assumptions: normalizeAdjustments(raw.adjustment_assumptions, validation_issues, fp('adjustment_assumptions.csv')),
    sku_economics: normalizeEconomics(raw.sku_economics, validation_issues, fp('sku_economics.csv')),
    warehouse_capacity: normalizeCapacity(raw.warehouse_capacity, validation_issues),
    category_mix_constraints: normalizeMix(raw.category_mix_constraints, validation_issues),
    lane_overrides: normalizeLaneOverrides(raw.lane_overrides, validation_issues),
    sku_master: normalizeSkuMaster(raw.sku_master, validation_issues, fp('sku_master.csv')),
    safety_stock: normalizeSafetyStock(raw.safety_stock, validation_issues, fp('safety_stock.csv')),
    actuals: normalizeActuals(raw.actuals, validation_issues, fp('actuals.csv')),
    data_quality_flags: [],
    validation_issues,
  }
}

/**
 * Resolve SKU dimensions for denormalization (PRD §4.4). SKU Master is canonical;
 * category falls back to sku_economics. A SKU absent from both reads as "Unmapped".
 */
export function buildSkuDimensionLookup(planning: PlanningInputV2): (sku: string) => SkuDimensions {
  const masterBySku = new Map(planning.sku_master.map(m => [m.sku, m]))
  const economicsBySku = new Map(planning.sku_economics.map(e => [e.sku, e]))
  return (sku: string): SkuDimensions => {
    const m = masterBySku.get(sku)
    const e = economicsBySku.get(sku)
    const inMaster = !!m
    return {
      bu: m?.bu ?? (inMaster ? undefined : 'Unmapped'),
      vertical: m?.vertical ?? (inMaster ? undefined : 'Unmapped'),
      category: m?.category ?? e?.category ?? (inMaster ? undefined : 'Unmapped'),
      seller_type: m?.seller_type ?? (inMaster ? undefined : 'Unmapped'),
      seller_id: m?.seller_id ?? (inMaster ? undefined : 'Unmapped'),
    }
  }
}

/**
 * Detect censored-demand / missing-SOH signatures from the snapshot (PRD §7.3, Phase 0).
 * With single-snapshot inputs we can only flag what the snapshot reveals; full reconstruction
 * is gated on time-series history (PRD §8.8). Flagged SKU-nodes are excluded from rate trust
 * and hard-cap recommendation confidence — never silently zeroed.
 */
export function detectDataQualityFlags(inputs: ParsedInputs): DataQualityFlag[] {
  const flags: DataQualityFlag[] = []
  const stockMap = new Map<string, number>()
  inputs.inventory.forEach(inv => stockMap.set(key(inv.node_id, inv.sku), Number(inv.current_stock || 0)))

  const demandByKey = new Map<string, number>()
  inputs.forecast.forEach(f => {
    const k = key(f.node_id, f.sku)
    demandByKey.set(k, (demandByKey.get(k) || 0) + Number(f.forecast_qty || 0))
  })

  const seen = new Set<string>()
  demandByKey.forEach((demand, k) => {
    seen.add(k)
    const [node_id, sku] = k.split('__')
    const hasStockRow = stockMap.has(k)
    const stock = stockMap.get(k) ?? 0
    if (!hasStockRow) {
      flags.push({ flag_type: 'missing_soh_window', node_id, sku, detail: 'Forecast present but no inventory row — stock-on-hand unknown; demand signal may be censored.' })
    } else if (stock <= 0 && demand > 0) {
      flags.push({ flag_type: 'lost_sales_suspected', node_id, sku, detail: 'Zero on-hand with positive forecast — observed sell-through likely truncated (lost sales).' })
    }
  })

  stockMap.forEach((stock, k) => {
    if (seen.has(k)) return
    if (stock > 0) {
      const [node_id, sku] = k.split('__')
      flags.push({ flag_type: 'zero_demand_with_stock', node_id, sku, detail: 'Stock on hand with no forecast demand — possible dead stock or missing demand signal.' })
    }
  })

  return flags
}

function key(node: string, sku: string): string {
  return `${node}__${sku}`
}

function inWindow(date: string, start?: string, end?: string): boolean {
  if (start && date < start) return false
  if (end && date > end) return false
  return true
}

function scopeRank(scope: AdjustmentScopeType): number {
  return ({ global: 0, node: 1, category: 2, sku: 3, node_category: 4, node_sku: 5 })[scope] ?? 0
}

function matchesAdjustment(adj: NormalizedAdjustmentAssumption, nodeId: string, sku: string, category: string | undefined, date: string): boolean {
  if (!inWindow(date, adj.start_date, adj.end_date)) return false
  if (adj.node_id && adj.node_id !== nodeId) return false
  if (adj.sku && adj.sku !== sku) return false
  if (adj.category && adj.category !== category) return false
  if (adj.scope_type === 'node' && !adj.node_id) return false
  if (adj.scope_type === 'sku' && !adj.sku) return false
  if (adj.scope_type === 'category' && !adj.category) return false
  if (adj.scope_type === 'node_sku' && (!adj.node_id || !adj.sku)) return false
  if (adj.scope_type === 'node_category' && (!adj.node_id || !adj.category)) return false
  return true
}

function bestAdjustment(adjustments: NormalizedAdjustmentAssumption[], nodeId: string, sku: string, category: string | undefined, date: string): NormalizedAdjustmentAssumption | undefined {
  return adjustments
    .filter(adj => matchesAdjustment(adj, nodeId, sku, category, date))
    .sort((a, b) => scopeRank(b.scope_type) - scopeRank(a.scope_type))[0]
}

/**
 * Effective-stock decomposition per (node, sku) — the SINGLE definition of what effective stock is
 * made of (X-Ray Chunk 1). buildEffectiveInputs derives its merged inventory from this, and the
 * engine trace / node-state drill-downs persist it, so the number a planner sees and the number the
 * engine used can never drift. on_hand + in_transit + scheduled_po_inbound + returns = effective
 * stock; open_po_qty is tracked alongside but is NOT part of effective stock.
 */
export function computeStockBreakdown(inputs: ParsedInputs, planning: PlanningInputV2): Map<string, StockBreakdown> {
  const economicsBySku = new Map(planning.sku_economics.map(e => [e.sku, e]))
  const m = new Map<string, StockBreakdown>()
  const at = (k: string): StockBreakdown => {
    let b = m.get(k)
    if (!b) { b = { on_hand: 0, in_transit: 0, scheduled_po_inbound: 0, returns: 0, open_po_qty: 0 }; m.set(k, b) }
    return b
  }

  inputs.inventory.forEach(inv => { at(key(inv.node_id, inv.sku)).on_hand += Number(inv.current_stock || 0) })

  const forecastDates = inputs.forecast.map(f => normalizeDate(f.date)).filter(Boolean) as string[]
  const horizonEnd = forecastDates.length > 0 ? forecastDates.sort()[forecastDates.length - 1] : undefined

  // Confirmed-inbound POs (scheduled / in_transit) count as effective stock; 'open' POs feed
  // open_po_qty instead (never both) so a PO is counted exactly once. received/cancelled/EXPIRED match
  // neither branch → excluded from both (expired is treated exactly like cancelled here — Step 0c).
  planning.purchase_orders.forEach(po => {
    if (po.status === 'open') { at(key(po.node_id, po.sku)).open_po_qty += po.qty; return }
    if (!PO_EFFECTIVE_INBOUND_STATUSES.has(po.status)) return
    if (horizonEnd && po.appointment_date && po.appointment_date > horizonEnd) return
    at(key(po.node_id, po.sku)).scheduled_po_inbound += po.qty
  })

  planning.in_transit_transfers.forEach(t => {
    if (!OPEN_STATUSES.has(t.status)) return
    if (horizonEnd && t.expected_arrival_date > horizonEnd) return
    at(key(t.dest_node_id, t.sku)).in_transit += t.qty
  })

  // Returns add to stock per matching forecast row (same matching the cancellation path uses), so a
  // (node,sku) with multiple forecast rows accumulates returns once per row — identical to the prior fold.
  inputs.forecast.forEach(f => {
    const category = economicsBySku.get(f.sku)?.category
    const date = normalizeDate(f.date) || f.date
    const adj = bestAdjustment(planning.adjustment_assumptions, f.node_id, f.sku, category, date)
    if (!adj) return
    const qty = Number(f.forecast_qty || 0)
    const returns = adj.return_qty !== undefined ? adj.return_qty : qty * ((adj.return_pct || 0) / 100)
    at(key(f.node_id, f.sku)).returns += returns
  })

  return m
}

/** Sum of the four effective-stock components (open_po_qty excluded by design). */
export function effectiveStockOf(b: StockBreakdown): number {
  return b.on_hand + b.in_transit + b.scheduled_po_inbound + b.returns
}

export function buildEffectiveInputs(inputs: ParsedInputs, planning: PlanningInputV2, breakdown?: Map<string, StockBreakdown>): ParsedInputs {
  const economicsBySku = new Map(planning.sku_economics.map(e => [e.sku, e]))
  // Inventory is DERIVED from the breakdown so it can never drift from the drill-down decomposition.
  const stock = breakdown ?? computeStockBreakdown(inputs, planning)
  const invKeys = new Set(inputs.inventory.map(inv => key(inv.node_id, inv.sku)))

  const adjustedForecast = inputs.forecast.map(f => {
    const category = economicsBySku.get(f.sku)?.category
    const date = normalizeDate(f.date) || f.date
    const adj = bestAdjustment(planning.adjustment_assumptions, f.node_id, f.sku, category, date)
    let qty = Number(f.forecast_qty || 0)
    if (adj) {
      const cancellation = adj.cancellation_qty !== undefined
        ? adj.cancellation_qty
        : qty * ((adj.cancellation_pct || 0) / 100)
      qty = Math.max(0, qty - cancellation)
    }
    return { ...f, forecast_qty: String(Math.round(qty * 100) / 100) }
  })

  const laneOverrideByKey = new Map(planning.lane_overrides.map(l => [`${l.source_node_id}__${l.dest_node_id}`, l]))
  const leadTimes = inputs.leadTimes.flatMap(lt => {
    const override = laneOverrideByKey.get(`${lt.source_node_id}__${lt.dest_node_id}`)
    if (override?.is_closed) return []
    return [{ ...lt, lead_time_days: String(override?.lead_time_days_override ?? lt.lead_time_days) }]
  })

  const existingLaneKeys = new Set(leadTimes.map(lt => `${lt.source_node_id}__${lt.dest_node_id}`))
  planning.lane_overrides.forEach(override => {
    const k = `${override.source_node_id}__${override.dest_node_id}`
    if (!override.is_closed && override.lead_time_days_override !== undefined && !existingLaneKeys.has(k)) {
      leadTimes.push({
        source_node_id: override.source_node_id,
        dest_node_id: override.dest_node_id,
        lead_time_days: String(override.lead_time_days_override),
      })
    }
  })

  return {
    ...inputs,
    // One row per original inventory key OR any key with a nonzero effective contribution
    // (scheduled/in_transit/returns). open-only keys do NOT become inventory rows — matching the
    // prior behavior where open POs were never folded into stock.
    inventory: Array.from(stock.entries())
      .filter(([k, b]) => invKeys.has(k) || effectiveStockOf(b) !== 0)
      .map(([k, b]) => {
        const [node_id, sku] = k.split('__')
        return { node_id, sku, current_stock: String(Math.round(effectiveStockOf(b) * 100) / 100) }
      }),
    forecast: adjustedForecast,
    leadTimes,
  }
}

function addDays(date: Date, days: number): string {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d.toISOString().split('T')[0]
}

function roundUpToPack(qty: number, packSize: number): number {
  const size = packSize > 0 ? packSize : 1
  return Math.ceil(qty / size) * size
}

function marginPctToRate(value?: number): number | undefined {
  if (value === undefined) return undefined
  return value > 1 ? value / 100 : value
}

function laneKey(source: string, dest: string): string {
  return `${source}__${dest}`
}

function capacityByNodeDate(capacity: PlanningInputV2['warehouse_capacity'], node: string, date: string, side: 'inbound_capacity_units' | 'outbound_capacity_units'): number | undefined {
  return capacity.find(c => c.node_id === node && c.date === date)?.[side]
}

function makeInsight(type: RebalanceException['exception_type'], sku: string, node: string, description: string, severity: RebalanceException['severity'], suggested_action: string, related_uid?: string, source: RebalanceException['source'] = 'algorithm'): RebalanceException {
  return { exception_type: type, insight_type: type, sku, node, description, severity, suggested_action, related_uid, source }
}

export function enrichV2Result(params: {
  runId: string
  scenarioId?: string | null
  inputs: ParsedInputs
  planning: PlanningInputV2
  recommendations: Recommendation[]
  exceptions: RebalanceException[]
  hierarchyDerived?: boolean
}): { recommendations: Recommendation[]; insights: RebalanceException[]; candidates: RecommendationCandidate[] } {
  const { runId, scenarioId, planning } = params
  const ltByLane = new Map(params.inputs.leadTimes.map(lt => [laneKey(lt.source_node_id, lt.dest_node_id), parseFloat(lt.lead_time_days || '1')]))
  const economicsBySku = new Map(planning.sku_economics.map(e => [e.sku, e]))
  const economicsUploaded = planning.sku_economics.length > 0
  const laneOverrideByKey = new Map(planning.lane_overrides.map(l => [laneKey(l.source_node_id, l.dest_node_id), l]))
  const today = new Date()

  // ── Decision-quality denormalization context (PRD §4.4, §7.5) ─────────────
  const dimsFor = buildSkuDimensionLookup(planning)
  const masterUploaded = planning.sku_master.length > 0
  const masterSkus = new Set(planning.sku_master.map(m => m.sku))
  const hierarchyDerived = params.hierarchyDerived ?? false
  // node → { zone, tier } from cluster_definition (explicit values only here).
  const nodeHier = new Map(params.inputs.clusters.map(c => {
    const t = (c.tier || '').trim().toLowerCase()
    return [c.node_id, { zone: blankToUndefined(c.zone), tier: (t === 'deep' || t === 'forward') ? (t as 'deep' | 'forward') : undefined }]
  }))
  // dest (node,sku) → avg daily demand and norm DOH.
  const demandSumByKey = new Map<string, number>()
  const demandDaysByKey = new Map<string, Set<string>>()
  params.inputs.forecast.forEach(f => {
    const k = key(f.node_id, f.sku)
    demandSumByKey.set(k, (demandSumByKey.get(k) || 0) + Number(f.forecast_qty || 0))
    if (!demandDaysByKey.has(k)) demandDaysByKey.set(k, new Set())
    demandDaysByKey.get(k)!.add(f.date)
  })
  const normByKey = new Map(params.inputs.norms.map(n => [key(n.node_id, n.sku), Number(n.min_doh || 0)]))
  const dqFlagByKey = new Map(planning.data_quality_flags.map(f => [key(f.node_id, f.sku), f.flag_type]))

  const insights: RebalanceException[] = params.exceptions.map(ex => ({
    ...ex,
    insight_type: ex.insight_type || ex.exception_type,
    source: ex.source || 'algorithm',
  }))
  const candidates: RecommendationCandidate[] = []

  planning.in_transit_transfers
    .filter(t => t.link_status === 'unmatched' && t.linked_plan_line_uid)
    .forEach(t => insights.push(makeInsight(
      'unmatched_plan_line_uid',
      t.sku,
      t.dest_node_id,
      `In-transit transfer ${t.transfer_id} references unmatched plan_line_uid ${t.linked_plan_line_uid}. It is counted as inbound supply but not credited to a prior recommendation.`,
      'medium',
      'Validate the plan_line_uid exported to execution teams.',
      t.linked_plan_line_uid,
      'data_quality',
    )))

  const enriched = params.recommendations.map(rec => {
    const shortfallUid = stableUid('sf', [runId, scenarioId, rec.dest_node, rec.sku, rec.dispatch_date])
    const groupUid = stableUid('alt', [shortfallUid])
    const transferCandidateUid = stableUid('cand', [shortfallUid, 'transfer', rec.source_node, rec.dest_node, rec.arrival_date])
    const econ = economicsBySku.get(rec.sku)
    const override = laneOverrideByKey.get(laneKey(rec.source_node, rec.dest_node))
    const laneCost = override?.cost_per_unit ?? (rec.transfer_type === 'intra-cluster' ? DEFAULT_INTRA_COST : DEFAULT_INTER_COST)
    const protectedUnits = Number(rec.transfer_qty || 0)
    const transferCost = protectedUnits * laneCost
    const gmvProtected = econ?.asp !== undefined ? protectedUnits * econ.asp : undefined
    const marginRate = marginPctToRate(econ?.margin_pct)
    const marginSaved = gmvProtected !== undefined && marginRate !== undefined ? gmvProtected * marginRate : undefined
    const netBenefit = marginSaved !== undefined ? marginSaved - transferCost : undefined
    const recInsights: string[] = []

    const transferCandidate: RecommendationCandidate = {
      run_id: runId,
      shortfall_uid: shortfallUid,
      alternative_group_uid: groupUid,
      candidate_uid: transferCandidateUid,
      action_type: 'transfer',
      sku: rec.sku,
      source_node: rec.source_node,
      dest_node: rec.dest_node,
      source_node_name: rec.source_node_name,
      dest_node_name: rec.dest_node_name,
      feasible_qty: protectedUnits,
      selected_qty: protectedUnits,
      arrival_date: rec.arrival_date,
      protected_units: protectedUnits,
      gmv_protected: gmvProtected,
      margin_saved: marginSaved,
      action_cost: transferCost,
      net_benefit: netBenefit,
      reason_codes: ['ranked_transfer_candidate'],
    }
    candidates.push(transferCandidate)

    const inboundSoon = planning.purchase_orders.find(po =>
      po.node_id === rec.dest_node &&
      po.sku === rec.sku &&
      PO_EFFECTIVE_INBOUND_STATUSES.has(po.status) &&
      po.appointment_date !== undefined &&
      po.appointment_date <= addDays(new Date(rec.arrival_date), 2)
    ) || planning.in_transit_transfers.find(t =>
      t.dest_node_id === rec.dest_node &&
      t.sku === rec.sku &&
      OPEN_STATUSES.has(t.status) &&
      t.expected_arrival_date <= addDays(new Date(rec.arrival_date), 2)
    )
    if (inboundSoon) {
      recInsights.push('inbound_po_arriving_soon')
      insights.push(makeInsight(
        'inbound_po_arriving_soon',
        rec.sku,
        rec.dest_node,
        `Inbound supply is due around the recommended arrival date for ${rec.sku} at ${rec.dest_node_name || rec.dest_node}; validate whether transfer is still needed.`,
        'medium',
        'Compare transfer timing against the inbound appointment before approval.',
        shortfallUid,
      ))
    }

    if (economicsUploaded && (econ?.asp === undefined || econ?.margin_pct === undefined)) {
      recInsights.push('missing_economics')
      insights.push(makeInsight(
        'missing_economics',
        rec.sku,
        rec.dest_node,
        `SKU ${rec.sku} is missing ${econ?.asp === undefined ? 'ASP' : ''}${econ?.asp === undefined && econ?.margin_pct === undefined ? ' and ' : ''}${econ?.margin_pct === undefined ? 'margin' : ''}; GMV or net benefit is degraded.`,
        'low',
        'Upload sku_economics.csv with ASP and margin_pct for richer prioritization.',
        shortfallUid,
        'data_quality',
      ))
    }

    if (netBenefit !== undefined && netBenefit < 0) {
      recInsights.push('excessive_transfer_cost')
      insights.push(makeInsight(
        'excessive_transfer_cost',
        rec.sku,
        `${rec.source_node}->${rec.dest_node}`,
        `Transfer cost Rs. ${Math.round(transferCost)} exceeds estimated margin saved Rs. ${Math.round(marginSaved || 0)}.`,
        'high',
        'Review transfer vs. do-nothing or replenishment alternatives.',
        transferCandidateUid,
      ))
    }

    if (Number(rec.source_doh_after_transfer || 0) > 0 && Number(rec.source_doh_after_transfer || 0) < 2) {
      recInsights.push('source_at_risk_after_transfer')
      insights.push(makeInsight(
        'source_at_risk_after_transfer',
        rec.sku,
        rec.source_node,
        `Source ${rec.source_node_name || rec.source_node} drops to ${rec.source_doh_after_transfer} DOH after transfer.`,
        'high',
        'Approve only if source has confirmed replenishment or lower service risk.',
        transferCandidateUid,
      ))
    }

    if (override?.lane_capacity_units !== undefined && protectedUnits > override.lane_capacity_units) {
      recInsights.push('lane_unavailable')
      insights.push(makeInsight(
        'lane_unavailable',
        rec.sku,
        `${rec.source_node}->${rec.dest_node}`,
        `Recommended quantity ${protectedUnits} exceeds lane capacity ${override.lane_capacity_units}.`,
        'high',
        'Reduce quantity or split across another lane.',
        transferCandidateUid,
      ))
    }

    const outboundCap = capacityByNodeDate(planning.warehouse_capacity, rec.source_node, rec.dispatch_date, 'outbound_capacity_units')
    const inboundCap = capacityByNodeDate(planning.warehouse_capacity, rec.dest_node, rec.arrival_date, 'inbound_capacity_units')
    if ((outboundCap !== undefined && protectedUnits > outboundCap) || (inboundCap !== undefined && protectedUnits > inboundCap)) {
      recInsights.push('warehouse_capacity_blocked')
      insights.push(makeInsight(
        'warehouse_capacity_blocked',
        rec.sku,
        `${rec.source_node}->${rec.dest_node}`,
        `Recommended quantity ${protectedUnits} exceeds ${outboundCap !== undefined && protectedUnits > outboundCap ? 'source outbound' : 'destination inbound'} capacity.`,
        'high',
        'Shift dispatch/receipt date or reduce quantity.',
        transferCandidateUid,
      ))
    }

    planning.purchase_orders
      .filter(po => po.node_id === rec.dest_node && po.sku === rec.sku && PO_EXPEDITE_STATUSES.has(po.status) && po.expedite_eligible && po.expedite_lead_days !== undefined)
      .slice(0, 2)
      .forEach(po => {
        const qty = Math.min(po.qty, protectedUnits)
        const cost = po.expedite_cost_per_unit !== undefined ? qty * po.expedite_cost_per_unit : undefined
        const margin = econ?.asp !== undefined && marginRate !== undefined ? qty * econ.asp * marginRate : undefined
        candidates.push({
          run_id: runId,
          shortfall_uid: shortfallUid,
          alternative_group_uid: groupUid,
          candidate_uid: stableUid('cand', [shortfallUid, 'expedite_po', po.po_id, po.appointment_date]),
          action_type: 'expedite_po',
          sku: rec.sku,
          dest_node: rec.dest_node,
          dest_node_name: rec.dest_node_name,
          po_id: po.po_id,
          vendor_id: po.vendor_id,
          feasible_qty: qty,
          arrival_date: addDays(today, po.expedite_lead_days || 0),
          protected_units: qty,
          gmv_protected: econ?.asp !== undefined ? qty * econ.asp : undefined,
          margin_saved: margin,
          action_cost: cost,
          net_benefit: margin !== undefined && cost !== undefined ? margin - cost : undefined,
          reason_codes: cost === undefined ? ['expedite_cost_missing'] : ['expedite_eligible_po'],
        })
      })

    if (econ?.vendor_lead_days !== undefined) {
      const orderQty = Math.max(econ.moq || 0, roundUpToPack(protectedUnits, econ.pack_size))
      const vendorCost = econ.vendor_cost_per_unit !== undefined ? orderQty * econ.vendor_cost_per_unit : undefined
      const margin = econ.asp !== undefined && marginRate !== undefined ? protectedUnits * econ.asp * marginRate : undefined
      candidates.push({
        run_id: runId,
        shortfall_uid: shortfallUid,
        alternative_group_uid: groupUid,
        candidate_uid: stableUid('cand', [shortfallUid, 'vendor_replenishment', econ.vendor_id, econ.vendor_lead_days]),
        action_type: 'vendor_replenishment',
        sku: rec.sku,
        dest_node: rec.dest_node,
        dest_node_name: rec.dest_node_name,
        vendor_id: econ.vendor_id,
        feasible_qty: orderQty,
        arrival_date: addDays(today, econ.vendor_lead_days),
        protected_units: protectedUnits,
        gmv_protected: econ.asp !== undefined ? protectedUnits * econ.asp : undefined,
        margin_saved: margin,
        action_cost: vendorCost,
        net_benefit: margin !== undefined && vendorCost !== undefined ? margin - vendorCost : undefined,
        reason_codes: ['vendor_replenishment_available'],
      })
    }

    candidates.push({
      run_id: runId,
      shortfall_uid: shortfallUid,
      alternative_group_uid: groupUid,
      candidate_uid: stableUid('cand', [shortfallUid, 'do_nothing']),
      action_type: 'do_nothing' as CandidateActionType,
      sku: rec.sku,
      dest_node: rec.dest_node,
      dest_node_name: rec.dest_node_name,
      feasible_qty: 0,
      protected_units: 0,
      action_cost: 0,
      net_benefit: 0,
      reason_codes: ['baseline_no_action'],
    })

    // ── Denormalize dimensions + hierarchy, build DecisionBrief (PRD §4.4, §7.5) ──
    const destDims = dimsFor(rec.sku)
    const destKey = key(rec.dest_node, rec.sku)
    const destAvgDaily = (demandSumByKey.get(destKey) || 0) / (demandDaysByKey.get(destKey)?.size || 1)
    const destNormDoh = normByKey.get(destKey) ?? 0
    const groupCandidates = candidates.filter(c => c.alternative_group_uid === groupUid)
    const brief = buildDecisionBrief({
      rec: { ...rec, insight_types: Array.from(new Set(recInsights)) },
      candidates: groupCandidates,
      destAvgDailyDemand: destAvgDaily,
      destNormDoh,
      hasAsp: econ?.asp !== undefined,
      isUnmapped: masterUploaded && !masterSkus.has(rec.sku),
      hierarchyDerived,
      dataQualityFlag: dqFlagByKey.get(destKey),
      chosenSourceLeadTime: ltByLane.get(laneKey(rec.source_node, rec.dest_node)),
    })

    return {
      ...rec,
      run_id: runId,
      shortfall_uid: shortfallUid,
      alternative_group_uid: groupUid,
      candidate_uid: transferCandidateUid,
      protected_units: protectedUnits,
      transfer_cost: Math.round(transferCost * 100) / 100,
      action_cost: Math.round(transferCost * 100) / 100,
      gmv_protected: gmvProtected !== undefined ? Math.round(gmvProtected * 100) / 100 : undefined,
      margin_saved: marginSaved !== undefined ? Math.round(marginSaved * 100) / 100 : undefined,
      net_benefit: netBenefit !== undefined ? Math.round(netBenefit * 100) / 100 : undefined,
      lane_cost_per_unit: laneCost,
      insight_types: Array.from(new Set(recInsights)),
      candidate_actions: groupCandidates,
      // dimensions + hierarchy
      bu: destDims.bu, vertical: destDims.vertical, category: destDims.category,
      seller_type: destDims.seller_type, seller_id: destDims.seller_id,
      source_zone: nodeHier.get(rec.source_node)?.zone, dest_zone: nodeHier.get(rec.dest_node)?.zone,
      source_tier: nodeHier.get(rec.source_node)?.tier, dest_tier: nodeHier.get(rec.dest_node)?.tier,
      // decision-quality
      decision_brief: brief.decision_brief,
      confidence: brief.confidence,
      reversibility: brief.reversibility,
      value: brief.value,
      auto_execute_eligible: brief.auto_execute_eligible,
    }
  })

  planning.validation_issues
    .filter(v => v.level === 'insight')
    .forEach(v => insights.push(makeInsight(
      'bad_master_data',
      '',
      v.file,
      v.message,
      'medium',
      'Review the uploaded advanced input row.',
      undefined,
      'data_quality',
    )))

  // Censored-demand / missing-SOH summary (PRD §7.3). One bounded insight per flag type
  // so the planner sees the biased-demand universe without flooding at 100K-SKU scale.
  const flagsByType = new Map<string, number>()
  planning.data_quality_flags.forEach(f => flagsByType.set(f.flag_type, (flagsByType.get(f.flag_type) || 0) + 1))
  const FLAG_COPY: Record<string, { desc: string; action: string }> = {
    lost_sales_suspected: { desc: 'SKU-nodes with zero on-hand and positive forecast — observed demand is likely censored (lost sales).', action: 'Treat demand for these as a lower bound; reconstruct true demand when sales history is available (PRD §7.3).' },
    missing_soh_window: { desc: 'SKU-nodes with forecast but no inventory record — stock-on-hand is unknown.', action: 'Exclude from rate trust until stock data is supplied; do not treat missing as zero.' },
    zero_demand_with_stock: { desc: 'SKU-nodes holding stock with no forecast demand — possible dead stock or a missing demand signal.', action: 'Validate the demand feed; candidates for liquidation review.' },
  }
  flagsByType.forEach((count, type) => {
    const copy = FLAG_COPY[type]
    insights.push(makeInsight(
      'bad_master_data',
      '',
      `data_quality:${type}`,
      `${count} ${copy?.desc || type}`,
      'medium',
      copy?.action || 'Review flagged SKU-nodes.',
      undefined,
      'data_quality',
    ))
  })

  return { recommendations: enriched, insights, candidates }
}

export interface ReconciliationReport {
  unmapped_skus: string[]
  missing_hierarchy_nodes: { node_id: string; node_name: string; missing: string[] }[]
  missing_economics_skus: string[]
  orphaned_lanes: { source_node_id: string; dest_node_id: string }[]
  totals: { unmapped_sku_count: number; missing_hierarchy_count: number; missing_economics_count: number; orphaned_lane_count: number }
}

/**
 * Master-data reconciliation report (PRD §7.12).
 * Computable from current upload — no history required.
 * Surfaces the "Unmapped" universe and feeds the confidence formula's data_completeness.
 */
export function buildReconciliationReport(inputs: ParsedInputs, planning: PlanningInputV2): ReconciliationReport {
  const masterSkus = new Set(planning.sku_master.map(m => m.sku))
  const econSkus = new Set(planning.sku_economics.map(e => e.sku))
  const clusterNodeIds = new Set(inputs.clusters.map(c => c.node_id))

  // SKUs appearing in inventory or forecast but missing from sku_master.
  const dataSkus = new Set<string>()
  inputs.inventory.forEach(r => dataSkus.add(r.sku))
  inputs.forecast.forEach(r => dataSkus.add(r.sku))
  const unmapped_skus = Array.from(dataSkus).filter(s => !masterSkus.has(s)).sort()

  // Nodes missing zone, tier, or parent_node_id in cluster_definition.
  const missing_hierarchy_nodes = inputs.clusters
    .map(c => {
      const missing: string[] = []
      if (!c.zone) missing.push('zone')
      if (!c.tier) missing.push('tier')
      if (!c.parent_node_id) missing.push('parent_node_id')
      return missing.length > 0 ? { node_id: c.node_id, node_name: c.node_name || c.node_id, missing } : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  // SKUs in inventory/forecast with no sku_economics row.
  const missing_economics_skus = Array.from(dataSkus).filter(s => !econSkus.has(s)).sort()

  // Lead-time lanes whose source or dest is not in cluster_definition.
  const orphaned_lanes = inputs.leadTimes
    .filter(lt => !clusterNodeIds.has(lt.source_node_id) || !clusterNodeIds.has(lt.dest_node_id))
    .map(lt => ({ source_node_id: lt.source_node_id, dest_node_id: lt.dest_node_id }))

  return {
    unmapped_skus,
    missing_hierarchy_nodes,
    missing_economics_skus,
    orphaned_lanes,
    totals: {
      unmapped_sku_count: unmapped_skus.length,
      missing_hierarchy_count: missing_hierarchy_nodes.length,
      missing_economics_count: missing_economics_skus.length,
      orphaned_lane_count: orphaned_lanes.length,
    },
  }
}

export function summarizeV2(recommendations: Recommendation[], insights: RebalanceException[], candidates: RecommendationCandidate[]) {
  const gmv = recommendations.reduce((sum, r) => sum + (Number(r.gmv_protected) || 0), 0)
  const margin = recommendations.reduce((sum, r) => sum + (Number(r.margin_saved) || 0), 0)
  const cost = recommendations.reduce((sum, r) => sum + (Number(r.transfer_cost || r.action_cost) || 0), 0)
  const net = recommendations.reduce((sum, r) => sum + (Number(r.net_benefit) || 0), 0)
  return {
    total_insights: insights.length,
    total_candidates: candidates.length,
    gmv_protected: Math.round(gmv * 100) / 100,
    margin_saved: Math.round(margin * 100) / 100,
    transfer_cost: Math.round(cost * 100) / 100,
    net_benefit: Math.round(net * 100) / 100,
  }
}
