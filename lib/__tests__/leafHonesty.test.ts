/**
 * Chunk 3 — PART C+D: leaf correctness + registry wording.
 *   - config-constant leaves read 'real'/'defaulted', never 'unmapped';
 *   - one uniform base confidence for every real CSV leaf;
 *   - effective-stock component leaves are honest ('defaulted' when their source file is absent);
 *   - formula registry renamed (raise_po_qty, no cryptic S) + transfer_shortfall_qty added, and every
 *     transfer formula_human variable maps to a drillable node.
 */

import {
  LEAF_BASE_CONFIDENCE, buildForecastLeaf, buildLeadTimeLeaf, buildOnHandLeaf, buildOnOrderLeaf,
  buildRawLeaf, buildReviewPeriodLeaf, buildMinTransferQtyLeaf,
} from '../planningLeaves'
import { buildEffectiveStockNode } from '../poDecisionNode'
import { FORMULA_REGISTRY } from '../formulaRegistry'
import type { EffectiveStockTrace, InputProvenance } from '../types'

const prov: InputProvenance = { source_file: 'inventory.csv', row: 2 }

describe('config-constant leaves never read "unmapped"', () => {
  it('buildReviewPeriodLeaf without isDefault → "real" (was the unmapped bug)', () => {
    expect(buildReviewPeriodLeaf(7).trust.completeness).toBe('real')
  })
  it('buildReviewPeriodLeaf with isDefault → "defaulted"', () => {
    expect(buildReviewPeriodLeaf(7, true).trust.completeness).toBe('defaulted')
  })
  it('buildMinTransferQtyLeaf without isDefault → "real", with isDefault → "defaulted"', () => {
    expect(buildMinTransferQtyLeaf(10).trust.completeness).toBe('real')
    expect(buildMinTransferQtyLeaf(10, true).trust.completeness).toBe('defaulted')
  })
})

describe('uniform leaf base confidence', () => {
  it('every real CSV leaf shares LEAF_BASE_CONFIDENCE (no anomaly, no flag)', () => {
    const leaves = [
      buildForecastLeaf('N', 'S', { source_file: 'forecast.csv' }, 10),
      buildLeadTimeLeaf({ source_file: 'lead_times.csv' }, 3),
      buildOnHandLeaf(prov, 100),
      buildOnOrderLeaf({ source_file: 'purchase_orders.csv' }, 5),
      buildRawLeaf('id', 'L', { source_file: 'holding_norms.csv' }, 7),
    ]
    for (const l of leaves) expect(l.trust.confidence).toBe(LEAF_BASE_CONFIDENCE)
  })
})

describe('buildRawLeaf isDefault honesty', () => {
  it('isDefault=true → completeness "defaulted" + default_used flag, value preserved', () => {
    const leaf = buildRawLeaf('x', 'In Transit', { source_file: 'in_transit_transfers.csv' }, 0, 'units', true)
    expect(leaf.value).toBe(0)
    expect(leaf.trust.completeness).toBe('defaulted')
    expect(leaf.trust.anomaly_flags.some(f => f.kind === 'default_used')).toBe(true)
    expect(leaf.provenance?.is_default).toBe(true)
  })
})

describe('buildEffectiveStockNode component honesty', () => {
  const eff: EffectiveStockTrace = {
    on_hand: 30, in_transit: 0, scheduled_po_inbound: 0, returns: 0, open_po_qty: 0, effective_stock: 30,
  }
  const leafBy = (leaves: ReturnType<typeof buildEffectiveStockNode>['leaves'], role: string) =>
    leaves.find(l => l.id.endsWith(`:${role}`))!

  it('absent optional sources → "defaulted"; on_hand (required) stays "real"; value-preserving', () => {
    const present = { in_transit: false, scheduled_po_inbound: false, returns: false }
    const { node, leaves } = buildEffectiveStockNode('N@S', 'Destination', eff, present)
    expect(leafBy(leaves, 'on_hand').trust.completeness).toBe('real')          // inventory always present
    expect(leafBy(leaves, 'in_transit').trust.completeness).toBe('defaulted')
    expect(leafBy(leaves, 'scheduled_po_inbound').trust.completeness).toBe('defaulted')
    expect(leafBy(leaves, 'returns').trust.completeness).toBe('defaulted')
    // value-preservation holds regardless of completeness flags
    expect(node.value).toBe(30)
    expect(leaves.reduce((s, l) => s + (l.value as number), 0)).toBe(eff.effective_stock)
  })

  it('present sources → "real"', () => {
    const present = { in_transit: true, scheduled_po_inbound: true, returns: true }
    const { leaves } = buildEffectiveStockNode('N@S', 'Source', eff, present)
    for (const role of ['on_hand', 'in_transit', 'scheduled_po_inbound', 'returns'])
      expect(leafBy(leaves, role).trust.completeness).toBe('real')
  })

  it('no presence info → all "real" (non-regressive for legacy traces)', () => {
    const { leaves } = buildEffectiveStockNode('N@S', 'Destination', eff)
    for (const l of leaves) expect(l.trust.completeness).toBe('real')
  })
})

describe('formula registry wording', () => {
  it('raise_po_qty replaces top_up_qty with a spelled-out formula', () => {
    expect(FORMULA_REGISTRY.top_up_qty).toBeUndefined()
    expect(FORMULA_REGISTRY.raise_po_qty.name).toBe('Raise PO Qty')
    expect(FORMULA_REGISTRY.raise_po_qty.formula_human).toBe('max(0, order_up_to_level − effective_stock − open_po_qty)')
  })
  it('order_up_to_level drops the cryptic "S" from its name', () => {
    expect(FORMULA_REGISTRY.order_up_to_level.name).toBe('Order-Up-To Level')
  })
  it('transfer_shortfall_qty is its own entry (rebalancer definition)', () => {
    expect(FORMULA_REGISTRY.transfer_shortfall_qty.formula_human).toBe('ceil((norm_doh − projected_doh) × avg_daily)')
  })
})
