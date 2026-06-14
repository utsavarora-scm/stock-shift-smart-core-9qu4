/**
 * Action-recommendation agent (deterministic) — PRD remediation §3 + §7b.
 *
 * Numbers from tools, full stop: this pure function assigns ONE recommended action per
 * SKU-node from its band + stocking + economic signals. The agent recommends & escalates;
 * it never executes (auto-execute is gated/deferred). The LLM only narrates on demand.
 *
 * §7b refinements:
 *  A. `requires_approval` is a workflow gate separate from the action — below_ss still gets a
 *     concrete remediation action (what to approve), flagged critical/requires_approval.
 *  B. vendor LT > transfer LT → `bridge_transfer_plus_po`: transfer the lead-time-gap demand
 *     AND raise the PO, so service is protected without over-relying on transfer cost.
 *  C. economic gating — if transfer cost/unit ≥ margin/unit, transfer is uneconomical → purchase.
 *
 * Used at generation (stamped onto NodeState) and live in the Action Center (recomputed when
 * the review-frequency selector changes).
 */

import type { ActionType, NodePosition } from './types'
import { orderUpToLevel, topUpQty } from './metrics'

export interface ActionInput {
  band: NodePosition
  effectiveStock: number
  ssUnits: number
  normUnits: number
  normDoh: number
  avgDailyDemand: number
  nationalSufficient: boolean
  openPoQty: number
  viableTransfer: boolean
  reviewFreqDays: number
  // §7b-B/C signals
  transferCostPerUnit: number
  marginPerUnit: number
  vendorLeadDays: number
  transferLt: number
}

export interface ActionResult {
  action: ActionType
  severity: 'critical' | 'high' | 'medium' | 'low'
  requiresApproval: boolean
  rationale: string
  qty: number       // primary action qty (PO/transfer/topup)
  bridgeQty: number // transfer units for the lead-time bridge (0 when not a bridge)
  autoEligible: boolean
}

/** The reorder remediation sub-decision (shared by below_norm and below_ss). */
function remediation(i: ActionInput): { action: ActionType; qty: number; bridgeQty: number; rationale: string } {
  const S = orderUpToLevel(i.normDoh, i.reviewFreqDays, i.avgDailyDemand)
  const topUp = topUpQty(S, i.effectiveStock, i.openPoQty)
  const toNorm = Math.max(0, Math.round(i.normUnits - i.effectiveStock))
  const hasOpenPO = i.openPoQty > 0
  const openPOcoversNorm = i.effectiveStock + i.openPoQty >= i.normUnits
  const economical = i.viableTransfer && i.transferCostPerUnit < i.marginPerUnit // §7b-C
  // §7b-B: how many days the vendor lead time exceeds a transfer — the exposure a transfer bridges.
  const ltGapDays = Math.max(0, i.vendorLeadDays - i.transferLt)
  const bridgeQty = Math.round(ltGapDays * i.avgDailyDemand)

  // 1) An open PO already covers the norm → just bring it in.
  if (hasOpenPO && openPOcoversNorm) {
    return { action: 'schedule_appointment', qty: Math.round(i.openPoQty), bridgeQty: 0, rationale: `Open PO of ${Math.round(i.openPoQty)}u covers the norm — schedule an inbound appointment.` }
  }
  // 2) Network has enough stock and transfer is economical → rebalance, don't buy.
  if (i.nationalSufficient && economical) {
    return { action: 'transfer', qty: toNorm, bridgeQty: 0, rationale: `Network holds ≥1.5× aggregate norm and transfer is economical (cost ₹${i.transferCostPerUnit}/u < margin ₹${Math.round(i.marginPerUnit)}/u) — rebalance ${toNorm}u via transfer.` }
  }
  // 3) Buying is the real need. If a faster transfer exists, bridge the lead-time gap too (§7b-B).
  if (i.viableTransfer && bridgeQty > 0) {
    const reason = i.nationalSufficient && !economical
      ? `Transfer uneconomical (cost ₹${i.transferCostPerUnit}/u ≥ margin ₹${Math.round(i.marginPerUnit)}/u) so purchase; but vendor LT ${i.vendorLeadDays}d > transfer LT ${i.transferLt}d — bridge ${bridgeQty}u by transfer to cover the gap.`
      : `Network short — raise a PO (${topUp}u); vendor LT ${i.vendorLeadDays}d > transfer LT ${i.transferLt}d, so bridge ${bridgeQty}u by transfer to protect service during the lead time.`
    return { action: 'bridge_transfer_plus_po', qty: topUp, bridgeQty, rationale: reason }
  }
  // 4) Plain purchase — net-new supply, no faster transfer to bridge with.
  const why = (i.viableTransfer && i.nationalSufficient && !economical)
    ? `Transfer uneconomical (cost ₹${i.transferCostPerUnit}/u ≥ margin ₹${Math.round(i.marginPerUnit)}/u) — raise a PO of ${topUp}u toward the order-up-to level.`
    : !i.viableTransfer
      ? `No viable transfer source for this SKU — raise a PO of ${topUp}u toward the order-up-to level.`
      : `Network short and no covering PO — raise a PO of ${topUp}u toward the order-up-to level.`
  return { action: 'order_topup', qty: topUp, bridgeQty: 0, rationale: why }
}

export function planAction(i: ActionInput): ActionResult {
  switch (i.band) {
    case 'below_ss': {
      const rem = remediation(i) // §7b-A: critical still gets the concrete action to approve
      return { action: rem.action, severity: 'critical', requiresApproval: true, rationale: `Below safety stock — escalate for approval. ${rem.rationale}`, qty: rem.qty, bridgeQty: rem.bridgeQty, autoEligible: false }
    }
    case 'below_norm': {
      const rem = remediation(i)
      return { action: rem.action, severity: 'high', requiresApproval: false, rationale: rem.rationale, qty: rem.qty, bridgeQty: rem.bridgeQty, autoEligible: true }
    }
    case 'healthy': {
      const S = orderUpToLevel(i.normDoh, i.reviewFreqDays, i.avgDailyDemand)
      if (i.effectiveStock < S) {
        const topUp = topUpQty(S, i.effectiveStock, i.openPoQty)
        if (topUp > 0) return { action: 'po_review', severity: 'low', requiresApproval: false, rationale: `Periodic review: below the order-up-to level — optional top-up of ${topUp}u.`, qty: topUp, bridgeQty: 0, autoEligible: true }
      }
      return { action: 'none', severity: 'low', requiresApproval: false, rationale: 'Healthy and at/above the order-up-to level — no action.', qty: 0, bridgeQty: 0, autoEligible: false }
    }
    default: // excess handled on the Excess Radar screen
      return { action: 'none', severity: 'low', requiresApproval: false, rationale: 'Excess — see Excess Radar for redeploy/liquidate.', qty: 0, bridgeQty: 0, autoEligible: false }
  }
}
