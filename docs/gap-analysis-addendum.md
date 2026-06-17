# PRD Addendum — Gap Analysis & Phased Improvements

**Companion to:** *PRD — Inventory Planning Command Center*
**Benchmarked against:** *Intelligent Inventory Decision Platform.md* (research blueprint) and *StockBridge_Architecture.docx* (Tri-Engine architecture)
**Status:** Draft for review · **Owner:** Utsav · **Date:** June 2026

---

## 0. How to read this document

This addendum does **not** rewrite the PRD. It does three things:

1. **Maps the gap** between what the PRD builds and what the two research documents define as industry standard / target philosophy.
2. **Separates two tracks** explicitly, because they answer different questions:
   - **Track A — Pragmatic.** Improvements achievable *inside the current stack and philosophy* (browser-first, deterministic JS, LLM-as-annotator, no heavy solver infra). These are safe to fold into the work already scoped.
   - **Track B — Aspirational.** Improvements that move StockBridge toward the full research vision (Tri-Engine deterministic core, native MILP/MEIO, agents, digital twin) and therefore *require architectural change* the current PRD deliberately excludes.
3. **Phases the work** (Phase 0 → 4) so each gap has a "when" and a "which track," consistent with the research roadmap and the PRD's own build sequence.

Every gap is tagged **[A]** pragmatic, **[B]** aspirational, or **[A→B]** (start pragmatic, evolve).

> **One-line framing.** The PRD builds an excellent *situation-awareness and rebalancing* command center. The research describes a *decision engine*. The distance between them is mostly **the deterministic optimization core, the uncertainty/forecasting layer, the learning loop, and the resilience layer** — none fatal, all sequenceable.

---

## 1. Executive summary

### 1.1 What the PRD already gets right (carry forward, don't disturb)
- **Decision-centric instinct.** Every command-center screen terminates in an action (transfer / buy / redeploy / liquidate), not just a chart — directly matching Principle #1 of both docs.
- **Numbers from tools, not the LLM.** "LLM remains annotation-only; all new compute is pure/deterministic" is *exactly* the research's "deterministic core, the LLM never computes the binding numbers" rule. This is the hardest principle to retrofit, and the PRD has it from day one.
- **Buy-vs-transfer candidate costing** (`enrichV2Result`) is a real decision-support primitive (GMV protected, margin saved, net benefit).
- **Honest data hygiene** — "Unmapped" surfacing, derived-hierarchy caveats, never silently dropping. This is the same instinct as the research's "abstain-and-ask beats confident-and-wrong."
- **Fulfillment vs. fill-rate terminology discipline** — a governed-definition instinct, even if not yet a formal semantic layer.

### 1.2 The five headline gaps (ranked by leverage)

| # | Gap | Research stance | PRD today | Track |
|---|---|:--|---|---|
| 1 | **No deterministic optimization core** | Native MILP; transfer + PO + capacity solved as **one** joint problem; "solving them separately is the most expensive architectural mistake." | Greedy per-shortfall heuristic (shortest lead time, then largest surplus); transfer-only; PO and capacity handled post-hoc. | **B** |
| 2 | **No uncertainty / probabilistic layer** | P10/P50/P90 demand + lead-time variability is "the input to every safety-stock and scenario calculation." | Point `forecast_qty` only; coverage via static `min_doh` norms; no σ, no service-level math. | **A→B** |
| 3 | **No demand unconstraining** | Recover censored demand (EM/PD); exclude missing-SOH windows (the SKU-572048 trap); flagged as a *quick win*. | Absent; not even listed as a risk. Forecast consumed as-is. | **A→B** |
| 4 | **No loss-attribution / RCA waterfall** | "Highest ROI, lowest risk — **start here**." Deterministic query computes; agent narrates. | Exception flags exist; no structured attribution decomposition. | **A** |
| 5 | **No learning loop** | Override reason codes → episodic memory → confidence recalibration → recommendation-adherence ("the flywheel that earns autonomy"). | Approve/override exists; reasons, adherence rate, and recalibration do not. | **A** |

The remaining gaps (semantic layer, explainability depth, autonomy spectrum, scenario/resilience depth, agentic layer, master-data validation, governance) are detailed in §3 and phased in §4.

---

## 2. Gap analysis matrix (full)

Severity = impact of the gap on decision quality / defensibility, **not** urgency. Phase = §4.

| Area | Research expectation (source) | PRD current state | Gap severity | Track | Phase |
|---|---|---|---|---|---|
| **Optimization core** | Native MILP; joint transfer+PO+capacity; rounding in-model; MEIO/pooling (35–45% SS reduction upstream). (.md §3, docx §3.3) | Greedy heuristic, transfer-only, single-echelon; rounding & capacity post-hoc. Explicitly out of scope. | High | B | 2 |
| **Probabilistic forecasting** | P10/P50/P90 demand + lane-level lead-time variance feed SS/ROP/scenarios. (docx §2.2, §3.1) | Point forecast; `min_doh` as coverage proxy; no σ/quantiles. | High | A→B | 1–2 |
| **Demand unconstraining** | EM/PD reconstruction; lost-sales detection; exclude missing-SOH windows. (.md §3.0, docx §3.1) | None. `adjustment_assumptions` covers returns/cancels, not stockout censoring. | High | A→B | 1 |
| **Joint vs siloed solve** | One objective, one shared constraint set across transfer/PO/capacity/FTL. (docx §3.3) | Transfer solved alone; PO = `vendor_replenishment` candidate; capacity flagged after the fact. | High | B | 2 |
| **Capacity as a constraint** | First-class inside the optimizer; whole pallets/racks; inbound/outbound windows. (docx §3.4, table 6) | `warehouse_capacity` optional; breaches detected post-hoc (`warehouse_capacity_blocked`), not respected during planning. | Med–High | A→B | 2 |
| **Safety stock / service tiers** | SS from demand+LT variability; A=97–98%, B/C=92–95% planner-owned service tiers. (docx §3.2) | No SS formula; flat `min_doh` per node-sku; no service-tier concept. | Med–High | A | 1 |
| **Loss-attribution / RCA** | Deterministic waterfall (forecast err / PO delay / vendor / promise-engine / spillage); agent narrates. "Start here." (docx §3.5, §5.1) | Exception flags only; no attribution split. | Med–High | A | 1 |
| **Explainability depth** | Decision brief: inputs · binding constraints · alternatives · sensitivities (duals/shadow prices) · immutable trace. (docx §1.1, §6.3) | LLM narrative (post-hoc), candidate comparison, a `confidence` column with undefined derivation. No binding-constraint report, no "what would change it." | Med–High | A→B | 0–2 |
| **Grounding of narrative** | Every factual claim traceable to a tool/source; numbers only from tools. (docx §6.2) | LLM reasoning is post-hoc annotation; not explicitly bound to the computed decision object → risk of plausible-but-ungrounded prose. | Med | A | 0 |
| **Learning loop** | Override reason codes → episodic memory → confidence recalibration; recommendation-adherence tracking. (.md §1.1, §5; docx §6.4) | Approve/override + `execution_outcomes` exist; no reason codes, no adherence %, no recalibration. | Med | A | 1 |
| **Autonomy spectrum** | Bounded autonomy by reversibility & value; IWIT auto-execute within caps; PO/capacity stay HITL by policy. (docx tables 1–2, §5.2) | Fully manual/propose-only; no value caps, reversibility tags, or auto-execute eligibility. | Low–Med | B | 0(seed)→4 |
| **Semantic / metric layer** | One governed definition of every metric; metric store; "single most important non-negotiable foundation." (.md §2.1b, docx L1) | Definitions live ad hoc across `rebalancer.ts` / `fulfillment.ts` / `planningV2.ts`. Good fulfillment-vs-fill-rate discipline but no registry. | Med | A | 0–1 |
| **Scenario / probabilistic sim** | What-if + Monte Carlo + two-stage stochastic recourse; thousands of variants. (.md §4, docx §4) | `ScenariosSection` = single deterministic what-if (demand uplift / lane closure / vendor delay). | Med | B | 3 |
| **Resilience metrics** | TTR/TTS, Risk Exposure Index, WCVaR, entropy criticality; pre-position where TTR>TTS. (.md §4.4, docx §4.2) | Absent. | Med | B | 3 |
| **Disruption taxonomy + feeds** | Structured taxonomy; India-specific election/bandh/weather calendar feeds. (.md §4.2, docx §4.1, table 7) | A few what-if levers; no event-calendar feed despite India framing. | Med | A→B | 3 |
| **Digital twin** | DES + agent-based, live-wired, validates optimizer plans before reality. (docx §2.2c, §4.2) | None. | Med | B | 3–4 |
| **Agentic layer** | Orchestrator + specialist agents; deterministic-engine-as-tool; RAG grounding; HITL gates; durable orchestration. (.md §2.2, docx §2.3, §6) | Non-agentic by design; "stale Lyzr scaffolding untouched." | Med | B | 4 |
| **Master-data validation** | Cross-system reconciliation of unit/ID linkage "that silently breaks optimisers." High impact / low difficulty. (docx §5.1) | Required-column checks + `unmatched_plan_line_uid`; no cross-file linkage/unit reconciliation. | Med | A | 1 |
| **Data foundation / lineage / KG** | Streaming + lakehouse; lineage; knowledge graph of nodes–lanes–suppliers–SKUs. (docx L0–L1) | Manual CSV upload; `input_manifest` = filenames only; no lineage/KG. | Low–Med | B | 2–4 |
| **Governance / audit / eval** | Immutable audit trail; policy engine (OPA); deterministic evals; **replication analysis** on LLM steps (GenAI is non-deterministic). (docx §6.3–6.4) | History/Compare; no immutable audit, no eval/replication of the LLM annotations. | Low–Med | A→B | 0–4 |

---

## 3. Thematic deep-dives & recommendations

Each theme: *what the research expects → where the PRD stands → the gap → the recommendation (tracked & phased).*

### 3.1 The optimization core — the defining gap **[B, Phase 2]**
**Research.** Both docs converge hard: a deterministic constraint-aware optimizer (MILP via OR-Tools/PuLP) is "the product"; transfer, PO, and capacity are **one** problem; case-pack/MOQ/pallet/FTL rounding are **in-model** constraints, not post-hoc fudges; MEIO places buffers where uncertainty actually is.

**PRD today.** `rebalancer.ts` is a greedy, per-shortfall, transfer-only heuristic (`shortfallSeverity×0.5 + demandVelocity×0.3 − ltPenalty×0.2`, top 50). Rounding and capacity are evaluated *after* the fact as candidate economics / insights. PO planning is a derived candidate, not an optimizer. Section 10 explicitly freezes the rebalancing math.

**Gap.** The tool can recommend a transfer set that is individually sensible but collectively capacity-infeasible or dominated by a joint transfer+PO plan — and it cannot prove optimality or report a binding constraint. This is precisely the "most expensive architectural mistake" the docx names.

**Recommendation.**
- **[B]** Stand up a **deterministic optimization service** (Python, OR-Tools/PuLP) *behind a strict JSON schema contract* — the "deterministic-engine-as-tool" pattern (docx §6.1). This is the clean break from browser-only compute; call it out as a conscious architecture decision.
- Start by **re-implementing transfer as min-cost-flow / MILP** producing the *same recommendation object shape* the UI already consumes (so screens don't change). Then fold in **case-pack/MOQ as order-multiple constraints** and **capacity as hard/soft constraints**, then **joint transfer+PO**.
- On infeasibility, return the **binding constraint** (e.g., "destination storage headroom") so the UI can explain and propose a relaxation — this directly upgrades §3.5 explainability for free.
- **MEIO/pooling** is a later increment within this engine.

*Why not pragmatic-track:* a true MILP cannot run reliably in-browser at 100K SKUs; this requires server-side compute and is therefore Track B by definition.

### 3.2 Uncertainty & probabilistic forecasting **[A→B, Phase 1–2]**
**Research.** P10/P50/P90 demand and lane-level lead-time variance are the input to every safety-stock and scenario calc. "Deterministic core, probabilistic edges."

**PRD today.** A single `forecast_qty`; coverage governed by static `min_doh`. No σ, no quantiles, no service level.

**Gap.** Static DOH norms are a proxy for safety stock that ignores demand and lead-time variability — so the same `min_doh` over- or under-protects depending on volatility. Nothing downstream can be "honest about volatility."

**Recommendation.**
- **[A] Uncertainty-lite, now:** even with point forecasts, derive σ_d locally from historical forecast/actual error and σ_L from lead-time history, and compute **SS = z·√(σ_d²·L + d̄²·σ_L²)** and **ROP = d̄·L + SS** with a planner-set **service tier (A/B/C)**. Surface this *alongside* the existing `min_doh` (don't rip it out). This is feasible in the current deterministic-JS layer.
- **[B] Probabilistic-proper, later:** when the forecast contract can deliver quantiles, switch SS/ROP and scenarios to consume P10/P50/P90 and add newsvendor critical-ratio sizing for short-life/seasonal SKUs.

### 3.3 Demand unconstraining (censored demand) **[A→B, Phase 1]**
**Research.** Stockouts truncate observed demand → spiral-down effect. Recover true demand (EM/PD; pre-stockout extrapolation; comparable-SKU imputation). Critically, **exclude windows where SOH is missing** rather than treating missing as zero (the SKU-572048 trap). Both docs flag this; the .md lists it as a **quick win** (M effort / H impact).

**PRD today.** Not present, not even as a risk. `adjustment_assumptions` covers returns/cancellations, not stockout censoring.

**Gap.** The PRD's demand inputs — which drive *every* DOH, shortfall, and fulfillment number — are biased downward exactly where it matters (the SKUs that stock out). The whole command center inherits the bias.

**Recommendation.**
- **[A] Detect & flag, now:** add a data-quality pass that detects lost-sales signatures (near-zero SOH with truncated sales) and **missing-SOH windows**, flags affected SKU-nodes, and *excludes* uninterpretable windows from any rate calc. Cheap, high-trust, fits the existing validation pattern.
- **[A] Heuristic reconstruction, near-term:** pre-stockout sales-rate extrapolation + comparable-store/SKU imputation for the long tail (client- or service-side).
- **[B] EM/PD, later:** full statistical unconstraining inside the forecasting engine, segmented by ABC/velocity to manage compute.

### 3.4 Loss-attribution / RCA — the missed "start here" **[A, Phase 1]**
**Research.** The docx opportunity matrix ranks **RCA & loss-attribution narratives: High impact, Low difficulty — start here.** A deterministic query computes the waterfall (forecast error / PO delays / vendor unavailability / promise-engine loss / FC spillage); the agent only narrates and proposes the highest-leverage fix.

**PRD today.** Exception detection (`no_feasible_source`, `high_risk_sku`, `circular_risk`) and a one-line "why" on the Briefing — but no attribution decomposition.

**Gap.** The lowest-risk, highest-ROI capability in the research is largely absent, even though the PRD already has the raw signals (forecast, PO status, lane overrides, capacity blocks, execution outcomes) to compute a waterfall deterministically.

**Recommendation.**
- **[A]** Add a **loss-attribution waterfall** module (pure function, same pattern as `fulfillment.ts`) that decomposes each missed-fulfillment / stockout into named drivers, and a **Briefing/Control-Tower panel** that shows the network-level waterfall. Keep narration as the existing LLM annotation, but **bind it to the computed waterfall object** (grounding, §3.6). Highest near-term ROI item in this addendum.

### 3.5 Explainability depth & the decision brief **[A→B, Phase 0–2]**
**Research.** Every recommendation carries a **decision brief**: inputs used, the **binding constraint**, alternatives considered, **sensitivities** ("what would change it," from solver duals/shadow prices), and an immutable trace.

**PRD today.** LLM rationale (post-hoc) + candidate comparison + a `confidence` field whose derivation is unspecified.

**Gap.** "Why this" is shallow (no binding constraint — the greedy heuristic has no duals), "what would change it" is absent, and confidence is unexplained, which undermines trust calibration.

**Recommendation.**
- **[A] Now:** define a typed **DecisionBrief** object attached to every recommendation — `inputs_snapshot`, `chosen_action`, `alternatives[]` (already have candidates), `drivers[]`, and a **documented confidence formula** (e.g., from shortfall severity × source-surplus margin × lead-time slack × data-completeness). Even heuristic-derived, it makes confidence defensible.
- **[B] With the optimizer (§3.1):** populate `binding_constraint` and `sensitivities` from solver duals/shadow prices — the decision brief becomes genuinely "what would change it."

### 3.6 Grounding the LLM narrative **[A, Phase 0]**
**Research.** "Numbers come from tools, full stop." Every factual claim traceable; abstain-and-escalate on ambiguity; run **replication analysis** because GenAI is non-deterministic.

**PRD today.** LLM is annotation-only (good) but the narrative isn't explicitly constrained to the computed decision object.

**Recommendation.**
- **[A]** Constrain the annotator to **only restate fields from the DecisionBrief / computed objects** (template-grounded prompt; no free-floating quantities). Add a lightweight **replication check** on a sample of annotations (run N times, flag if the narrative's claimed numbers vary) — cheap insurance the research explicitly calls for.

### 3.7 The learning loop **[A, Phase 1]**
**Research.** Override → reason code → episodic memory → confidence recalibration; **recommendation-adherence tracking is "the flywheel" that earns autonomy.**

**PRD today.** Approve/override + `execution_outcomes` in Control Tower, but no structured override **reasons**, no **adherence %** by recommendation type, no recalibration.

**Recommendation.**
- **[A]** On override, capture a **structured reason code** (from a fixed taxonomy + free text). Add a **Control-Tower adherence view**: for each recommendation type, % followed, and realized outcome vs. predicted (`gmv_protected` vs actual). This is low-difficulty, builds the evidence base, and is the prerequisite for any future autonomy (§3.8).

### 3.8 Autonomy spectrum — seed it now, build it later **[B, Phase 0 seed → 4]**
**Research.** Tiered autonomy by **reversibility and value**: internal transfers below a value/qty cap within known lanes → auto-execute with notification; PO/capacity → propose + human commits (a deliberate long-term policy, not a maturity gap). The "line" is planner-owned config.

**PRD today.** Fully manual; no caps, reversibility tags, or eligibility flags.

**Recommendation.**
- **[B, but seed in Phase 0]:** add (unused-for-now) fields to the Recommendation/decision model — `reversibility` (internal-transfer = reversible), `value`, `auto_execute_eligible`, `authority_envelope` — so the data model anticipates bounded autonomy without building it. Actual auto-execution waits for a mature optimizer + good adherence record (research is explicit: IWIT first, PO/capacity HITL indefinitely).

### 3.9 Semantic / metric layer **[A, Phase 0–1]**
**Research.** "The single most important non-negotiable foundation" — one governed definition of every metric so every screen/agent/engine computes WOS, fill, DOH, fulfillment identically.

**PRD today.** Definitions are scattered (rebalancer / fulfillment / planningV2). The fulfillment-vs-fill-rate note shows the right instinct.

**Recommendation.**
- **[A]** Extract a single **`lib/metrics.ts` (metric registry)** that is the *only* place DOH, availability, surplus, cluster/zonal fulfillment, and risk/excess value are defined; have all screens and the engine import from it. Low effort now, prevents definition drift as screens multiply, and is the seam a future semantic layer / agent grounding plugs into.

### 3.10 Scenario, resilience & disruption **[B / A→B, Phase 3]**
**Research.** The place a decision engine "out-classes a dashboard": digital twin baselines reality → Monte-Carlo across thousands of disruption variants → ranked mitigation brief; TTR/TTS/REI/WCVaR; rich India-specific taxonomy with election/bandh/weather calendar feeds.

**PRD today.** `ScenariosSection` = single deterministic what-if. No probabilistic sim, no resilience metrics, no event feeds.

**Recommendation.**
- **[A→B] Taxonomy + feeds first:** structure the existing what-if levers into the research's disruption taxonomy and wire an **India event-calendar feed** (elections/bandh/monsoon) — feasible incrementally.
- **[B] Then probabilistic:** add Monte-Carlo over demand/lead-time distributions and **two-stage stochastic recourse**; compute **TTR/TTS** from the network model and pre-position where TTR>TTS. Digital twin is the far end.

### 3.11 Agentic layer **[B, Phase 4]**
**Research.** Orchestrator + specialist agents (sense, demand, replenishment/transfer, capacity, scenario, RCA), each calling deterministic engines as schema-contracted tools, with RAG grounding, OPA-style policy, HITL gates, and durable (LangGraph/Temporal) orchestration.

**PRD today.** Deliberately non-agentic; LLM annotates.

**Recommendation.**
- **[B]** This is correctly last — the research itself says "land the deterministic core first; the engines are the product, the agents are the interface." The key *near-term* enabler is to **build every engine boundary (§3.1) as a strict JSON tool contract now**, so agents can be layered on later without re-plumbing. No agent build until Phases 1–3 give them grounded engines to call.

### 3.12 Master-data validation **[A, Phase 1]**
**Research.** Cross-system reconciliation of unit/ID-linkage errors "that silently break optimisers" — High impact, Low difficulty.

**PRD today.** Required-column checks + `unmatched_plan_line_uid`; no cross-file linkage/unit checks (e.g., SKUs in `inventory_snapshot` missing from `sku_master`; node IDs in `lead_times` absent from `cluster_definition`; unit/case-pack inconsistencies).

**Recommendation.**
- **[A]** Add a **pre-run reconciliation report**: orphan SKUs/nodes across files, unit/case-pack contradictions, stale dates, hierarchy completeness (feeds §3 open-risk #4). Surface as a blocking-or-warning panel on Data & Run. Cheap, high-trust, prevents garbage-in.

---

## 4. Phased roadmap (two tracks, mapped to the PRD's build sequence)

The PRD's own sequence (Data layer → Briefing → Stockout → Excess) is **Phase 0/1 of Track A**. The phases below extend it. Each item carries its theme number.

### Phase 0 — Seed the foundations *(fold into the current build; near-zero extra scope)* — **Track A**
- **Metric registry** `lib/metrics.ts` — single source of metric truth (§3.9).
- **DecisionBrief object** on every recommendation + **documented confidence formula** (§3.5).
- **Ground the annotator** to the DecisionBrief; add replication spot-check (§3.6).
- **Seed autonomy fields** (`reversibility`, `value`, `auto_execute_eligible`) — dormant, just in the schema (§3.8).
- **Censored-demand flags** in data validation (detect missing-SOH / lost-sales windows; exclude, don't zero) (§3.3 step 1).

### Phase 1 — Pragmatic decision-quality wins *(within current stack)* — **Track A**
- **Loss-attribution waterfall** + Briefing/Control-Tower panel (§3.4) — *highest ROI; do first.*
- **Master-data reconciliation report** on Data & Run (§3.12).
- **Uncertainty-lite safety stock** (compute σ, SS, ROP, service tiers; show beside `min_doh`) (§3.2 step 1).
- **Heuristic demand reconstruction** (pre-stockout extrapolation + comparable-SKU imputation) (§3.3 step 2).
- **Learning loop**: override reason codes + recommendation-adherence view (§3.7).

### Phase 2 — The deterministic optimization core *(architectural shift begins)* — **Track B**
- **Optimization service** (Python OR-Tools/PuLP) behind a strict JSON tool contract (§3.1, §3.11 enabler).
- **Transfer as MILP/min-cost-flow** emitting the existing recommendation shape (drop-in).
- **Rounding (case-pack/MOQ) and capacity as in-model constraints** (§3.1, capacity theme).
- **Joint transfer + PO** optimization; **binding-constraint + sensitivity** populate the DecisionBrief (§3.5 step 2).
- **Probabilistic-proper** SS/ROP/newsvendor once quantiles are available (§3.2 step 2).
- *Unblocks the deferred Decision Workbench, which becomes the optimizer's front-end.*

### Phase 3 — Scenario, resilience & disruption — **Track A→B**
- **Disruption taxonomy + India event-calendar feed** (§3.10 step 1) — Track A.
- **Monte-Carlo + two-stage stochastic recourse**; **TTR/TTS/REI** resilience, pre-position where TTR>TTS (§3.10 step 2) — Track B.
- Upgrades the existing Scenarios screen from single what-if to a probabilistic console.

### Phase 4 — Agentic layer & bounded autonomy — **Track B**
- **Specialist agents** calling the engines-as-tools; **RAG grounding**; **OPA-style policy engine**; **durable orchestration**; HITL gates (§3.11).
- **Bounded autonomy on IWIT** within planner-set caps (activate the Phase-0 fields) once adherence proves out; **PO/capacity stay HITL by policy** (§3.8).
- **Episodic memory + confidence recalibration**; conversational copilot; **digital twin** for plan validation (§3.7, §3.10).

### Track summary
- **Track A (Phases 0–1, parts of 3):** decision-quality, trust, and data-integrity wins that fit today's browser-first deterministic-JS stack. *Recommended to start immediately; several are higher-ROI than further screens.*
- **Track B (Phases 2–4):** the optimizer, probabilistic/resilience layer, and agents — the research's "real" decision engine. Each requires deliberate architecture change the current PRD excludes; sequence them only after Phase 0/1 land.

---

## 5. The PRD's open risks (§9), answered from the research

| PRD risk | Research-grounded answer |
|---|---|
| **#1 Fulfillment = planned-allocation, not actuals** | Acceptable for v1, but the research's **outcome-tracking / digital-twin "baseline reality"** discipline says reconcile against actual fulfillment over time. Add planned-vs-actual reconciliation in Phase 1's adherence view; full twin baseline in Phase 3–4. |
| **#2 Seller granularity (SKU-level attribute)** | Not directly addressed by the research. Keep v1 simplification; if multi-seller-per-SKU economics matter, it becomes a dimension in the optimizer's cost model (Phase 2), not a v1 blocker. |
| **#3 NodeState volume cap** | Fine short-term. The research's **feature store / lakehouse (L0–L1)** is the long-run answer to "every position queryable"; defer to Track B data foundation. |
| **#4 Hierarchy derivation fallback** | The research's **master-data validation** (§3.12) is exactly this: prefer an *explicit, validated* hierarchy; a flagged best-effort is acceptable **only** with the reconciliation report making the derivation visible. Don't silently compute fulfillment on a guessed hierarchy. |
| **#5 "POs to plan" derived from candidates, not a PO optimizer** | Correct gap. The research is explicit that **PO planning is its own (HITL) optimization** — it becomes a first-class output of the Phase-2 joint optimizer; the candidate-derived version is a fine v1 stand-in. |
| **#6 Day-over-day deltas vs irregular runs** | Minor. Label as "vs previous run (date)" rather than "yesterday"; no research conflict. |
| **#7 Excess redeploy respects forward-can't-serve-cross-cluster** | Aligns with the research's **multi-echelon / multi-leg-handshake** constraints — yes, gate redeploy by the echelon rule. This is the right constraint and previews MEIO logic. |

---

## 6. Appendix — principle traceability

Research **principle** → PRD status → addendum reference.

| Principle (both docs) | PRD status | Where addressed |
|---|---|---|
| Decision-centric, not report-centric | ✅ Present | Carry forward (§1.1) |
| Deterministic core / LLM never computes binding numbers | ✅ Present (LLM annotator-only) | Carry forward; deepen via grounding (§3.6) |
| Probabilistic edges (P10/P50/P90) | ❌ Missing | §3.2, Phase 1–2 |
| Demand unconstraining / SKU-572048 trap | ❌ Missing | §3.3, Phase 1 |
| Joint (not siloed) optimization | ❌ Missing | §3.1, Phase 2 |
| Rounding & capacity as first-class constraints | ⚠️ Post-hoc only | §3.1, Phase 2 |
| Bounded autonomy by reversibility/value | ❌ Missing | §3.8, Phase 0-seed → 4 |
| Explainable & auditable (decision brief + duals) | ⚠️ Partial (narrative, no constraints/sensitivities) | §3.5, Phase 0/2 |
| Grounded, no hallucinated numbers | ⚠️ Partial (narrative not bound to objects) | §3.6, Phase 0 |
| Human expertise as the policy layer (service tiers, thresholds) | ⚠️ Partial (`min_doh` only) | §3.2, §3.8 |
| Semantic/metric layer (governed definitions) | ⚠️ Partial (ad hoc, good instinct) | §3.9, Phase 0–1 |
| Learning loop (override→memory→recalibration→adherence) | ⚠️ Partial (raw outcomes only) | §3.7, Phase 1 |
| RCA / loss-attribution ("start here") | ❌ Missing | §3.4, Phase 1 |
| Master-data validation | ⚠️ Shallow | §3.12, Phase 1 |
| Scenario: Monte-Carlo + stochastic recourse | ❌ Missing (single what-if) | §3.10, Phase 3 |
| Resilience: TTR/TTS/REI/WCVaR | ❌ Missing | §3.10, Phase 3 |
| Disruption taxonomy + India event feeds | ⚠️ Partial | §3.10, Phase 3 |
| Digital twin | ❌ Missing | §3.10, Phase 3–4 |
| Agentic orchestration (engine-as-tool, policy, durable) | ❌ Missing (by design) | §3.11, Phase 4 |
| Data foundation: lineage / knowledge graph / streaming | ❌ Missing (manual upload) | §2 matrix, Phase 2–4 |
| Governance: immutable audit, evals, replication analysis | ⚠️ Thin | §3.6, §2 matrix |

**Legend:** ✅ present · ⚠️ partial · ❌ missing.
