/**
 * Step-3 exit criteria — these tests define the merge gate for the Step-3 PR.
 * They must pass (not todo) before Step 3 is considered complete.
 */

it.todo(
  '[step-3 exit] persisted PO ValueNode value === transfer_qty produced by rebalancer'
  // Full test: run rebalance() on fixture inputs → rec.transfer_qty = T.
  // Build PO decision ValueNode (buildPoDecisionNode). Assert: node.value === T.
  // Invariant 1: explanation is byproduct of the SAME computation that produced T.
)

it.todo(
  '[step-3 exit] persisted PO ValueNode value === action_qty from actionPlanner'
  // Full test: run buildActionPlan() → nodeState.action_qty = Q.
  // Build order_topup decision ValueNode. Assert: node.value === Q.
)
