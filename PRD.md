# PRD v2 — Inventory Planning Command Center

**Status:** Draft for review (v2.1 — review revisions applied: restored Phase 2/4 + themes §7.1/§7.11; tightened DecisionBrief confidence formula; grounding fallback; deferred-screen specs; history options)
**Owner:** Utsav
**Scope:** Evolve the existing inventory *rebalancing* tool into an inventory planner's *command center*, on a *decision-quality foundation*. Documents (A) everything that exists today, (B) the 3 command-center screens being built now, (C) the research-driven enhancement themes and a phased roadmap.

**Two tracks:**

- **Track A** = ships within the current deterministic-JS + LLM-annotation stack.
- **Track B** = needs new infrastructure (probabilistic engine, event feeds, autonomy) — staged later.

**Build now = the 3 screens + Phase 0 foundations** (folded in, near-zero extra scope). Phases 1/3 are specified, not built now.

---

## 1. Vision & Persona

### 1.1 The persona

The **head of inventory planning** (and their analyst team) at a company with hundreds of thousands of SKUs, ~10 business units, ~100 categories, and a 2-tier fulfillment network of ~20 fulfillment centers. They open this tool every morning to answer, in order:

1. **What is my stock situation right now?** (availability vs norm, by zone/cluster, filterable by BU / vertical / category / seller)
2. **What is going to stock out, and what is in excess?**
3. **What actions must I take today** — which transfers to raise, which POs to plan, and **for each shortfall, should I buy or transfer?**
4. **What is inbound today**, and **can my fulfillment centers physically receive it?**
5. **When something was missed — why?** (loss attribution) and **what's the highest-leverage fix?**

Their north-star metrics are **Cluster Fulfillment** and **Zonal Fulfillment** — maximized while keeping inventory optimal (neither starving nor bloated).

### 1.2 The shift this PRD makes

| From (today)                                   | To (this PRD)                                                |
| ---------------------------------------------- | ------------------------------------------------------------ |
| "Upload 5 CSVs → get transfer recommendations" | "Open in the morning → know exactly what needs attention"    |
| Data-entry-first                               | Situation-awareness-first (loads last run)                   |
| One workflow (rebalancing)                     | Assess → Prioritize → **Decide (with a brief)** → Execute → **Learn** loop |
| Fulfillment metrics buried in recommendations  | Cluster/Zonal Fulfillment first-class, always-visible        |
| Exceptions as flat flags                       | **Loss-attribution waterfall** — named drivers per miss      |
| LLM rationale free-floating                    | **Grounded** to a typed DecisionBrief; numbers only from tools |
| Definitions scattered across files             | **One metric registry** every screen/engine imports          |

### 1.3 Domain model — the network

- **Deep reserve (`tier = deep`)** — serves an entire **zone** (e.g., Bangalore/South, Delhi/North, Kolkata/East, Mumbai/West). Can fulfill any cluster in its zone.
- **Forward reserve (`tier = forward`)** — cluster-level warehouse with a parent deep reserve (e.g., Lucknow → Delhi). Serves **only its own cluster**; cannot fulfill cross-cluster.
- **Cluster** — city-level demand/stocking unit. Each forward reserve maps to one cluster; a deep reserve has its own home cluster *and* serves the whole zone.
- **Zone** — region served by one deep reserve.

**Cluster Fulfillment %** = share of a cluster's demand fulfilled from the **same cluster's** warehouse.
**Zonal Fulfillment %** = share fulfilled within the **same zone** (own cluster *or* the zone's deep reserve), i.e. without escalating cross-zone / to procurement.

> These are **fulfillment** (order-fulfillment attribution) metrics, deliberately **not** "fill rate" (vendor/supplier performance).

---

## 2. Current State — What Exists Today

### 2.1 Stack & runtime

- **Next.js 14 App Router**, single-page shell [app/page.tsx](app/page.tsx). Compute is **client-side**; the LLM is a post-hoc annotator only.
- **MongoDB via Mongoose**, cached on `globalThis.mongoose` ([lib/db.ts](lib/db.ts)). Port **3333**. No test framework.
- **OpenRouter** LLM proxy [app/api/agent/route.ts](app/api/agent/route.ts) (`MOONSHOT_API_KEY` = OpenRouter key).

### 2.2 Inputs (CSV)

**5 core (mandatory)** — [DashboardSection.tsx](app/sections/DashboardSection.tsx):

| File                 | Required columns                                             |
| -------------------- | ------------------------------------------------------------ |
| `cluster_definition` | `node_id, node_name, node_type, cluster_id` (+ optional `latitude, longitude`) |
| `inventory_snapshot` | `node_id, sku, current_stock`                                |
| `holding_norms`      | `node_id, sku, min_doh`                                      |
| `demand_forecast`    | `node_id, sku, date, forecast_qty`                           |
| `lead_times`         | `source_node_id, dest_node_id, lead_time_days`               |

**V2 advanced (optional)** — [lib/planningV2.ts](lib/planningV2.ts), [lib/v2InputGuide.ts](lib/v2InputGuide.ts): `scheduled_pos`, `in_transit_transfers`, `adjustment_assumptions`, `sku_economics` (`asp, margin_pct, pack_size, moq, vendor_*`), `warehouse_capacity`, `category_mix_constraints`, `lane_overrides`, `execution_outcomes`.

> **Data gaps for the research themes:** inputs are **single-snapshot**, not time-series. There is **no forecast-vs-actual history, no SOH-over-time, no lead-time history**. `node_type` is free-text (no zone/tier/parent). No BU/vertical/seller. These constrain which research items are feasible without new inputs (called out per theme in §8).

### 2.3 The engine (client-side)

- **Core rebalancer** [lib/rebalancer.ts](lib/rebalancer.ts): projected DOH per `(node,sku)`; shortfall if `< norm_doh`; greedy source pick (shortest lead time, then largest surplus); priority `shortfallSeverity×0.5 + demandVelocity×0.3 − ltPenalty×0.2`; top 50; emits `no_feasible_source`, `high_risk_sku`, `circular_risk`.
- **V2 enrichment** [lib/planningV2.ts](lib/planningV2.ts): folds inbound POs/in-transit into effective stock, applies adjustments + lane overrides; builds **alternative candidates** (`transfer`/`expedite_po`/`vendor_replenishment`/`do_nothing`) each with `action_cost`, `gmv_protected`, `net_benefit` — the existing **buy-vs-transfer** support; raises V2 insights (`inbound_po_arriving_soon`, `excessive_transfer_cost`, `warehouse_capacity_blocked`, …).
- **Limitation:** surplus/excess computed transiently ([rebalancer.ts:169](lib/rebalancer.ts#L169)) and **discarded**; raw inputs/full grid never persisted → drives NodeState (§4.3).
- **No binding constraint / shadow prices** — it's a greedy heuristic, not a solver (relevant to DecisionBrief depth, §7.5).

### 2.4 Persistence & API

Lazy-getter models [models/](models/): `Run`, `Recommendation`, `Exception`, `Insight`, `RecommendationCandidate`, `OptimizedPlan(Line)`, `ExecutionOutcome`, `Scenario`, `PlanningJob`, `Schedule`. Routes `GET=POST=PUT=DELETE=handler`, `{success,data}`. No auth. `Run` stores summary + value totals + `input_manifest` (filenames only, **not data**). `Recommendation` has `candidate_actions[]`, `gmv_protected`, geo — **no dimensions, no DecisionBrief** today.

### 2.5 Screens (9 nav, [app/page.tsx:76](app/page.tsx#L76))

Dashboard, Recommendations, Scenarios, Optimized Plan, **Control Tower** (post-decision: GMV/net-benefit/execution outcomes), Visualizations, Pivot Builder, History, Compare.

### 2.6 UI conventions (must match)

Inline components in `app/sections/*`; shadcn/ui only in `components/ui/`; `lucide-react`; cards `border shadow-none rounded-sm`; `THEME_VARS`; iframe-safe `copyToClipboard`/`fetchWrapper`.

---

## 3. What's Being Built Now — Summary

1. **Morning Briefing** — situation-awareness landing (loads last run).
2. **Action Center** — bands-driven action worklist (escalate / transfer / bridge+PO / purchase / schedule / PO-review) with three workflow popups.
3. **Excess Radar** — overstock & redeployment.

Backed by: **SKU Master** input, **extended cluster_definition** (zone/tier/parent), **NodeState** snapshot collection, **fulfillment simulation**, dimension denormalization — **plus Phase 0 foundations** (metric registry, DecisionBrief + confidence, grounded annotator, censored-demand flags, dormant autonomy fields).

**Deferred screens (specified):** Network Map, Decision Workbench, Inbound & Capacity.

---

## 4. Data Layer Changes

### 4.1 NEW input — `sku_master.csv`

| Column        | Req  | Notes                                    |
| ------------- | ---- | ---------------------------------------- |
| `sku`         | ✓    | Join key                                 |
| `bu`          |      | Business unit                            |
| `vertical`    |      | Industry-standard tier above category    |
| `category`    |      | Overrides/fills `sku_economics.category` |
| `seller_type` |      | FBF / Marketplace / Direct               |
| `seller_id`   |      | Specific seller                          |
| `brand`       |      |                                          |
| `description` |      | Display                                  |

- One row per SKU. Filter hierarchy **BU › Vertical › Category** + independent **Seller Type / Seller ID**. New optional input + one-click sample. Missing → `"Unmapped"`, excluded from value metrics.

### 4.2 EXTENDED input — `cluster_definition.csv`

Add optional `zone`, `tier` (`deep`/`forward`), `parent_node_id` (backward compatible). If absent → best-effort derivation, **flagged low-confidence** (fulfillment shown with "derived hierarchy" caveat). Sample updated.

### 4.3 NEW collection — `NodeState` (per run)

One row per `(run_id, node_id, sku)`: keys + `node_name, cluster_id, zone, tier, parent_node_id` + denormalized `bu, vertical, category, seller_type, seller_id` + `current_stock` (EFFECTIVE: on-hand + scheduled inbound + initiated transfer-in) `, norm_doh, avg_daily_demand, projected_doh, surplus_qty, shortfall_qty, availability_pct, asp, excess_value, risk_value, position(below_ss|below_norm|healthy|excess)`. **Plus the action/remediation fields (§4.8):** `safety_stock_units, norm_units, national_cover_days, national_sufficient, open_po_qty, recommended_action, action_qty, bridge_qty, action_severity, requires_approval, transfer_cost_per_unit, margin_per_unit, vendor_lead_days, transfer_lt, auto_execute_eligible`. New [models/NodeState.ts] + `/api/node-states`. **Persists non-healthy positions + review-eligible healthy rows** (within `MAX_REVIEW_FREQ_DAYS` above norm); volume guard at 100K+ SKUs, cap logged not silent.

### 4.4 Denormalization onto Recommendation

Add `bu, vertical, category, seller_type, seller_id, zone, tier` to Recommendation + write path. Powers the Action Center & global filters with no join.

### 4.5 Fulfillment simulation — `lib/fulfillment.ts` (NEW)

Demand-allocation waterfall over the horizon using `zone/tier/parent_node_id` on **post-pipeline effective stock**:

1. same-cluster stock → demand = **cluster-fulfilled** (+ zone-fulfilled);
2. residual → parent deep reserve (same zone) = **zone-fulfilled** only;
3. residual beyond zone = neither.
   Outputs `cluster_fulfillment_pct` (cluster + network), `zonal_fulfillment_pct` (zone + network), zone×tier availability rollup. Persisted as run aggregates. Pure, deterministic, no LLM.

### 4.6 Run model additions

`cluster_fulfillment_pct, zonal_fulfillment_pct, availability_pct, total_excess_value, total_risk_value, total_nodestates, hierarchy_derived, zone_rollups, prev_run_id`.

### 4.7 NEW inputs — `safety_stock.csv` + `open_pos.csv`

- **`safety_stock.csv`** (`node_id, sku, safety_stock_days`) — SS in **days**; `SS_units = days × demand`. Sets the critical floor; missing rows fall back to `min_doh` as the SS proxy (until statistical SS lands, §7.2).
- **`open_pos.csv`** (`po_id, node_id, sku, qty` + `raised_date, vendor_id, status`) — ledger of **all non-cancelled, not-yet-scheduled** POs. Distinct from `scheduled_pos` (which carry an appointment and count as effective stock). Drives Schedule-Appointment vs Raise-PO.
- Both optional; wired into normalize, V2 templates/guide, upload config, one-click samples.

### 4.8 Inventory bands & action intelligence (`lib/metrics.ts`, `lib/actionPlanner.ts`)

**Bands** on EFFECTIVE stock (single definition in `lib/metrics.ts`): `below_ss` (`eff < SS`), `below_norm` (`< norm`, ROP = norm = `min_doh×demand`), `excess` (`> norm×2`), else `healthy`. Order-up-to level `S = (norm_days + review_freq_days) × demand`; **review frequency is a planner selector** (default Weekly). National sufficiency = `national_effective_stock ≥ 1.5 × Σ(norm_units)`.

**Action agent** (deterministic, `lib/actionPlanner.ts`) — one recommended action per SKU-node, recommends + escalates (never auto-executes):
- `below_ss` → escalate **gate** (`requires_approval`), still showing the concrete remediation action.
- Reorder waterfall: open-PO-covers-norm → **schedule_appointment**; national-sufficient + economical transfer → **transfer**; vendor LT > transfer LT → **bridge_transfer_plus_po** (transfer the LT-gap + PO); else → **order_topup** (purchase). **Economic gating:** transfer only when `cost/u < margin/u`, else purchase.
- `healthy` → **po_review** (top-up toward `S` if a review is due) or none. `excess` → **Excess Radar** (redeploy/liquidate).

> The full derivation, the agentic UX, and deferrals live in [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md) (§1–§8, marked **IMPLEMENTED**).

---

## 5. Navigation & Information Architecture

```
COMMAND CENTER          PLANNING                 ANALYTICS
  Briefing      (new)     Data & Run (=Dashboard)   Visualizations
  Action Center (new)     Recommendations           Pivot Builder
  Excess Radar  (new)     Scenarios                 History
  Control Tower           Optimized Plan            Compare
```

- Default landing = **Briefing**. Dashboard → **"Data & Run"** under Planning.
- **Persistent metric strip** (all screens): **Cluster Fulfillment %**, **Zonal Fulfillment %** + Δ vs previous run, each shown **against a target line** (planner-set service target; until service tiers land in §7.2, defaults to a norm-based availability target) so the always-visible metric is decision-referenced, not just a number.
- **Global filter bar** (BU / Vertical / Category / Seller Type / Zone) — global state; data-less dimensions hidden, not faked.
- Briefing = pre-decision; Control Tower = post-decision.

---

## 6. Screen Specs (Building Now)

### 6.1 Morning Briefing

Loads `runs[0]` + NodeState aggregates + recs + insights on mount; empty-state CTA → Data & Run.

1. **Health tiles** — Availability vs norm, Stockout risk (<7d count), Excess value ₹, **Cluster Fulfillment %**, **Zonal Fulfillment %**, each with Δ.
2. **Today's Action Queue** — Transfers / POs to plan (from `vendor_replenishment` candidates) / No-feasible-source / Circular-risk; each a launch point; filtered.
3. **Loss-Attribution panel** *(Phase 1, §7.4)* — network-level waterfall of *why demand was missed* (forecast error / PO delay / vendor unavailable / capacity block / no source). Placeholder card in the 3-screen build; populated when §7.4 lands.
4. **Inbound Today** — per node appts, scheduled units, inbound capacity, util %, ⚠ >100%. Read-only preview of deferred Inbound screen.
5. **Zone × Tier availability heatmap** + per-zone fulfillment %.
6. **Top-10 exceptions** — SKU, node, DOH, recommended action, one-line why (grounded, §7.6); row → Action Center.

Tiles use the bands: **Critical (below SS)** count + **Replenish (below norm)** count.

### 6.2 Action Center *(merged Stockout Watch + Actions Required — PRD remediation §4/§7b)*

Action-centric worklist over the bands (§4.8). Sourced from NodeState (`below_ss / below_norm / healthy`) joined to recommendations (DecisionBrief + transfer viability), with the action recomputed live as the **review-frequency selector** changes.

- **Columns:** ☐ | SKU | Node | **Band** (color-themed: Critical=red, Replenish=amber, Healthy=green) | Eff / SS / Norm | Nat. cover | **Recommended Action** (schedule / transfer / bridge+PO / raise-PO / PO-review, with `approve` gate on critical) | Rev@Risk | Confidence | **Disposition** (Approve / Drop buttons + undo).
- **Smart filters:** Band / Action class / Status (pending·approved·dropped·staged); **sort on every column** (asc/desc); **check-all**; row cap with "refine filters" note for 1000s of rows.
- **Bulk bar:** Approve · Drop · Stage · **Unstage** · Export. **Staged tray** grouped by action type (Export queue / Unstage all / Execute — *gated, deferred*).
- **Three workflow popups** (launch buttons, not tabs) — each with a headline explaining the classification + complete-the-flow buttons:
  - **Auto-pilot** — stage logical/only next-step actions for automation (execution deferred).
  - **Critical Review** — below-SS items, manual per-row approval (HITL).
  - **Analyse** — review + bulk/one-by-one approve or drop.
- Per-row expand → grounded **DecisionBrief** (§7.5/§7.6). Excess positions are handled on Excess Radar.

### 6.3 Excess Radar

NodeState `position=excess` rows (effective stock `> norm×2`). Threshold selector norm×{2/3/4}; Σ ₹ tied. Columns: SKU | Node | Zone/Tier | DOH | Excess Qty | ₹ Tied | Disposition (**Redeploy** within cluster/zone per forward-can't-serve-cross-cluster rule / **Hold** if shortfall exists but unreachable / **Liquidate** if no network demand). Redeploy targets = the Action Center's transfer destinations.

### 6.4 Deferred screens (specified, not built now)

- **Network Map** — visual 2-tier topology (deep spine, forward nodes hanging off their parent), nodes colored by health, transfer flows as arrows (width = qty); node drill-down (availability, cluster fulfillment, inbound, open transfers). Encodes the forward-receives-only-from-parent-deep rule.
- **Decision Workbench** — per-shortfall **decision card** rendering the existing `candidate_actions[]`: Transfer vs Buy, with surplus / lead-time / cost / MOQ, a plain-language firing rule, and Accept/Override/Skip/Split; tabs Decision Queue / Transfer Batch / PO Batch; consumes the Action Center's batches. **This is the front-end of the Phase-2 optimization core (§7.1)** — the 4-variable decision it surfaces becomes a real joint solve once the optimizer lands.
- **Inbound & Capacity** — per-node receiving load vs capacity, breach detail with defer suggestions and downstream DOH impact, transfer-inbound vs PO-inbound split. Briefing's Inbound panel (§6.1) is its read-only preview.

---

## 7. Research-Driven Decision-Quality Enhancements

> Theme IDs preserved from the research addendum. Tags: **[Track, Phase]**. Each: *Research → PRD today → Gap → Recommendation (+ data prerequisites)*.

### 7.9 Semantic / metric layer **[A, Phase 0–1]** — *foundation, do first*

- **Research:** "single most important non-negotiable foundation" — one governed definition of every metric.
- **Today:** definitions scattered across `rebalancer` / `fulfillment` / `planningV2`.
- **Gap:** definition drift as screens multiply.
- **Recommendation [A]:** extract **`lib/metrics.ts`** as the *only* place DOH, availability, surplus, cluster/zonal fulfillment, risk/excess value are defined; all screens + engine import from it. Seam for a future semantic layer / agent grounding.

### 7.6 Grounding the LLM narrative **[A, Phase 0]**

- **Research:** "Numbers come from tools, full stop." Traceable claims; abstain on ambiguity; **replication analysis** (GenAI non-deterministic).
- **Today:** annotator is post-hoc (good) but not constrained to computed objects.
- **Recommendation [A]:** constrain the annotator to **only restate fields from the DecisionBrief / computed objects** (template-grounded prompt, no free-floating quantities). Add a **replication spot-check** at **run level on a sample** (not per-SKU — bounds cost): run the annotation N times; if claimed numbers vary, **suppress the LLM prose and fall back to the deterministic brief**, and log the instability.

### 7.5 Explainability depth & the DecisionBrief **[A→B, Phase 0–2]**

- **Research:** every rec carries inputs used, **binding constraint**, alternatives, **sensitivities** ("what would change it" — solver duals), immutable trace.
- **Today:** LLM rationale + candidates + an undocumented `confidence`.
- **Gap:** "why" is shallow (greedy heuristic has no duals), "what would change it" absent, confidence unexplained.
- **Recommendation [A, now]:** typed **`DecisionBrief`** on every rec — `inputs_snapshot` (a **minimal slice**: only the values used — stock, demand/d, norm, chosen-source surplus & lead time — **not** a full input dump, to keep the Recommendation doc small), `chosen_action`, `alternatives[]` (existing candidates), `drivers[]`, `binding_constraint`, and a documented `confidence`.
  - **`binding_constraint` (heuristic proxy):** the rejection reason that bound the choice — lead time / surplus / capacity / lane. This is **output instrumentation of the rebalancer, not a change to its math or priority formula** (cf. §9): the engine already evaluates these rejections transiently; Phase 0 captures and persists the *binding* one.
  - **`no_feasible_source` rows** (no `chosen_action`): the brief instead documents **why every candidate source was rejected** (per-source reason) — the most actionable brief of all.
  - **Confidence formula (documented, bounded 0–1):** a weighted, monotonic combination — higher with clearer `shortfall_severity`, larger `source_surplus_margin`, more `lead_time_slack` — scaled by `data_completeness`. **Any data-quality flag hard-caps confidence** (censored-demand-flagged SKU, derived hierarchy, missing economics, "Unmapped"): confidence can never read "high" on flagged data. `data_completeness` is fed by the §7.12 reconciliation report.
- **[B, later]:** true sensitivities ("what would change it") require solver duals / shadow prices — Track B, delivered with the Phase-2 optimizer (§7.1).

### 7.4 Loss-attribution / RCA waterfall **[A, Phase 1]** — *highest near-term ROI*

- **Research:** ranked **High impact / Low difficulty — start here.** Deterministic waterfall (forecast error / PO delays / vendor unavailability / promise-engine loss / FC spillage); agent only narrates + proposes the fix.
- **Today:** flat exceptions + one-line why; no decomposition.
- **Gap:** lowest-risk highest-ROI capability largely absent, though raw signals (forecast, PO status, lane overrides, capacity blocks, execution outcomes) already exist.
- **Recommendation [A]:** **`lib/lossAttribution.ts`** (pure, fulfillment.ts pattern) decomposes each missed-fulfillment/stockout into named drivers; **Briefing + Control-Tower waterfall panel**; LLM narration **bound to the computed waterfall object** (§7.6).
- **Data note:** "forecast error" and "promise-engine loss" drivers need forecast-vs-actual + order-promise data; absent those, attribute only the drivers we can compute (PO delay, vendor unavailable, capacity block, no source) and label coverage honestly.

### 7.7 The learning loop **[A, Phase 1]**

- **Research:** override → reason code → episodic memory → confidence recalibration; **adherence tracking is the flywheel that earns autonomy.**
- **Today:** approve/override + `execution_outcomes`, but no structured override reasons, no adherence %, no recalibration.
- **Recommendation [A]:** capture **structured override reason codes** (fixed taxonomy + free text); **Control-Tower adherence view** — per recommendation type, % followed + realized vs predicted (`gmv_protected` vs actual). Includes **planned-vs-actual fulfillment reconciliation** (addresses §8.1 baseline-reality discipline).
- **Data note:** realized-outcome reconciliation needs `execution_outcomes` populated over time (already an input; depends on usage).

### 7.2 Uncertainty & probabilistic forecasting **[A→B, Phase 1–2]**

- **Research:** P10/P50/P90 demand + lane lead-time variance feed safety stock & scenarios. "Deterministic core, probabilistic edges."
- **Today:** single `forecast_qty`; static `min_doh`.
- **Gap:** static DOH over/under-protects by volatility.
- **Recommendation [A, uncertainty-lite]:** compute **SS = z·√(σ_d²·L + d̄²·σ_L²)**, **ROP = d̄·L + SS** with a planner-set **service tier (A/B/C)**; surface **alongside** `min_doh` (don't replace).
- **Data prerequisite (blocking):** needs σ_d (from forecast-vs-actual error history) and σ_L (lead-time history) — **not in current single-snapshot inputs.** Two ways to satisfy this without a new external feed: (a) **accumulate run-over-run snapshots** (Runs/NodeState are already persisted) into a poor-man's time series; (b) an **interim fallback** — an assumed coefficient of variation (CV) per ABC/velocity band — so uncertainty-lite ships in a *degraded-but-useful* state rather than framework-only. **Gate the full-fidelity version on history arriving;** show a "needs history / interim CV" state until then.

### 7.3 Demand unconstraining (censored demand) **[A→B, Phase 1]**

- **Research:** stockouts truncate observed demand → spiral-down. Recover true demand (EM/PD, pre-stockout extrapolation, comparable-SKU imputation). **Exclude missing-SOH windows** rather than treating as zero (the SKU-572048 trap). Quick win (M effort / H impact).
- **Today:** absent; `adjustment_assumptions` covers returns/cancellations only.
- **Gap:** demand inputs biased downward exactly on SKUs that stock out → whole command center inherits the bias.
- **Recommendation [A, detect & flag — Phase 0]:** data-quality pass detects lost-sales signatures (near-zero SOH + truncated sales) and **missing-SOH windows**; flags affected SKU-nodes; **excludes** uninterpretable windows from rate calcs. Fits existing validation pattern.
- **Recommendation [A, reconstruct — Phase 1]:** pre-stockout rate extrapolation + comparable-SKU imputation for the long tail.
- **Data prerequisite:** detection/reconstruction need **SOH-over-time + sales history** — not in current single-snapshot inputs. Phase 0 flag works on whatever history exists; full reconstruction gated on time-series input.

### 7.8 Autonomy seeds **[A→B, Phase 0 seed → later]**

- **Recommendation [A, Phase 0]:** add **dormant** schema fields on Recommendation — `reversibility`, `value`, `auto_execute_eligible` — populated but unused, so a future autonomy tier (auto-execute low-risk/low-value/reversible actions) can be enabled without a migration. No behavior now.

### 7.10 Scenario, resilience & disruption **[B / A→B, Phase 3]**

- **Research:** digital-twin baseline → Monte-Carlo across disruption variants → ranked mitigation brief; TTR/TTS/REI/WCVaR; India-specific taxonomy (election/bandh/weather feeds).
- **Today:** `ScenariosSection` = single deterministic what-if.
- **Recommendation [A→B, Phase 3]:** structure existing what-if levers into the research's **disruption taxonomy**; wire an **India event-calendar feed** (elections/bandh/monsoon). Monte-Carlo/resilience metrics are Track B.

### 7.12 Master-data reconciliation **[A, Phase 1]**

- **Recommendation [A]:** a **reconciliation report on Data & Run** after upload — SKUs in inventory/forecast missing from SKU Master; nodes missing zone/tier/parent; SKUs missing economics; orphaned lanes. Surfaces the "Unmapped" universe and data-completeness feeding the confidence formula (§7.5).

### 7.1 Deterministic optimization core **[B, Phase 2]** — *deferred; the pivot to a decision engine*

- **Research:** native MILP solving **transfer + PO + capacity as one** joint problem (siloing them is "the most expensive architectural mistake"); rounding (case-pack/MOQ) in-model; MEIO / pooling.
- **Today:** greedy per-shortfall, transfer-only heuristic; PO + capacity handled post-hoc.
- **Gap:** can recommend a transfer set that is individually sensible but collectively capacity-infeasible or dominated by a joint transfer+PO plan; cannot prove optimality or return true binding constraints.
- **Recommendation [B, Phase 2]:** stand up a deterministic optimization service (Python OR-Tools / PuLP) **behind a strict JSON tool contract**, emitting the existing recommendation shape (drop-in); fold in rounding + capacity as in-model constraints; then joint transfer+PO. Its **duals populate the real DecisionBrief sensitivities** stubbed in §7.5. **This is the front-end home of the deferred Decision Workbench (§6.4)** and the single investment that converts the command center into the decision engine the research describes. Out of scope for this build (§9) — retained here so the roadmap stays whole.

### 7.11 Agentic layer **[B, Phase 4]** — *deferred*

- **Research:** orchestrator + specialist agents calling the engines as schema-contracted tools; RAG grounding; OPA-style policy; HITL gates; durable orchestration.
- **Today:** non-agentic by design (LLM annotates).
- **Recommendation [B, Phase 4]:** correctly last — "land the deterministic core first; the engines are the product, the agents are the interface." The near-term enabler is already in this build: **every engine/decision boundary is a typed object/contract** (DecisionBrief §7.5, metric registry §7.9, §7.1 tool schema) so agents can be layered on later without re-plumbing. No agent build until Phases 1–3 land.

---

## 8. Assumptions & Open Risks (Review These)

1. **Fulfillment = planned-allocation, not actuals (v1).** Simulates from forecast + effective stock: "what % of demand *can* be cluster/zone-fulfilled." **Baseline-reality discipline → add planned-vs-actual reconciliation in Phase 1's adherence view (§7.7).** Confirm this staging.
2. **Seller granularity.** `seller_id/seller_type` as SKU-level attributes; loses fidelity if one SKU has multiple sellers with different economics.
3. **NodeState volume cap.** Only non-healthy positions + rollups persisted; healthy SKUs not individually queryable post-run.
4. **Hierarchy derivation fallback.** Absent `zone/tier/parent`, derived values may be wrong — flagged best-effort vs refuse-to-compute?
5. **"POs to plan"** derived from existing `vendor_replenishment` candidates, not a PO optimizer (that's deferred Decision Workbench).
6. **Day-over-day deltas** compare against `prev_run_id` regardless of calendar gap if runs are irregular.
7. **Excess Redeploy** gated by forward-can't-serve-cross-cluster (forward excess redeploys only within cluster or back to deep).
8. **Historical-data dependency (new in v2).** §7.2/§7.3 (uncertainty, censored-demand reconstruction) and full §7.7 reconciliation **require time-series inputs the current CSVs lack.** Phase 1 items dependent on history are **gated on a history source**; detect-and-flag variants ship regardless. **Three ways to get history without commissioning a feed:** (i) **bank run-over-run snapshots** (Runs/NodeState are already persisted — start accumulating from day one), (ii) an **interim CV-by-ABC-band** approximation for σ (§7.2), (iii) a dedicated historical input if/when available. Recommended: (i)+(ii) now, so these items become real within weeks of usage. Confirm preference.
9. **DecisionBrief binding-constraint is a heuristic proxy** (rejection reason), not a true solver dual. True sensitivities are Track B.

---

## 9. Out of Scope (This Phase)

Real-time/scheduled ingestion; auth/multi-tenant; ERP/WMS write-back; the 3 deferred screens' full build; changing core rebalancing math; Monte-Carlo/solver-based optimization (Track B).

---

## 10. Phased Roadmap (two tracks)

The PRD's screen build = **Phase 0/1 of Track A**.

### Phase 0 — Seed the foundations *(fold into current build; near-zero extra scope)* — Track A

- **Metric registry** `lib/metrics.ts` — single source of metric truth (§7.9).
- **DecisionBrief** on every rec + **documented confidence formula** (§7.5).
- **Ground the annotator** to the DecisionBrief + replication spot-check (§7.6).
- **Seed autonomy fields** (`reversibility, value, auto_execute_eligible`) — dormant (§7.8).
- **Censored-demand flags** in validation (detect missing-SOH / lost-sales; exclude, don't zero) (§7.3 step 1).

### Phase 1 — Pragmatic decision-quality wins *(current stack)* — Track A

- **Loss-attribution waterfall** + Briefing/Control-Tower panel (§7.4) — *highest ROI; do first.*
- **Master-data reconciliation report** on Data & Run (§7.12).
- **Uncertainty-lite safety stock** (σ, SS, ROP, service tiers beside `min_doh`) (§7.2) — *gated on history input.*
- **Heuristic demand reconstruction** (§7.3 step 2) — *gated on history input.*
- **Learning loop**: override reason codes + adherence view + planned-vs-actual reconciliation (§7.7).

### Phase 2 — Deterministic optimization core *(needs new infra)* — Track B *(deferred; the pivotal investment)*

- **Optimization service** (OR-Tools / PuLP) behind a strict JSON tool contract (§7.1).
- **Transfer as MILP / min-cost-flow** emitting the existing recommendation shape (drop-in); then **rounding (case-pack/MOQ) + capacity as in-model constraints**; then **joint transfer + PO**.
- Solver **duals populate real DecisionBrief sensitivities** (§7.5) — "what would change it."
- **Unblocks the deferred Decision Workbench (§6.4)** as its UI front-end. Out of scope for the current build.

### Phase 3 — Scenario, resilience & disruption — Track A→B

- **Disruption taxonomy + India event-calendar feed** (§7.10 step 1) — Track A.
- Monte-Carlo digital twin + resilience metrics — Track B.

### Phase 4 — Agentic layer & bounded autonomy *(needs new infra)* — Track B *(deferred)*

- **Specialist agents** calling the engines-as-tools; RAG grounding; OPA-style policy; durable orchestration; HITL gates (§7.11).
- **Bounded autonomy on IWIT** within planner-set caps once adherence proves out (activates the dormant §7.8 fields); **PO/capacity stay HITL by policy.**
- **Episodic memory + confidence recalibration**; conversational copilot; digital twin for plan validation.

---

## 11. Build Sequence (Now)

1. **Data + Phase-0 foundations** — `lib/metrics.ts`; `sku_master` input + sample; extend `cluster_definition` + sample; `NodeState` model + `/api/node-states`; `lib/fulfillment.ts`; denormalize dimensions + zone/tier; `DecisionBrief` + confidence formula + dormant autonomy fields on Recommendation; censored-demand/missing-SOH validation flags; grounded annotator + replication spot-check; Run model additions; wire all into `handleGenerate`.
2. **Chrome + Briefing** — grouped nav; metric strip; global filter bar; Briefing (loads last run; loss-attribution panel as placeholder until Phase 1).
3. **Action Center** — bands + action agent + workflow popups; per-row DecisionBrief.
4. **Excess Radar.**

Each step independently reviewable; deferred screens + stale Lyzr scaffolding untouched.