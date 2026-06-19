import { nodeValue, formatNodeValue, formatProvenance, isDefaultedInput } from '../xrayFormat'
import { buildPoDecisionTree, buildRaisePoTree } from '../poDecisionNode'
import { planAction, type ActionInput } from '../actionPlanner'
import { leafNode } from '../valueNode'
import type { InputProvenance, ValueNode } from '../types'

const baseTrust = { freshness: 'unknown' as const, completeness: 'real' as const, anomaly_flags: [], confidence: 0.8 }

// A transfer rec carrying a decision_brief with an inputs_snapshot (the only shape the X-Ray toggle gates on).
const rec: any = {
  rank: 1, sku: 'SKU-1',
  source_node: 'BLR', dest_node: 'LKO',
  source_current_stock: 900, dest_current_stock: 120,
  transfer_qty: 240,
  confidence: 0.82,
  decision_brief: {
    binding_constraint: 'source_surplus',
    drivers: ['high_velocity'],
    alternatives: [{ action_type: 'transfer', feasible_qty: 240, net_benefit: 5000, arrival_date: '2026-06-25' }],
    inputs_snapshot: {
      chosen_source: 'BLR', avg_daily_demand: 40, chosen_source_lead_time: 3,
      projected_doh: 0.8, norm_doh: 7, shortfall_qty: 240,
    },
  },
}

// A buy-side ActionInput that yields raise_po (below_norm + no viable transfer → Case 4).
const buyInput: ActionInput = {
  band: 'below_norm', effectiveStock: 100, ssUnits: 50, normUnits: 400,
  normDoh: 30, avgDailyDemand: 10, nationalSufficient: false, openPoQty: 0,
  viableTransfer: false, reviewFreqDays: 7,
  transferCostPerUnit: 5, marginPerUnit: 20, vendorLeadDays: 7, transferLt: 3,
}

describe('xrayFormat — value-source guardrail (invariant 1)', () => {
  it('nodeValue / formatNodeValue return node.value unchanged (number)', () => {
    const n = leafNode({ id: 'LKO@SKU-1:dest_on_hand', label: 'On Hand', value: 120, unit: 'units', provenance: { source_file: 'inventory.csv', row: 2 }, trust: baseTrust })
    expect(nodeValue(n)).toBe(120)
    expect(formatNodeValue(n)).toBe('120 units')
  })

  it('nodeValue returns node.value unchanged (string)', () => {
    const n: ValueNode = { id: 'x', label: 'L', value: 'raise_po', trust: baseTrust }
    expect(nodeValue(n)).toBe('raise_po')
    expect(formatNodeValue(n)).toBe('raise_po')
  })
})

describe('formatProvenance — honesty (no fabricated row)', () => {
  const prov = (p: InputProvenance): ValueNode => ({ id: 'x', label: 'L', value: 1, provenance: p, trust: baseTrust })
  it('appends :row only when row is a real number', () => {
    expect(formatProvenance(prov({ source_file: 'inventory.csv', row: 2 }))).toBe('inventory.csv:2')
  })
  it('shows just the file when row is undefined (never :undefined)', () => {
    expect(formatProvenance(prov({ source_file: 'inventory.csv' }))).toBe('inventory.csv')
  })
  it('shows just the file when row is 0 (never :0)', () => {
    expect(formatProvenance(prov({ source_file: 'forecast.csv', row: 0 }))).toBe('forecast.csv')
  })
})

describe('root.value === the engine number (invariant 1)', () => {
  it('transfer tree root === rec.transfer_qty', () => {
    const tree = buildPoDecisionTree({ rec })
    expect(nodeValue(tree.root)).toBe(rec.transfer_qty)
  })

  it('buy-side tree root === action.qty', () => {
    const action = planAction(buyInput)
    expect(action.action).toBe('raise_po')
    const tree = buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1' })
    expect(nodeValue(tree.root)).toBe(action.qty)
  })
})

describe('full drill-down resolves (the recursion the panel performs)', () => {
  const assertResolvable = (nodes: Record<string, ValueNode>) => {
    for (const node of Object.values(nodes)) {
      for (const ref of node.inputs ?? []) {
        expect(nodes[ref.node_id]).toBeDefined()
      }
    }
  }

  it('every input ref resolves in the transfer tree', () => {
    assertResolvable(buildPoDecisionTree({ rec }).nodes)
  })

  it('every input ref resolves in the buy-side tree (incl. the S sub-node)', () => {
    const action = planAction(buyInput)
    assertResolvable(buildRaisePoTree({ input: buyInput, action, nodeId: 'LKO', sku: 'SKU-1' }).nodes)
  })
})

describe('isDefaultedInput — panel honesty styling (Chunk 5)', () => {
  const leaf = (completeness: 'real' | 'derived' | 'defaulted' | 'unmapped'): ValueNode =>
    ({ id: 'x', label: 'L', value: 0, trust: { freshness: 'unknown', completeness, anomaly_flags: [], confidence: 0.9 } })

  it('flags defaulted + unmapped (filled-in / absent), not real or derived', () => {
    expect(isDefaultedInput(leaf('defaulted'))).toBe(true)
    expect(isDefaultedInput(leaf('unmapped'))).toBe(true)
    expect(isDefaultedInput(leaf('real'))).toBe(false)
    expect(isDefaultedInput(leaf('derived'))).toBe(false)
  })

  it('a present-source leaf in a real transfer tree is not flagged defaulted', () => {
    const tree = buildPoDecisionTree({ rec })   // flat path (rec has a brief, no engine_trace)
    const onHand = tree.nodes['BLR@SKU-1:source_on_hand'] ?? tree.nodes['LKO@SKU-1:dest_on_hand']
    expect(onHand).toBeDefined()
    expect(isDefaultedInput(onHand!)).toBe(false)
  })
})

describe('brief-less honesty gate (invariant 5)', () => {
  it('a rec WITH a brief yields demand/lead-time leaves matching the snapshot (not 0)', () => {
    const tree = buildPoDecisionTree({ rec })
    const demand = tree.nodes['LKO@SKU-1:avg_daily_demand']
    const leadTime = tree.nodes['LKO@SKU-1:lead_time_days']
    expect(demand.value).toBe(rec.decision_brief.inputs_snapshot.avg_daily_demand)
    expect(leadTime.value).toBe(rec.decision_brief.inputs_snapshot.chosen_source_lead_time)
    // Documents WHY the UI gates the toggle on decision_brief: without a brief these would fall back to 0
    // yet still be stamped completeness:'real' from forecast.csv — a fabricated trust signal.
    expect(demand.value).not.toBe(0)
  })
})
