# PRD v3 — Inventory Planning Command Center + X-Ray Vision

**Status:** Draft for review (v3 — folds in X-Ray Vision as a first-class capability; reconciles the PRD with what has actually been implemented; re-sequences the roadmap around the trust thesis)
**Owner:** Utsav
**Supersedes:** PRD v2.1. Source feature spec: [Feature Spec — X-Ray Vision (Glass-Box Planning)](Feature%20Spec%20—%20X-Ray%20Vision%20(Glass-Box%20Planning).md). Research basis unchanged: *Intelligent Inventory Decision Platform* + *StockBridge_Architecture*.

---

## What changed from v2.1 → v3

1. **Reality reconciliation (§2).** Much of what v2.1 called "build now / Phase 0 / Phase 1" is **already implemented** — often out of the planned sequence. v3 adds an honest implementation-status audit so the roadmap reflects the codebase, not the plan.
2. **X-Ray Vision is now first-class (§7).** It was a separate spec; v3 makes it a core section and ties every piece to modules that already exist.
3. **Roadmap re-sequenced around the actual purpose (§9–§11).** The product exists to **close the trust gap**, not to replicate o9/Kinaxis. v3 therefore **elevates X-Ray above the Track-B optimizer/scenario/agent work** and states plainly what (little) must precede it.
4. **Philosophy held constant.** Decision-centric; deterministic core, the LLM never computes a binding number; numbers from tools; honest about weak inputs. Every v3 change traces to one of these.

> **One-paragraph thesis (unchanged, sharpened).** Planners abandon SAP/Kinaxis outputs and shadow-calculate in spreadsheets not because the math is wrong but because they can't see — or trust — the **inputs**. StockBridge's job is transparency-at-scale: a deterministic engine whose every number can defend itself down to its raw inputs, and that is honest about which inputs are weak. The optimizer, the scenario twin, and the agents are secondary; **the trust layer is the product.**

---

## 1. Vision & Persona

### 1.1 The persona
The **head of inventory planning** (and analyst team) at a marketplace-scale operation: hundreds of thousands of SKUs, ~10 BUs, ~100 categories, a 2-tier fulfillment network of ~20 FCs. Each morning they answer, in order:

1. **What is my stock situation right now?** (availability vs norm, by zone/cluster, filterable by BU / vertical / category / seller)
2. **What is going to stock out, and what is in excess?**
3. **What actions must I take today** — transfers, POs, and for each shortfall, buy or transfer?
4. **What is inbound today**, and can my FCs physically receive it?
5. **When something was missed — why?** (loss attribution) and what's the highest-leverage fix?
6. **Can I trust this number?** — for any figure on the screen, what fed it, how fresh/sane is it, and what happens if I act or don't. *(This is the question X-Ray answers, and the one the shadow spreadsheet exists to answer today.)*

North-star metrics: **Cluster Fulfillment** and **Zonal Fulfillment**, maximized while keeping inventory optimal (neither starving nor bloated).

### 1.2 The shift this PRD makes
| From (the rebalancing tool) | To (this PRD) |
|---|---|
| "Upload 5 CSVs → get transfer recommendations" | "Open in the morning → know exactly what needs attention" |
| One workflow (rebalancing) | Assess → Prioritize → **Decide (with a brief)** → Execute → **Learn** |
| Fulfillment buried in recommendations | Cluster/Zonal Fulfillment first-class, always-visible |
| Exceptions as flat flags | **Loss-attribution waterfall** — decision-centric drivers per miss |
| LLM rationale free-floating | **Grounded** to a typed DecisionBrief; numbers only from tools |
| Definitions scattered across files | **One metric registry** every screen/engine imports |
| A number you must take on faith | **A number you can X-ray** — drill to inputs, provenance, and trust |

### 1.3 Domain model — the network
- **Deep reserve (`tier = deep`)** — serves an entire **zone** (e.g., Bangalore/South, Delhi/North). Can fulfill any cluster in its zone.
- **Forward reserve (`tier = forward`)** — cluster-level warehouse with a parent deep reserve (e.g., Lucknow → Delhi). Serves **only its own cluster**.
- **Cluster** — city-level demand/stocking unit. **Zone** — region served by one deep reserve.

**Cluster Fulfillment %** = demand served from the same cluster's warehouse. **Zonal Fulfillment %** = served within the same zone (own cluster or the zone's deep reserve). These are **fulfillment** (order-attribution) metrics, deliberately not "fill rate."

---

## 2. Implementation Status — what is actually built (NEW)

> Audited against the repo (`stock-shift-smart-core-9qu4`) on review. Legend: ✅ built · ◑ partial · ⛔ not started. This section exists because delivery ran **ahead of and across** the v2.1 sequence — much of "Phase 0/1" is done; some "deferred" screens exist; X-Ray is the main thing that is genuinely not started.

### 2.1 Foundations & engine
| Capability | Module | Status | Notes |
|---|---|---|---|
| Metric registry (single source of truth) | `lib/metrics.ts` | ✅ | DOH, coverage (capped + uncapped), bands, national sufficiency, order-up-to, top-up, WMAPE/bias, confidence, service-tier z's. The §7.9 foundation is **done**. |
| DecisionBrief + confidence + autonomy seeds | `lib/decisionBrief.ts` | ✅ | `inputs_snapshot`, `drivers`, `binding_constraint` (heuristic proxy), documented confidence + factors, `reversibility`, `value`, `auto_execute_eligible`, `briefToProse`. §7.5 + §7.8 **done**. |
| Grounded annotator + replication spot-check | `app/api/agent/route.ts` | ✅ | `replicationStable`, `replicate` flag, numeric-token check, deterministic `briefToProse` fallback. §7.6 **done**. |
| Censored-demand / missing-SOH detection | `lib/planningV2.ts`, `lib/types.ts` | ✅ | `DataQualityFlagType` (`lost_sales_suspected / missing_soh_window / zero_demand_with_stock`); detect-and-flag; excluded from rate trust. §7.3 Phase-0 half **done** (reconstruction still ⛔). |
| Inventory bands + action intelligence | `lib/metrics.ts`, `lib/actionPlanner.ts` | ✅ | `classifyBand`, `nationalSufficient`, waterfall: escalate / schedule / transfer / order_topup / **bridge_transfer_plus_po** / po_review / redeploy / liquidate; economic gating. |
| Loss-attribution waterfall (decision-centric) | `lib/lossAttribution.ts` | ✅ | Drivers redesigned to `transfer_feasible / buy_required / schedule_pending / capacity_blocked / structural`. §7.4 **done** (and improved beyond the spec). |
| Fulfillment + coverage | `lib/fulfillment.ts` | ✅ | Cluster/zonal fulfillment; norm & SS coverage **capped at SKU level before aggregation** (the integrity fix); national rollup. |
| Forecast accuracy | `lib/forecastAccuracy.ts` + tests | ✅ | WMAPE/bias + by-zone/category/SKU; net Δ vs Σ|daily Δ|. |
| Tests | `lib/__tests__/` | ◑ | Jest/ts-jest live; `metrics.test.ts`, `forecastAccuracy.test.ts`. Coverage is partial (no test yet for actionPlanner/lossAttribution/decisionBrief). |
| Optimization core (MILP/joint solve) | — | ⛔ | Still the greedy heuristic. Phase 2 / Track B. |

### 2.2 Data inputs
| Input | Status | Notes |
|---|---|---|
| 5 core CSVs | ✅ | unchanged |
| `sku_master.csv` (BU/vertical/category/seller) | ✅ | + sample |
| `cluster_definition` zone/tier/parent | ✅ | + derivation fallback |
| `safety_stock.csv` (days) | ✅ | + sample |
| `open_pos.csv` (raised-not-scheduled ledger) | ✅ | + sample |
| `actuals.csv` (`node_id, sku, date, actual_qty`) | ✅ | **New since v2.1** — unlocks WMAPE/bias and is the seed of the history feed (§8.8). |
| Run-over-run history for σ / freshness | ◑ | Runs/NodeState persisted; actuals now give forecast-vs-actual. The §8.8 history gate is **partially lifted**. |

### 2.3 Screens (vs v2.1 plan)
| Screen | Status | Notes |
|---|---|---|
| Morning Briefing | ✅ | tiles, bands, loss-attribution panel, exceptions; integrity fixes applied |
| Action Center | ✅ | bands worklist, review-freq selector, workflow popups, DecisionBrief expand |
| Excess Radar | ✅ | norm×2 threshold, redeploy/hold/liquidate |
| **Inventory Coverage Monitor** | ✅ | **Built — was not in the v2.1 "3 screens."** National + zone/cluster norm/SS coverage, drill-to-SKU, sparklines. |
| **Forecast Accuracy** | ✅ | **Built — new.** WMAPE/bias, projected vs realized, breakdowns. |
| **Network Map** | ✅ | **Built — was "deferred" in v2.1.** 2-tier topology. |
| Control Tower | ✅ | post-decision outcomes |
| Decision Workbench | ⛔ | deferred; front-end of the Phase-2 optimizer |
| Inbound & Capacity | ⛔ | deferred; Briefing has the read-only preview |
| **X-Ray Vision (drill-down + trust layer)** | ⛔ | **Not started.** The DecisionBrief is its precursor, but ValueNode / provenance / trust / drill-down UI do not exist. |

### 2.4 The headline reading
**You did not get ahead of yourself on capability — you got ahead of the *sequence*.** Phase 0 is essentially complete and several Phase-1 items shipped. The one thing the trust thesis most depends on — **X-Ray** — is the main unbuilt piece, and (critically) its hardest prerequisites are already in place (§9).

---

## 3. Current State — Architecture (updated)

- **Next.js 14 App Router**, single-page shell `app/page.tsx`. Compute is **client-side**; the LLM is a post-hoc, now **grounded** annotator.
- **MongoDB / Mongoose** (`globalThis.mongoose`), port 3333. **Jest (ts-jest)** test runner is configured (the old CLAUDE.md "no test framework" line is stale).
- **OpenRouter** proxy at `app/api/agent/route.ts` — grounded annotation + replication check; `briefToProse` is the deterministic fallback.
- **Engine:** `rebalancer.ts` greedy heuristic (unchanged priority formula) → `planningV2.ts` effective-stock + candidates + data-quality flags → `fulfillment.ts` coverage → `actionPlanner.ts` action per SKU-node → `decisionBrief.ts` brief+confidence. All metric definitions funnel through `lib/metrics.ts`.
- **Persistence:** lazy-getter models incl. `NodeState` (bands + action fields + national rollups) and `/api/node-states`.
- **No binding constraint from a solver** — `binding_constraint` is the heuristic rejection reason (honest proxy).

---

## 4. Data Layer (built — reference)

Inputs and the NodeState/Run model changes from v2.1 §4 are **implemented** (§2.2). The bands model, national sufficiency (`≥1.5×Σnorm`), order-up-to `S=(norm_days+review_freq)×d̄`, and effective-stock definition (on-hand + scheduled POs + initiated transfer-in) live in `lib/metrics.ts` / `lib/fulfillment.ts`. New since v2.1: **`actuals.csv`** feeding `forecastAccuracy.ts` and realized fulfillment. See the remediation/sprint docs for full derivations.

**The one data-layer gap X-Ray needs (NEW, §7/§9):** per-input **provenance capture at ingest** — source file, row, upload timestamp, edited-by, is-default. Today inputs are parsed into values without retaining where each came from. This is small and foundational, and it is the real precursor to X-Ray's trust payload.

---

## 5. Navigation & Information Architecture (updated to built reality)

```
COMMAND CENTER              PLANNING                 ANALYTICS
  Briefing                    Data & Run               Visualizations
  Action Center               Recommendations          Pivot Builder
  Excess Radar                Scenarios                History
  Coverage Monitor   (built)  Optimized Plan           Compare
  Forecast Accuracy  (built)  Network Map (built)
  Control Tower
```

- Default landing = **Briefing**. Persistent metric strip: Cluster/Zonal Fulfillment + norm/SS coverage vs target line, Δ vs previous run.
- **Global filter bar** (BU / Vertical / Category / Seller / Zone) — data-less dimensions hidden, not faked.
- **X-Ray is not a screen — it is a cross-cutting layer** (toggle + drill-down panel) that overlays every screen (§7.4).

---

## 6. Screen Specs

Briefing, Action Center, Excess Radar, Coverage Monitor, Forecast Accuracy, Network Map, Control Tower are **built** to the v2.1 / remediation specs (§2.3). The material new design work in v3 is the X-Ray layer (§7) and its first surface, the Action Center PO/transfer row.

Deferred (specified): **Decision Workbench** (front-end of the Phase-2 optimizer), **Inbound & Capacity**.

---

## 7. X-Ray Vision / Glass-Box Planning (first-class)

Full detail: the X-Ray feature spec. This section is the PRD-level summary and the **map to what already exists**.

### 7.1 What it is
Every number on screen becomes a live, drillable, self-attesting object: click it and see the formula, every input (recursively to raw cells), the **provenance and trust of each input**, the alternatives, and the risk of inaction — then ask follow-ups in a chat grounded to that exact data. It is **not** a formula tooltip (that explains the part nobody doubts). **~90% of the value is the input-provenance-trust layer; ~10% is the formula.**

### 7.2 The four invariants (non-negotiable)
1. **Explanation is a byproduct of the SAME computation that produces the number** — never a second path that re-derives it. A node's `value` MUST equal the rendered number. One mismatch destroys trust permanently. (Mandatory guardrail test.)
2. **Numbers from deterministic tools; the LLM never computes a binding number.** It narrates the node, answers grounded questions, explains anomalies. Every quantity in any LLM sentence traces to a node field.
3. **Trust lives at the leaves.** Drill-down bottoms out at a raw input carrying provenance + trust, not a formula.
4. **Honest about weak inputs.** Anomalous/weak inputs are flagged passively and always-on; confidence is hard-capped by the worst input (already implemented in `metrics.ts` `FLAGGED_CONFIDENCE_CAP`).

### 7.3 The ValueNode model
Every displayed value becomes a `ValueNode`: `{ value, formula_id, formula_human, inputs[] (recursive) }` for internal nodes; `{ provenance, trust }` for leaves; plus `alternatives[] + counterfactual` for decision nodes. Drill-down = graph traversal to a leaf. (Full schema in the feature spec §4.)

**Trust signals per leaf:** provenance (file/row/edited-by) · completeness (real/derived/defaulted/unmapped) · sanity/anomaly · freshness · configuration (real norm vs default). Composite trust score, dominated by leaves, hard-capped by the worst.

### 7.4 How it surfaces (UX)
- **Passive trust flags: always on** — numbers with anomaly flags carry a marker regardless of the toggle.
- **X-Ray toggle: deep drill on demand** — ON makes numbers drillable; OFF is today's clean view (useful as the "this is what SAP shows you" contrast).
- **Hover → peek** (formula + top inputs + trust summary); **click → panel** (full tree, alternatives, counterfactual, trust score, grounded chat).
- **Two-way audit (the spreadsheet-killer):** correct a flagged input inline → the number re-computes live → the override is logged to the learning loop. (Mockup demonstrated: correcting a 3×-inflated forecast drops the PO from 320 → 0.)
- **80/20:** all numbers drillable, but invest the deep trust UX on (a) recommended actions, (b) anomaly-flagged numbers, (c) north-star metrics.

### 7.5 Where AI fits
Three jobs only — narrate the node, grounded Q&A over the node subtree, anomaly sense-making. Anything implying a number it didn't read = a bug. Reuses the **already-built** grounded annotator + replication check (`agent/route.ts`).

### 7.6 What X-Ray reuses vs what is genuinely new
| X-Ray needs | Already built? |
|---|---|
| Single metric definitions | ✅ `lib/metrics.ts` |
| Decision object + documented confidence + cap-on-flag | ✅ `lib/decisionBrief.ts` (`inputs_snapshot`, `binding_constraint`, confidence factors) |
| Grounded narration + replication | ✅ `app/api/agent/route.ts` + `briefToProse` |
| Anomaly/data-quality signals at leaves | ✅ `planningV2.ts` data-quality flags + confidence caps |
| "Unmapped"/derived/default completeness | ✅ missing-data policy already in place |
| **ValueNode tree (recursive value+formula+inputs)** | ⛔ **new** — upgrade `metrics.ts`/`decisionBrief.ts` to return nodes |
| **Per-input provenance capture at ingest** | ⛔ **new** — the real precursor (§4, §9) |
| **Trust/freshness scoring + drill-down UI + two-way audit** | ⛔ **new** |
| **Override write-path for the two-way audit** | ◑ depends on §7.7 learning-loop capture (soft precursor) |

The honest read: X-Ray is **mostly an interactive surface over machinery that already exists**, plus a provenance layer and a drill-down UI. It is not a from-scratch system.

### 7.7 The one-number wedge (ship this first)
Target the **PO / transfer recommendation quantity** on the Action Center — it already carries a DecisionBrief. Build: ValueNode type + `node()` builder → trust evaluators → leaf provenance for the 6 PO inputs → decision node = DecisionBrief-as-ValueNode → anomaly scan on the forecast leaf (reuse data-quality flags) → drill-down panel + grounded chat + inline correct-and-rerun. **Ship criterion:** does the planner stop re-deriving *that one number* in Excel? If yes, generalize; if no, you've spent a week, not a quarter.

---

## 8. Research-Driven Enhancement Themes (status-updated)

| Theme | Status | Where |
|---|---|---|
| §7.9 Semantic / metric layer | ✅ | `lib/metrics.ts` |
| §7.6 Grounded LLM narrative + replication | ✅ | `agent/route.ts`, `briefToProse` |
| §7.5 DecisionBrief + confidence | ✅ | `decisionBrief.ts` |
| §7.4 Loss-attribution waterfall | ✅ | `lossAttribution.ts` (decision-centric drivers) |
| §7.3 Censored-demand detect-and-flag | ✅ | `planningV2.ts` (reconstruction step still ◑) |
| §7.8 Autonomy seeds (dormant) | ✅ | `decisionBrief.ts` (`auto_execute_eligible`) |
| §7.12 Master-data reconciliation | ◑ | reconciliation runs on Data & Run; dedicated report view partial |
| §7.7 Learning loop (override codes → adherence → recalibration) | ◑ | approve/drop + execution_outcomes + Control Tower exist; structured override reason codes + adherence % + recalibration **not yet** — and this is a soft precursor to X-Ray's two-way audit |
| §7.2 Uncertainty-lite statistical SS | ◑ | `SERVICE_TIER_Z` scaffolded; σ-based SS not wired. **Now feasible** — `actuals.csv` + run history lift the §8.8 gate |
| §7.3 Demand reconstruction (EM/PD/extrapolation) | ⛔ | gated on richer history |
| §7.1 Deterministic optimization core (MILP/joint) | ⛔ | Phase 2 / Track B |
| §7.10 Scenario / resilience (Monte-Carlo, TTR/TTS) | ⛔ | Phase 3 |
| §7.11 Agentic layer | ⛔ | Phase 4 |

---

## 9. Course-Correction — is X-Ray premature, and what must precede it?

**Verdict: you are not getting ahead of yourself. X-Ray is correctly timed and is the right next bet — and the roadmap, as numbered, actually *under*-prioritizes it.**

### 9.1 Why X-Ray is not premature
Its hardest prerequisites are already built (§7.6): a single deterministic metric registry, a typed DecisionBrief with a documented confidence that already caps on data-quality flags, a grounded+replication-checked annotator, and leaf-level data-quality detection. X-Ray's ValueNode is an *upgrade* of `metrics.ts`/`decisionBrief.ts` (return nodes, not numbers), not a new engine. The "explanation = byproduct of the one computation" invariant is *easy* to honor now precisely because the computation is already centralized — if you'd asked for X-Ray before the metric registry existed, it would have been premature. It isn't anymore.

### 9.2 The two genuine precursors (both small, both fold into the wedge)
1. **Provenance capture at ingest** (§4). To show "forecast = 40/day, from `demand_forecast_v3.csv` row 8842, uploaded 2 days ago," ingestion must retain per-input source/row/timestamp/edited-by/is-default. Today values are parsed without lineage. Small, foundational, do it first.
2. **Override write-path** (§7.7 learning-loop capture). X-Ray's two-way audit (correct → re-run → **log**) needs somewhere to write the override + reason code. The read-only drill-down ships without it; the spreadsheet-killing half does not. Build the capture half of §7.7 alongside the wedge.

Everything else X-Ray would "wait for" (statistical SS, demand reconstruction, the optimizer) only makes individual leaves *more* trustworthy — X-Ray shows the current inputs with honest "interim/low-confidence" labels (the cap mechanism already does this) and in fact makes the case for those upgrades *visible*. None are blockers.

### 9.3 The strategic correction — elevate X-Ray above Track B
Your stated purpose is to **close the trust gap**, not to replicate o9/Kinaxis. That has a direct roadmap consequence v2.1 got backwards:

- The **Phase-2 optimizer, Phase-3 scenario twin, and Phase-4 agents are the "replicate other products" work.** They are table stakes those vendors already have. Building them first spends your scarcest resource (time/tokens) on parity.
- **X-Ray is the thing none of them have natively.** It is the differentiator and the reason the trust gap closes.

So v3 **promotes X-Ray to the next headline milestone — ahead of the optimizer** — and explicitly **defers Phase 2+ further**. Build the optimizer only when (a) planners trust the current heuristic's numbers via X-Ray, and (b) a real solve-quality ceiling is hit. Trust first; optimality later. (This is also consistent with the research's own "engines are the product, but land trust/grounding before scaling autonomy.")

### 9.4 One honest risk to manage
X-Ray's ValueNode refactor touches `metrics.ts` and `decisionBrief.ts` — your most central, working modules. **Do not big-bang-refactor all metrics.** Extend the DecisionBrief into a ValueNode tree for the **one PO number** first (§7.7), behind the existing object, with the guardrail test (`node.value === rendered value`). Generalize only after the wedge proves the trust lift.

---

## 10. Assumptions & Open Risks

Carried from v2.1 §8 (fulfillment = planned-allocation until reconciled; seller granularity; NodeState volume cap; hierarchy derivation; deltas vs irregular runs; forward-can't-serve-cross-cluster), plus:

- **(v3-1) Provenance fidelity.** X-Ray trust is only as good as ingest metadata. With CSV upload we can capture file/row/upload-time and `is_default`; "edited-by" and true field-level freshness need either a richer feed or accumulated run history. Show provenance + sanity now; freshness reads `unknown` until history accrues — **never fake a freshness signal.**
- **(v3-2) Override write-path.** Two-way audit needs §7.7 capture; sequence it with the wedge.
- **(v3-3) Refactor blast radius.** ValueNode touches core modules — wedge-first, test-gated (§9.4).
- **(v3-4) History gate partially lifted.** `actuals.csv` + persisted runs now enable WMAPE/bias and make statistical SS (§7.2) feasible; confirm whether to wire σ-based SS next or keep SS-days/min_doh with X-Ray honesty labels.

---

## 11. Re-Sequenced Roadmap (trust-first)

> Phases renamed to reflect what's done and what the purpose demands. Track A = current stack; Track B = new infra.

- **Phase 0 — Foundations.** ✅ **Done.** Metric registry, DecisionBrief+confidence, grounded annotator+replication, censored-demand flags, autonomy seeds, bands/action intelligence, NodeState.
- **Phase 1 — Decision-quality wins.** ◑ **Mostly done.** Loss-attribution ✅, coverage/forecast-accuracy ✅, master-data reconciliation ◑, learning-loop capture ◑ (finish the override-reason-code + adherence half), uncertainty-lite SS ◑ (now unblocked).
- **Phase 1.5 — X-Ray Vision (NEW headline milestone, Track A).** Provenance-at-ingest → ValueNode foundation → the PO one-number wedge → drill-down panel + grounded chat + two-way audit (with §7.7 override capture) → generalize to decision numbers + north-star metrics. **This is the next thing to build.**
- **Phase 2 — Deterministic optimization core.** ⛔ Track B, **deferred further.** MILP/joint transfer+PO+capacity; duals upgrade X-Ray sensitivities from heuristic proxy to real "what would change it"; unblocks Decision Workbench. Build only after X-Ray proves trust and a solve-quality ceiling is hit.
- **Phase 3 — Scenario / resilience.** ⛔ Disruption taxonomy + India event feed (A); Monte-Carlo twin + TTR/TTS (B).
- **Phase 4 — Agentic layer & bounded autonomy.** ⛔ Specialist agents over the schema-contracted engines; activate dormant autonomy seeds on reversible IWIT within caps; PO/capacity stay HITL.

---

## 12. Build Sequence (Now) — the X-Ray wedge

**Step 0 — Fix-first checklist (do before the wedge; X-Ray exposes these honestly, so blanks/incomplete "why-nots" must be closed first):**

- **Capture provenance at ingest** — retain `{source_file, row, uploaded_at, edited_by?, is_default}` per parsed input value (extend `planningV2` normalize + the input manifest). This is the leaf trust payload — the real precursor.
- **Bug — `chosen_source_lead_time` is hardcoded `undefined`** (`lib/decisionBrief.ts:94`) → the lead-time leaf + "short lead time vs cover window" driver render empty. Populate from the chosen source's lane. *(verified)*
- **Bug — `restrictToCluster` drops sources before `rejected_sources`** (`lib/rebalancer.ts:161`) → X-Ray "why not transfer from X" is silently incomplete when cluster restriction is on. Record cross-cluster rejections with reason `cluster_restricted` instead of dropping. *(verified)*
- **Version the priority-score weights** (`0.5/0.3/0.2`) onto the trace — the score is persisted but the weights aren't, so an old run can't be re-explained / compared (§ run-over-run, step 7).
- **Persist the master-data reconciliation** so the `completeness` trust signal is reproducible per run.

**Then the wedge:**

1. **ValueNode type + `node()` builder + trust evaluators** — `provenanceOf / anomalyScan (reuse data-quality flags) / freshnessOf (→ "unknown" until history) / completenessOf`. Seed the **Formula Registry** (name · formula · philosophy · assumptions) for the PO metrics — **co-located with `metrics.ts`, single source of truth, never a parallel doc that can drift** (feature-spec §7.4).
2. **Wrap the PO leaves + decision node** — turn the 6 PO inputs into leaf nodes; express the existing DecisionBrief as the PO ValueNode tree (value + binding_constraint + alternatives + counterfactual + **`decision_path`**: the action-planner waterfall branches taken, gating thresholds inline). **Guardrail test: `node.value === rendered PO`.**
3. **Override capture** (§7.7 half) — structured reason codes + write-path, so the two-way audit can log.
4. **X-Ray UI on the Action Center PO row** — passive flags + toggle + hover peek + click panel (tree, why-buy-not-transfer, if-you-don't-act, trust score) + grounded chat (reuse `agent/route.ts`) + inline correct-and-rerun.
5. **Measure** — does shadow-spreadsheet use drop for that number? Then generalize (Phase 1.5 tail).
6. **Generalize** — extend to other decision numbers + north-star metrics (80/20: actions, anomaly-flagged numbers, fulfillment).
7. **Run-over-run trace compare** (Compare screen) — diff two runs' ValueNodes for the same number: which input moved, which `decision_path` branch flipped, which threshold/weight changed. Deterministic change-attribution; relies on the versioned weights from Step 0 (feature-spec §8.5).

Each step independently reviewable; deliver diffs + a Jest test per chunk; do not touch the rebalancer priority formula (instrument outputs only); deferred screens + stale Lyzr scaffolding untouched.
