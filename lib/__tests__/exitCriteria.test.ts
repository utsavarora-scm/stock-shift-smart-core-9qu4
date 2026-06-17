/**
 * Step-3 exit criteria — these tests define the merge gate for the Step-3 PR.
 * They must pass (not todo) before Step 3 is considered complete.
 *
 * Invariant under test: the decision node's `value` EQUALS the number the engine produced —
 * the explanation is a byproduct of that same value, never a second derivation.
 */

import { rebalance } from '../rebalancer'
import { buildDecisionBrief } from '../decisionBrief'
import { planAction, type ActionInput } from '../actionPlanner'
import { buildPoDecisionNode, buildPoDecisionTree, buildOrderTopupNode } from '../poDecisionNode'
import type { ParsedInputs } from '../types'

// Minimal fixture: A is short (stock 10, norm 14, daily 20); B holds surplus (stock 500,
// norm 7, daily 5); lane B→A exists. rebalance() yields one transfer rec B→A.
function transferFixture(): ParsedInputs {
  return {
    clusters: [
      { node_id: 'A', node_name: 'Node A', cluster_id: 'C1' },
      { node_id: 'B', node_name: 'Node B', cluster_id: 'C1' },
    ],
    inventory: [
      { node_id: 'A', sku: 'SKU-X', current_stock: '10' },
      { node_id: 'B', sku: 'SKU-X', current_stock: '500' },
    ],
    norms: [
      { node_id: 'A', sku: 'SKU-X', min_doh: '14' },
      { node_id: 'B', sku: 'SKU-X', min_doh: '7' },
    ],
    forecast: [
      { node_id: 'A', sku: 'SKU-X', date: '2026-01-01', forecast_qty: '20' },
      { node_id: 'B', sku: 'SKU-X', date: '2026-01-01', forecast_qty: '5' },
    ],
    leadTimes: [
      { source_node_id: 'B', dest_node_id: 'A', lead_time_days: '2' },
    ],
  }
}

it('[step-3 exit] persisted PO ValueNode value === transfer_qty produced by rebalancer', () => {
  const { recommendations } = rebalance(transferFixture())
  expect(recommendations.length).toBeGreaterThan(0)

  const rec = recommendations[0]
  const T = rec.transfer_qty

  // Express the DecisionBrief as the tree (same data source the UI uses).
  const { decision_brief, confidence } = buildDecisionBrief({
    rec, candidates: [],
    destAvgDailyDemand: 20, destNormDoh: 14,
    hasAsp: false, isUnmapped: false, hierarchyDerived: false,
    chosenSourceLeadTime: 2,
  })
  const recWithBrief = { ...rec, decision_brief, confidence }

  const valueNode = buildPoDecisionNode({ rec: recWithBrief })
  expect(valueNode.value).toBe(T)
})

it('[step-3 exit] persisted PO ValueNode value === action_qty from actionPlanner', () => {
  // below_norm with no viable transfer → remediation path 4 → order_topup.
  // S = orderUpToLevel(20, 7, 10) = min((20+7)*10, 2*200) = 270; topUp = 270 − 50 − 0 = 220.
  const input: ActionInput = {
    band: 'below_norm',
    effectiveStock: 50,
    ssUnits: 30,
    normUnits: 200,
    normDoh: 20,
    avgDailyDemand: 10,
    nationalSufficient: false,
    openPoQty: 0,
    viableTransfer: false,
    reviewFreqDays: 7,
    transferCostPerUnit: 0,
    marginPerUnit: 0,
    vendorLeadDays: 0,
    transferLt: 0,
  }
  const action = planAction(input)
  expect(action.action).toBe('order_topup')

  const Q = action.qty
  const valueNode = buildOrderTopupNode({ input, action, nodeId: 'W1', sku: 'SKU-X' })
  expect(valueNode.value).toBe(Q)
})

it('[step-3] transfer tree refs resolve to leaves with provenance + trust; confidence not double-capped', () => {
  const { recommendations } = rebalance(transferFixture())
  const rec = recommendations[0]
  const { decision_brief, confidence } = buildDecisionBrief({
    rec, candidates: [],
    destAvgDailyDemand: 20, destNormDoh: 14,
    hasAsp: false, isUnmapped: false, hierarchyDerived: false,
    chosenSourceLeadTime: 2,
  })
  const recWithBrief = { ...rec, decision_brief, confidence }

  const { root, nodes } = buildPoDecisionTree({ rec: recWithBrief })

  // Every input ref resolves to a node in the map, and each is a provenance-carrying leaf.
  expect(root.inputs && root.inputs.length).toBeGreaterThan(0)
  for (const ref of root.inputs!) {
    const child = nodes[ref.node_id]
    expect(child).toBeDefined()
    expect(child.provenance).toBeDefined()       // bottoms out at a raw input (invariant 3)
    expect(child.formula_id).toBeUndefined()     // leaves carry no formula
    expect(child.trust).toBeDefined()
  }

  // Decision node reuses the brief confidence verbatim — no re-cap on top of an already-capped value.
  expect(root.trust.confidence).toBe(confidence)
  expect(root.provenance).toBeUndefined()        // decision node carries no provenance
})
