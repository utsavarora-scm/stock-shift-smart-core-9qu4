# Remediation Plan — Action Center + Inventory Bands

**Status:** Draft for review (supersedes the separate Stockout Watch / Excess Radar Step-2 build where noted)
**Trigger:** Reframe the at-risk screens around Safety Stock / Reorder Point bands and a per-SKU **action-recommendation agent**; add an explicit safety-stock input; correct the excess threshold.

---

## 0. Decisions captured (from review)

1. **One action-centric page** named **"Action Center"** (merge Stockout Watch + the proposed "Actions Required") with segment filters: **Critical (below SS)** and **Reorder (below ROP)**.
2. **Per-SKU action recommendation** by a decision waterfall driven by stocking level (local + national).
3. **Agent recommends & escalates only.** Critical → human-in-the-loop. Non-critical → offer **Review (explainability)** or **Proceed (auto-execute)** — *auto-execute deferred / gated*.
4. **Explicit `safety_stock` input in DAYS** per SKU-node (SS_units = SS_days × forecast demand); overrides the norm-derived proxy.
5. **Excess corrected to effective `stock > norm × 2`.**
6. **EFFECTIVE stock = on-hand + initiated transfer-in (in-transit) + scheduled POs.** Already produced by `buildEffectiveInputs`.
7. **`ROP = norm`** (= existing `holding_norms.min_doh × d̄`). The reorder band is simply **below norm**.
8. **PO order-up-to target ≠ norm.** Target `S = (norm_days + review_freq_days) × d̄`. Review frequency (like SS) should eventually be derived from historical scheduling data (indirectly capturing MOQ); **for now a review-frequency selector** (default weekly) drives it.
9. **Open POs ledger (`open_pos.csv`)** = all **non-cancelled** POs not yet scheduled (created / in-progress / unscheduled). Distinct from `scheduled_pos` (appointment booked → already in effective stock).
10. **National sufficiency** for a SKU = `national_effective_stock ≥ 1.5 × Σ(norm_units per node)`.
11. **Per-band action taxonomy:**
    - `below_ss` (**Critical**) → escalate; **HITL manual review/approve**.
    - `below_norm` (**Reorder**) → reason **schedule / order-top-up / transfer**, by national cover.
    - `healthy` → **PO review** (top-up toward `S` if a review is due & below `S`) or do nothing.
    - `excess` → **redeploy (transfer) or liquidate**, by network stock level.

---

## 1. Inventory-band model (lib/metrics.ts)

Single governed definition (§7.9). Per SKU-node, with `d̄` = avg daily forecast demand:

- **Effective stock** = on-hand + initiated transfer-in (in-transit) + scheduled POs. Already produced by `buildEffectiveInputs`; NodeState `current_stock` is already effective.
- **SS (Safety Stock)** = `safety_stock_days × d̄` if provided, else `min_doh × d̄` fallback. *(SS days is the new input; should be < norm_days.)*
- **norm / ROP** = `min_doh × d̄` (existing `holding_norms` input). Reorder point **is** the norm.
- **PO order-up-to target** `S = (norm_days + review_freq_days) × d̄` — the level a PO restores to (norm plus one review period of cover). `review_freq_days` from the selector.
- **Excess ceiling** = `norm × 2`.

**Bands — classified by strict priority (robust even if SS ≥ norm by misconfiguration):**

| # | Band | Condition (on effective stock) | Action lane |
|---|---|---|---|
| 1 | `below_ss` | `eff < SS` | **Critical** → escalate / HITL approve |
| 2 | `below_norm` | `eff < norm` | **Reorder** → schedule / order-top-up / transfer |
| 3 | `excess` | `eff > norm×2` | **Overstock** → redeploy / liquidate |
| 4 | `healthy` | otherwise (`norm ≤ eff ≤ norm×2`) | **PO review** or nothing |

> Re-routing/relabel, not new engine math (PRD §9). The rebalancer still generates transfer candidates on its `min_doh` trigger; the Action Center uses these bands for segmentation and `actionPlanner` for the recommended action.

**National rollup (new):** for each SKU in scope, `national_effective_stock = Σ eff_stock(node)`, `national_norm_units = Σ(min_doh×d̄ per node)`. **`national_sufficient = national_effective_stock ≥ 1.5 × national_norm_units`.** Also expose `national_cover_days`. Computed in `fulfillment.ts` (already iterates every node×sku) and **stamped onto the persisted non-healthy NodeState rows + recommendations** (bounded set — no 100K-row blowup).

---

## 2. New inputs

### 2a. `safety_stock.csv` (days)

| Column | Req | Notes |
|---|---|---|
| `node_id` | ✓ | |
| `sku` | ✓ | |
| `safety_stock_days` | ✓ | **In DAYS.** SS_units = `safety_stock_days × forecast demand`. Overrides the `min_doh` fallback. |

### 2b. `open_pos.csv` (raised-but-not-scheduled PO ledger)

| Column | Req | Notes |
|---|---|---|
| `po_id` | ✓ | |
| `node_id` | ✓ | Destination |
| `sku` | ✓ | |
| `qty` | ✓ | Open quantity |
| `raised_date` | | |
| `vendor_id` | | |
| `status` | | default `open` |

- Contains **all non-cancelled** POs not yet scheduled (created / in-progress / unscheduled). Distinct from `scheduled_pos` (appointment booked → counted as scheduled inbound / effective stock). Open POs are **not** in effective stock — supply on paper awaiting an inbound appointment.
- Used by `actionPlanner` to choose **Schedule Appointment** (open PO exists & would cover norm) vs **Order Top-up** (no/insufficient open PO).
- Both inputs optional; wire into `planningV2` normalize, V2 templates + guide, DashboardSection config, one-click samples.

---

## 3. Action-recommendation agent (deterministic) — lib/actionPlanner.ts

Pure function (numbers from tools; LLM only explains on demand, §7.6). For each at-risk SKU-node it emits one **recommended action** + rationale + severity + `auto_eligible`.

**Shared signals** (effective stock already includes scheduled inbound + initiated transfers):

```
nationalSufficient = national_effective_stock ≥ 1.5 × national_norm_units   (§1)
hasOpenPO          = open_pos ledger has a non-cancelled PO for this node-sku
openPOcoversNorm   = eff_stock + open_po_qty ≥ norm
viableTransfer     = a feasible transfer source exists (engine transfer candidate)
topUpQty           = max(0, S − eff_stock − open_po_qty)   where S = (norm_days+review_freq)·d̄
reviewDue          = periodic-review tick is due for this node-sku (review_freq selector)
```

**Per-band waterfall:**

```
below_ss  → severity CRITICAL → ESCALATE (HITL manual review/approve).
            Compute & show the best remediation alongside (from below_norm logic).

below_norm→ a. hasOpenPO AND openPOcoversNorm        → SCHEDULE_APPOINTMENT
            b. nationalSufficient AND viableTransfer → TRANSFER (rebalance; protect working capital)
            c. !nationalSufficient                   → ORDER_TOPUP (raise PO of topUpQty toward S)
            d. else                                  → TRANSFER if viableTransfer, else ORDER_TOPUP

healthy   → reviewDue AND eff < S → PO_REVIEW (suggest top-up of topUpQty); else DO_NOTHING

excess    → network has same-SKU need reachable → REDEPLOY (transfer out); else LIQUIDATE
```

**Outputs per row:** `{ action: 'escalate'|'schedule_appointment'|'transfer'|'order_topup'|'po_review'|'redeploy'|'liquidate'|'none', severity, rationale, qty?, auto_eligible, decision_brief_ref }`.

**Data sources:**
- `nationalSufficient` → §1 national rollup (`≥ 1.5 × Σ norm_units`).
- `hasOpenPO` / `openPOcoversNorm` → **new `open_pos.csv` ledger** (§2b).
- Transfer feasibility/cost → existing `transfer` / `vendor_replenishment` candidates + DecisionBrief.
- `reviewDue` / `S` → review-frequency selector (default weekly).

**Known data gaps (flagged, not faked):**
- **Inbound appointment availability** (warehouse_capacity not persisted per run) → `SCHEDULE_APPOINTMENT` is recommended but availability isn't validated here; that validation belongs to the deferred **Inbound & Capacity** screen.
- Auto-execution of `RAISE_PO` / `SCHEDULE_APPOINTMENT` → **deferred / gated** (see §6).

---

## 4. Action Center page (replaces Stockout Watch; absorbs "Actions Required")

Single screen, nav id `actions` (label **"Action Center"**), under Command Center: *Briefing · Action Center · Excess Radar · Control Tower*.

- **Segment buttons:** `Critical (below SS)` · `Reorder (below norm)` · `Healthy (PO review)` · `All` — plus the global dimension filters. (Excess is handled on the separate **Excess Radar** screen.)
- **Review-frequency selector** (Daily / Weekly / Fortnightly / Monthly, default Weekly) — sets `review_freq_days`, driving the order-up-to level `S`, `topUpQty`, and which healthy rows surface a PO-review top-up.
- **Source:** NodeState rows (all non-healthy bands + healthy rows due for review), joined to recommendations (action + DecisionBrief) and the action-planner output.
- **Row:** SKU · node · band badge · stock vs **SS / norm** · national cover · **Recommended Action** (escalate / schedule appt / transfer / order top-up / redeploy / liquidate) · qty · revenue-at-risk (or ₹ tied for excess) · confidence.
- **Per-row controls:**
  - **Critical (below SS):** `Escalate` — HITL manual review/approve. No auto path.
  - **Non-critical:** `Review` (expand DecisionBrief explainability — reuses the built BriefView) · `Proceed` (would auto-raise PO / start inbound scheduling — **rendered but gated/disabled "deferred"**, wired to the dormant `auto_execute_eligible` seed).

**Excess Radar:** kept as a **separate screen** (decision confirmed). Its threshold base moves to `norm×2` and its disposition aligns to the taxonomy (redeploy / liquidate by network level; Hold retained for "shortfall exists but unreachable"). Action Center covers `below_ss` / `below_norm` / `healthy`.
- Bulk select + CSV export carried over from the Stockout Watch build.

The `StockoutWatchSection` I built is refactored into `ActionCenterSection` (DecisionBrief view, selection, export, confidence column all reused).

---

## 5. Briefing + Excess updates

- **Briefing tiles/queue** re-expressed in bands: **Critical (below SS)** count and **Reorder (below ROP)** count; action queue links into Action Center pre-filtered to the matching segment.
- **Excess Radar:** threshold base corrected to **norm × 2**; threshold buttons become ×2 / ×3 / ×4 (or keep ×2 default). Disposition logic unchanged.

---

## 6. Explicitly deferred

- **Auto-execution** of PO raising and inbound-appointment scheduling (the `Proceed` path). UI affordance ships now (gated); execution later — activates the dormant `auto_execute_eligible` / `reversibility` / `value` seeds (§7.8).
- **Appointment-availability checking** → deferred **Inbound & Capacity** screen.
- **True LLM/agentic autonomy** → §7.11 Phase 4. Now: deterministic planner + grounded LLM explanation on `Review`.

---

## 7. Build sequence

1. `metrics.ts` — SS(days)/ROP/norm/bands (priority classify) + excess×2 + national-sufficiency helper.
2. New inputs — `safety_stock.csv` (days) + `open_pos.csv`: types, normalize, samples, templates, config.
3. `fulfillment.ts` — emit bands on effective stock + national rollup (`≥1.5×Σnorm`); stamp onto NodeState; update NodeState `position` enum (`below_ss|below_rop|healthy|excess`) + national fields.
4. `lib/actionPlanner.ts` — deterministic waterfall (open-PO ledger aware); stamp recommended action onto recs/NodeState at generation.
5. `ActionCenterSection` (refactor from StockoutWatchSection) + nav merge; remove standalone Stockout Watch nav.
6. Briefing tiles/queue → bands (Critical / Reorder counts); Excess threshold base → norm×2.
7. PRD update (§4 inputs, §6 screens, §7.8 wiring); re-verify with a run.

---

## 7b. Action Intelligence v2 + Action Center UX — **IMPLEMENTED**

> Enriched demo data in place. Items A–D built. UX pass added: check-all, smart filters (band / action / status), sort on every column, Unstage, **"Reorder" renamed "Replenish"**, color-themed bands (red/amber/green), button-styled Approve/Drop, and the three modes converted to **launchable workflow popups** (each with a headline explaining the classification + complete-the-flow buttons). Requires a dev-server restart per run (NodeState schema gained fields).

### A. `below_ss` — escalate is a *workflow flag*, not the action (open point)
Today `action='escalate'` hides the real recommendation in the rationale. Fix: **separate the action from the approval gate.** Every row computes its concrete recommended action (schedule / transfer / order_topup / bridge) via the same waterfall; `below_ss` additionally sets `requires_approval = true` (escalate) + `severity = critical`. The action column then reads e.g. **"Raise PO 400u — escalate"** or **"Transfer 240u + PO — escalate"**, so the planner sees *what* to approve, not just that it's critical.

### B. PO lead-time > transfer lead-time → recommend BOTH (bridge transfer + PO)
When fresh purchase is the network need (national short) but `vendor_lead_days > transfer_lt`, the gap leaves the node exposed during the vendor lead time. Recommend a **bridge**: transfer `(vendor_lead_days − transfer_lt) × d̄` units from a viable source to cover the gap, **AND** raise the PO / schedule the appointment. New composite action `bridge_transfer_plus_po` with both quantities. Avoids carrying transfer cost when the real need is replenishment, while protecting service during the lead-time gap.

### C. Economic gating — uneconomical transfer → purchase
The transfer branch currently fires on `nationalSufficient && viableTransfer` regardless of economics. Add: if **transfer cost/unit ≥ margin saved/unit** (or ≥ the procurement cost advantage), transfer is uneconomical → recommend **order_topup (purchase)** instead, citing the economics. (Demo SKU-D400: margin ₹3/u < ₹8/u inter-cluster transfer → buy. Until this lands, D400 will show *transfer*.) Signals: transfer `action_cost`/`lane_cost_per_unit` + `margin_saved` already on the recommendation/candidates.

### D. Action Center UX — three escalation-tiered bulk modes
Replace the per-row Escalate/Review/Proceed with **mode-driven bulk operations**, selectable by confidence / action type:
- **Auto-pilot** — stage `auto_execute_eligible` actions for automation (generate/top-up POs → PO queue, move to scheduling flow/queue, approve transfers), especially where it is the only/most logical next step. *Staging only this phase; actual execution deferred (§6).*
- **Critical Review** *(high escalation)* — for `requires_approval` / `below_ss` / low-confidence: explain + recommend + **manual per-flow approval**.
- **Analyse** *(low escalation)* — explain + recommend + **bulk / multi-select / one-by-one approve or drop**.

UI: confidence-banded selection (e.g. "select all high-confidence reorders"), a mode toggle, per-mode bulk buttons, and a staged-actions tray. Ties to the dormant `auto_execute_eligible` / `confidence` / `reversibility` seeds (§7.8). Auto-execution stays gated/deferred; this phase delivers selection, staging, and approval UX.

---

## 8. Resolved decisions / standing assumptions

1. Page name **"Action Center"** — confirmed.
2. Open POs come from a **dedicated `open_pos.csv` ledger** (§2b) — confirmed; not inferred from candidates.
3. **National sufficiency = `national_effective_stock ≥ 1.5 × Σ(norm_units per node)`** — confirmed.
4. `Proceed` auto-execute is **gated/disabled** this phase (deferred) — confirmed.
5. SS input in **days**; **`ROP = norm = min_doh`**; **PO order-up-to `S = (norm_days + review_freq) × d̄`** — confirmed.
6. Bands compare **effective stock = on-hand + initiated transfer-in + scheduled POs** — confirmed.
7. Open POs = **all non-cancelled / unscheduled** — confirmed.
8. **Review frequency** = selector (default **Weekly**), pending future derivation from historical scheduling data — confirmed.
9. **Excess Radar kept separate** (not folded) — confirmed. Threshold base → norm×2.
10. *Assumption:* `SCHEDULE_APPOINTMENT` is recommended without validating slot availability (deferred Inbound screen). Flag if you want it suppressed until availability is known.
