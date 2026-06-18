/**
 * Chunk 0 — unified purchase-order ledger (replaces scheduled_pos.csv + open_pos.csv).
 *
 * The headline invariant: STATUS (not file) decides the bucket, so each PO is counted in EXACTLY ONE
 * place — open → open_po_qty (subtracted buy term); scheduled/in_transit → effective stock;
 * received/cancelled → neither (received retained in the ledger for analytics). No double-count.
 */

import { normalizeAdvancedInputs, buildEffectiveInputs } from '../planningV2'
import { computeFulfillment } from '../fulfillment'
import type { AdvancedRawInputs, ParsedInputs } from '../types'

function po(over: Record<string, string>) {
  return { po_id: 'PO', node_id: 'N1', sku: 'SKU-A', qty: '0', status: 'open', ...over }
}

/** All POs target N1/SKU-A so we can read one bucket per status off one node-sku. */
function rawWithPos(rows: Record<string, string>[]): AdvancedRawInputs {
  return { purchase_orders: rows as any }
}

const baseInputs: ParsedInputs = {
  clusters: [{ node_id: 'N1', node_name: 'Node 1', cluster_id: 'C1', zone: 'Z1', tier: 'forward' } as any],
  inventory: [{ node_id: 'N1', sku: 'SKU-A', current_stock: '100' } as any],
  norms: [{ node_id: 'N1', sku: 'SKU-A', min_doh: '100' } as any],
  forecast: [
    { node_id: 'N1', sku: 'SKU-A', date: '2026-06-01', forecast_qty: '10' } as any,
    { node_id: 'N1', sku: 'SKU-A', date: '2026-06-02', forecast_qty: '10' } as any,
    { node_id: 'N1', sku: 'SKU-A', date: '2026-06-03', forecast_qty: '10' } as any,
  ],
  leadTimes: [{ source_node_id: 'N2', dest_node_id: 'N1', lead_time_days: '2' } as any],
}

describe('purchase_orders — status normalization, retention, rejection', () => {
  const planning = normalizeAdvancedInputs(rawWithPos([
    po({ po_id: 'A', status: 'open', qty: '10' }),
    po({ po_id: 'B', status: 'created', qty: '10' }),       // → open
    po({ po_id: 'C', status: 'scheduled', qty: '10' }),
    po({ po_id: 'D', status: 'in_transit', qty: '10' }),
    po({ po_id: 'E', status: 'received', qty: '10' }),
    po({ po_id: 'F', status: 'closed', qty: '10' }),        // → received
    po({ po_id: 'G', status: 'completed', qty: '10' }),     // → received
    po({ po_id: 'H', status: 'cancelled', qty: '10' }),
    po({ po_id: 'I', status: '', qty: '10' }),              // reject — blank
    po({ po_id: 'J', status: 'in_progress', qty: '10' }),   // reject — unrecognized
  ]))

  it('retains every valid status including received and cancelled', () => {
    const byId = new Map(planning.purchase_orders.map(p => [p.po_id, p.status]))
    expect(byId.get('A')).toBe('open')
    expect(byId.get('B')).toBe('open')          // created → open
    expect(byId.get('C')).toBe('scheduled')
    expect(byId.get('D')).toBe('in_transit')
    expect(byId.get('E')).toBe('received')
    expect(byId.get('F')).toBe('received')      // closed → received
    expect(byId.get('G')).toBe('received')      // completed → received
    expect(byId.get('H')).toBe('cancelled')     // retained, not dropped at ingest
    expect(planning.purchase_orders).toHaveLength(8)
  })

  it('rejects blank/unrecognized status with a validation error', () => {
    expect(planning.purchase_orders.find(p => p.po_id === 'I')).toBeUndefined()
    expect(planning.purchase_orders.find(p => p.po_id === 'J')).toBeUndefined()
    const statusErrors = planning.validation_issues.filter(v => v.file === 'purchase_orders.csv' && v.field === 'status')
    expect(statusErrors).toHaveLength(2)
    expect(statusErrors.every(e => e.level === 'error')).toBe(true)
  })
})

describe('effective stock — only scheduled/in_transit fold in', () => {
  it('adds confirmed inbound, excludes open/received/cancelled', () => {
    const planning = normalizeAdvancedInputs(rawWithPos([
      po({ po_id: 'sched', status: 'scheduled', qty: '50' }),
      po({ po_id: 'transit', status: 'in_transit', qty: '30' }),
      po({ po_id: 'open', status: 'open', qty: '200' }),
      po({ po_id: 'rcvd', status: 'received', qty: '999' }),
      po({ po_id: 'canc', status: 'cancelled', qty: '5' }),
    ]))
    const eff = buildEffectiveInputs(baseInputs, planning)
    const row = eff.inventory.find(i => i.node_id === 'N1' && i.sku === 'SKU-A')!
    // 100 on-hand + 50 scheduled + 30 in_transit = 180. open/received/cancelled NOT folded.
    expect(Number(row.current_stock)).toBe(180)
  })
})

describe('single-count by construction — one SKU×node, all statuses at once', () => {
  it('scheduled raises effective stock, open raises open_po_qty, received/cancelled do neither', () => {
    const planning = normalizeAdvancedInputs(rawWithPos([
      po({ po_id: 'sched', status: 'scheduled', qty: '50' }),
      po({ po_id: 'transit', status: 'in_transit', qty: '30' }),
      po({ po_id: 'open1', status: 'open', qty: '120' }),
      po({ po_id: 'open2', status: 'open', qty: '80' }),
      po({ po_id: 'rcvd', status: 'received', qty: '999' }),
      po({ po_id: 'canc', status: 'cancelled', qty: '5' }),
    ]))
    const eff = buildEffectiveInputs(baseInputs, planning)
    const { nodeStates } = computeFulfillment(eff, planning, [])
    const ns = nodeStates.find(n => n.node_id === 'N1' && n.sku === 'SKU-A')!
    expect(ns).toBeDefined()
    // effective stock holds the confirmed inbound (100 + 50 + 30); open POs are NOT here.
    expect(ns.current_stock).toBe(180)
    // open_po_qty holds ONLY the open POs (120 + 80); the scheduled/in_transit ones are not re-counted.
    expect(ns.open_po_qty).toBe(200)
  })
})
