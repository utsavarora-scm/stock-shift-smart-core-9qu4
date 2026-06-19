# Policy memo — Purchase-order treatment in planning

**Status:** Signed off · **Owner:** Utsav · **Date:** June 2026
**Scope:** how a PO's *status* decides where (and whether) its quantity enters the planning math.
**Companion to:** [feature-spec-xray.md](feature-spec-xray.md) §7.7 (learning loop) · §8.1 (trust modes); CLAUDE.md X-Ray invariants.

This memo closes the three open questions ("⚠") raised during the Chunk-6 review of the unified PO
ledger. It is the governed answer the code already implements (Chunks 0–4) plus the expiry rule added
in Step 0c. **No code change accompanies this memo** — it records decisions that are already true in
the tree, tested by the suites named below.

---

## The single rule

> **STATUS — not the file — decides the bucket. A PO's quantity is counted in exactly one place.**

| Status | In `effective_stock` / projected DOH? | In `open_po_qty` (subtracted buy-signal term)? | Drives `schedule_appointment`? | Retained in ledger? |
|---|---|---|---|---|
| `open` | **No** | **Yes** | Yes (if it covers the norm) | Yes |
| `scheduled` | **Yes** (confirmed inbound) | No | No | Yes |
| `in_transit` | **Yes** (confirmed inbound) | No | No | Yes |
| `received` | No (already in on-hand) | No | No | Yes (analytics only) |
| `cancelled` | No | No | No | Yes (analytics only) |
| `expired` | No | No | No | Yes (analytics only) |

`effective_stock = on_hand + in_transit(transfers) + scheduled_po_inbound + returns`. The
`scheduled_po_inbound` term folds in **only** `scheduled` + `in_transit` POs. `open_po_qty` is tracked
alongside but is **not** part of effective stock — so a PO never lands in both.

---

## ⚠-F1 — "on-hand was being treated as effective stock" — RESOLVED

The old flat path read a single on-hand number and silently called it "effective stock", hiding the
inbound pipeline. **Resolved by the 4-leaf decomposition** (Chunks 1/2/4): effective stock is now the
sum of four drillable component leaves — `on_hand`, `in_transit`, `scheduled_po_inbound`, `returns` —
that sum to `effective_stock` *by construction* (`computeStockBreakdown` → `EffectiveStockTrace`). The
X-Ray tree exposes each component with its own provenance, so a planner sees exactly which inbound
supply the number leans on. Absent optional source files read honestly as `defaulted`, never a
fabricated `real`.

*Verified by:* `engineTrace.test.ts`, `transferTree.test.ts`, `raisePoTree.test.ts` (the 4 leaves sum
to the rec/input effective stock).

## Double-count — RESOLVED

Before the unified ledger, the same PO could be summed from both `scheduled_pos.csv` and `open_pos.csv`.
**Resolved by Chunk 0**: one ledger, status-routed, **single-count by construction** — `open` adds to
`open_po_qty`, `scheduled`/`in_transit` add to `effective_stock`, `received`/`cancelled`/`expired` add
to neither. A PO can only match one branch.

*Verified by:* `purchaseOrders.test.ts` ("single-count by construction — one SKU×node, all statuses at
once": effective = on-hand + scheduled + in_transit; `open_po_qty` = only the open POs).

## ⚠-F3 — "are open POs confirmed supply?" — SIGNED OFF: NO

**Open POs are NOT confirmed supply.** A vendor has acknowledged the order but nothing is committed to
arrive on a date we can plan against. Treatment:

- **Excluded** from `effective_stock` and therefore from **projected DOH** — we do not let an
  unconfirmed order make a node look healthier than it is.
- **Counted** in `open_po_qty`, which is **subtracted** inside `raise_po_qty = max(0, order_up_to_level
  − effective_stock − open_po_qty)` — so an existing open order prevents us from **double-ordering**.
- **Drives `schedule_appointment`**: when an open PO already covers the norm, the recommended action is
  to pull it in (book an inbound appointment), not to raise a fresh PO.
- **Valid only until expiry** — see below.

The asymmetry is deliberate: an open PO is too soft to *raise* a node's stock position, but real enough
to *suppress* a redundant new order. That is the conservative, non-double-counting stance.

## `expired` ≡ `cancelled` in planning; DISTINCT for analytics

An open PO whose `expiry_date` has passed is no longer a credible supply signal. In **planning
treatment** an `expired` PO is identical to `cancelled`: excluded from `effective_stock`, from
`open_po_qty`, from `schedule_appointment`, and from recommendations. It therefore stops suppressing
new orders — which is correct, because the supply it represented is gone.

`expired` is kept as a **distinct status** (not merged into `cancelled`) because the *reason* matters
for analytics: a cancelled PO is a decision; an expired PO is a **vendor-reliability** signal (the
vendor let a committed order lapse). Keeping them separate preserves that signal for later
vendor-scorecard work.

**Auto-expiry scope:** auto-expiry applies to **OPEN POs only** (`open`/`created`). A `scheduled`,
`in_transit`, or `received` PO is never auto-expired even if its date has passed — those represent
supply that is already moving or arrived, and a stale date does not retract them. An explicit
`expired` status in the CSV is also accepted and retained.

*Implemented + verified in Step 0c* (`purchaseOrders.test.ts` expiry cases).
