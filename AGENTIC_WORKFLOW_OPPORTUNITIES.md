# Agentic Workflow Opportunities

This document identifies deterministic/heuristic-driven workflows in the Inventory Planning Command Center where LLM/agentic reasoning can improve decision quality, explainability, or planner productivity. It also includes an implementation plan for the top quick-win opportunities.

## Existing LLM backbone

The codebase already has the plumbing for adding new agents:

- `app/api/agent/route.ts` — OpenRouter proxy with an `agent_id` switch (`recommendation-reasoning`, `exception-analysis`, `why-not-source`, `recs-chat`).
- `lib/aiAgent.ts` — Client-side wrapper for `/api/agent` and `/api/upload`.
- `lib/jsonParser.ts` — Bulletproof LLM JSON parser with code-block extraction and fix heuristics.
- `lib/fetchWrapper.ts` — Iframe-aware fetch wrapper.
- `app/page.tsx:291–415` — Existing on-demand reasoning and exception flows.

New agents should be added as additional `agent_id` cases in `app/api/agent/route.ts` and invoked through `callAIAgent` on the client.

---

## Full opportunity inventory

### 1. Rebalancing & source selection

| Aspect | Detail |
|---|---|
| **Location** | `lib/rebalancer.ts`, `rebalance()` lines 217–221 |
| **Current heuristic** | For each `(dest_node, sku)` shortfall, choose the transfer source by shortest lead time, then largest surplus. |
| **Limitation** | Ignores transfer cost, margin saved, source fragility after the transfer, lane capacity, MOQ/pack-size, and network-wide competition for the same surplus. Cannot split a shortfall across multiple sources. |
| **Agentic enhancement** | Add a `source-selection-agent` that scores each viable candidate with structured output: `source_score`, `risk_to_source`, `estimated_net_benefit`, `capacity_ok`, `recommend_split`. Keep the deterministic fast path; invoke the agent only for contested/high-value shortfalls. |
| **Data needed** | `CandidateEval[]`, `lane_overrides`, `sku_economics` (ASP, margin, cost), warehouse capacity, projected DOH at source after transfer, demand velocity at destination. |
| **Nearby LLM** | `why-not-source` agent already explains rejected candidates. |

### 2. Shortfall trigger projection

| Aspect | Detail |
|---|---|
| **Location** | `lib/rebalancer.ts`, lines 134–145 |
| **Current heuristic** | `projectedInv = stock - (daily * minLt)`; flag shortfall if `projectedDoh < normDoh`. |
| **Limitation** | Uses shortest incoming lead time as a blunt proxy; does not incorporate demand volatility, censored-demand flags, or service-tier targets. |
| **Agentic enhancement** | A `demand-risk-agent` adjusts effective daily demand/lead time for censored-demand signatures and seasonality before the shortfall test. |
| **Data needed** | `data_quality_flags` (`lost_sales_suspected`, `missing_soh_window`), forecast curve, `safety_stock.csv`, historical WMAPE for the SKU. |

### 3. Priority scoring & ranking

| Aspect | Detail |
|---|---|
| **Location** | `lib/rebalancer.ts`, lines 19–24 and 253–260 |
| **Current heuristic** | `priorityScore = shortfallSeverity*0.5 + demandVelocity*0.3 - ltPenalty*0.2` with hardcoded global weights. |
| **Limitation** | Weights are constants; cannot adapt to planner goals (service target vs. cost focus) or learn from outcomes. |
| **Agentic enhancement** | A `priority-tuning-agent` recommends weights given a planner goal (e.g., “maximize zonal fulfillment under ₹X transfer budget”) and explains trade-offs. Later, learn optimal weights from approval/drop outcomes. |
| **Data needed** | Run aggregates, `candidate_actions` with `net_benefit`, historical disposition reasons, service target. |

### 4. Action planning (buy vs transfer vs schedule)

| Aspect | Detail |
|---|---|
| **Location** | `lib/actionPlanner.ts`, `remediation()` lines 51–84 and `planAction()` lines 86–107 |
| **Current heuristic** | Strict if/else ladder: open PO covers norm → schedule; national sufficient + economical transfer → transfer; vendor lead > transfer lead → bridge transfer + PO; else → order top-up. |
| **Limitation** | Binary rules miss vendor reliability, category strategy, expiration risk, capacity appointment availability, and near-threshold cases. |
| **Agentic enhancement** | Keep deterministic function as fast default; add an `action-advisor-agent` for low-confidence or near-threshold rows. Outputs structured `ActionAdvice` with `recommended_action`, `qty`, `bridge_qty`, `rationale`, `confidence`. |
| **Data needed** | `ActionInput` fields, `lane_overrides`, `warehouse_capacity`, `category_mix_constraints`. |
| **Nearby LLM** | `ActionCenterSection.tsx` recomputes `planAction` live; agent call can be inserted for flagged rows. |

### 5. Economic gating threshold

| Aspect | Detail |
|---|---|
| **Location** | `lib/actionPlanner.ts`, line 57 |
| **Current heuristic** | `economical = i.viableTransfer && i.transferCostPerUnit < i.marginPerUnit` |
| **Limitation** | Rigid unit-cost vs unit-margin rule ignores working-capital cost, vendor MOQ, stockout cost, and probability of demand realization. |
| **Agentic enhancement** | Agent computes a contextual “transfer worth-it” score using probabilistic demand and total landed cost. |
| **Data needed** | SKU economics, forecast error distribution, actuals history, vendor lead-time variance. |

### 6. Confidence & explainability

| Aspect | Detail |
|---|---|
| **Location** | `lib/decisionBrief.ts` lines 48–67 and `lib/metrics.ts` lines 193–204 |
| **Current heuristic** | `confidence = 0.45*sev + 0.35*margin + 0.20*slack`, then multiplied by data completeness and capped at 0.5 for flagged rows. Deductions are hardcoded. |
| **Limitation** | Weights and caps are engineered guesses; not correlated with real planner approval behavior. |
| **Agentic enhancement** | A `confidence-calibration-agent` predicts the probability a planner will approve a recommendation given its `DecisionBrief`, historical approval/drop outcomes, and execution results. Outputs calibrated `adherence_probability`. |
| **Data needed** | `DecisionBrief`, `Recommendation.disposition_reason`, `Recommendation.disposition_note`, `ExecutionOutcome`, historical run data. |

### 7. Binding-constraint proxy

| Aspect | Detail |
|---|---|
| **Location** | `lib/decisionBrief.ts`, `bindingConstraint()` lines 28–36 |
| **Current heuristic** | Returns the first matching insight type as the binding constraint. |
| **Limitation** | PRD §7.5 notes this is only a heuristic proxy; true sensitivities require solver duals. |
| **Agentic enhancement** | A `sensitivity-agent` synthesizes a “what would change this decision” narrative from candidate actions and rejection reasons, plus threshold values. |
| **Data needed** | `DecisionBrief`, `RecommendationCandidate[]`, `rejected_sources`. |

### 8. Exception & insight detection

| Aspect | Detail |
|---|---|
| **Location** | `lib/rebalancer.ts`, lines 26–31; `lib/planningV2.ts`, lines 656–746 |
| **Current heuristic** | Static one-size-fits-all text per exception type; isolated threshold rules for V2 insights. |
| **Limitation** | Does not reflect actual SKU/node/network surplus/cost; rules fire in isolation and cannot combine weak signals. |
| **Agentic enhancement** | `exception-action-agent` generates tailored `suggested_action` per exception; `insight-synthesis-agent` combines weak signals into higher-level business insights with severity justifications. |
| **Data needed** | Exception object, NodeState for SKU-node, network surplus, economics; `Recommendation`, `RecommendationCandidate[]`, `insight_types`, `data_quality_flags`. |
| **Nearby LLM** | `exception-analysis` agent already exists; `handleFlagExceptions()` in `app/page.tsx` already POSTs LLM-generated exceptions. |

### 9. Loss attribution & root-cause analysis

| Aspect | Detail |
|---|---|
| **Location** | `lib/lossAttribution.ts`, lines 52–59 and 107–126 |
| **Current heuristic** | Fixed priority list: `no_feasible_source > vendor_unavailable > capacity_block > po_delay > residual`; first match wins. |
| **Limitation** | Forces a single driver; cannot reason about upstream root causes (e.g., forecast bias caused the PO delay). |
| **Agentic enhancement** | `rca-agent` produces probabilistic multi-driver attribution and a ranked list of fixes from `nodeStates`, `insights`, `actuals`, and `execution_outcomes`. |
| **Data needed** | `NodeStateRow[]`, `RebalanceException[]`, `ExecutionOutcome[]`, `ForecastAccuracyResult`. |
| **Nearby LLM** | `BriefingSection.tsx:160` already renders `computeLossAttribution()`; agent can narrate drivers. |

### 10. Forecast accuracy diagnostics

| Aspect | Detail |
|---|---|
| **Location** | `lib/forecastAccuracy.ts`, lines 38–87; `lib/metrics.ts`, lines 94–110 |
| **Current heuristic** | Computes WMAPE and bias, then sorts breakdowns by absolute error. |
| **Limitation** | WMAPE is descriptive, not diagnostic; cannot explain whether error is due to lost sales, promotion, lead-time variance, or data quality. |
| **Agentic enhancement** | `forecast-diagnostics-agent` inputs the `ForecastAccuracyResult` + inventory positions + data-quality flags; outputs diagnostic and top recommendations. |
| **Data needed** | `ForecastAccuracyResult`, `NodeStateRow[]`, `data_quality_flags`, `sku_master` dimensions. |

### 11. Scenario planning

| Aspect | Detail |
|---|---|
| **Location** | `app/sections/ScenariosSection.tsx`, `createScenario()` lines 41–136 |
| **Current heuristic** | Clones recommendations, scales `transfer_qty` by `1 + uplift/100`, bumps `priority_score`, adjusts GMV/margin/cost linearly. |
| **Limitation** | Does not re-run the engine, so it cannot capture second-order effects (new shortfalls, source depletion, capacity breaches). |
| **Agentic enhancement** | `scenario-designer-agent` suggests realistic disruption parameters from historical patterns or event context, then interprets the delta after a real engine re-run. |
| **Data needed** | Base run recommendations, `ScenarioConfig`, historical run diffs, optional event calendar. |

### 12. Excess disposition

| Aspect | Detail |
|---|---|
| **Location** | `app/sections/ExcessRadarSection.tsx`, lines 41–64 |
| **Current heuristic** | `if (reachable.length > 0) redeploy; else if (shorts.length > 0) hold; else liquidate`. |
| **Limitation** | Reachability ignores transfer cost, demand timing, liquidation value, category constraints, perishability. |
| **Agentic enhancement** | `excess-disposition-agent` scores redeploy/hold/liquidate value per row and recommends specific target node/quantity. |
| **Data needed** | Excess `NodeStateRow`, reachable shortfalls, lane costs, SKU economics, `category_mix_constraints`. |

### 13. Optimized plan / batch selection

| Aspect | Detail |
|---|---|
| **Location** | `app/sections/OptimizedPlanSection.tsx`, `buildLocalFallbackPlan()` lines 69–156 |
| **Current heuristic** | Greedy ranking by net benefit / priority score. |
| **Limitation** | Ignores capacity buckets, MOQ, joint lane capacity, and whether selecting one transfer blocks another. |
| **Agentic enhancement** | `plan-batch-agent` groups recommendations into executable batches by source dispatch date / destination arrival / capacity bucket, flags conflicts, suggests splits/deferrals. |
| **Data needed** | Recommendations, `warehouse_capacity`, `lane_overrides`, `OptimizedPlanLine` schema. |

### 14. Run comparison & change narration

| Aspect | Detail |
|---|---|
| **Location** | `lib/runDiff.ts`, lines 20–51; `app/sections/CompareSection.tsx`, lines 135–138 |
| **Current heuristic** | Diff by `(sku, source_node, dest_node)` key; classifies added/removed/changed/unchanged. |
| **Limitation** | Tells *what* changed but not *why*; cannot group by category/zone or explain root causes. |
| **Agentic enhancement** | `run-comparison-agent` consumes `RunDiffResult`, run metadata, and aggregates; produces narrative summary and highlights high-impact changes. |
| **Data needed** | `RunDiffResult`, run objects, `NodeStateRow[]` for both runs. |

### 15. Data quality & reconciliation

| Aspect | Detail |
|---|---|
| **Location** | `lib/planningV2.ts`, `detectDataQualityFlags()` lines 394–427; `buildReconciliationReport()` lines 916–958 |
| **Current heuristic** | Three binary censored-demand signatures; counts unmapped SKUs, missing hierarchy nodes, missing economics, orphaned lanes. |
| **Limitation** | Cannot distinguish lost sales from planned stockouts/promotions/new products; counts alone do not tell which gaps matter most. |
| **Agentic enhancement** | `data-steward-agent` triages flags and suggests likely cause + whether to exclude/impute/trust; `reconciliation-agent` ranks gaps by business impact and suggests master-data corrections. |
| **Data needed** | `DataQualityFlag[]`, `ReconciliationReport`, `sku_master`, demand/forecast totals per SKU, historical `actuals`. |

### 16. Learning loop & adherence calibration

| Aspect | Detail |
|---|---|
| **Location** | `models/Recommendation.ts` lines 74–76; `models/ExecutionOutcome.ts` |
| **Current heuristic** | Disposition reasons are captured but not fed back into confidence or auto-execution eligibility. |
| **Limitation** | No adherence metric or recalibration — the core feedback loop for autonomy is missing. |
| **Agentic enhancement** | `adherence-agent` computes per-action-type approval rates and realized vs predicted `gmv_protected`, then feeds back into confidence formula and `auto_execute_eligible` seeds. |
| **Data needed** | Recommendations, dispositions, `ExecutionOutcome`, `actuals`. |

---

## Top quick wins: implementation plan

These four opportunities were selected because they are **low effort** (single new agent prompt + one UI/API insertion), **high impact** (visible to planners), and **low risk** (post-hoc annotation or suggestion, not replacing deterministic decisions).

### Quick win 1: Loss-attribution RCA narration

**Goal:** Replace the deterministic priority-waterfall loss attribution with a probabilistic, multi-driver narrative that explains *why* each unit of shortfall occurred.

**Files to change:**
- `app/api/agent/route.ts` — add `agent_id: "loss-attribution"` case.
- `lib/lossAttribution.ts` — keep deterministic fallback; add async `explainLossAttribution()` helper.
- `app/sections/BriefingSection.tsx` — call the new helper and render narrative.

**Steps:**
1. Define input schema for the agent: `NodeStateRow[]`, `RebalanceException[]`, `ExecutionOutcome[]`, `ForecastAccuracyResult`.
2. Add a structured system prompt in `app/api/agent/route.ts` asking for:
   - `drivers`: array of `{ cause, probability, affected_units, description }`
   - `ranked_fixes`: array of `{ action, expected_impact, rationale }`
   - `summary`: one-paragraph narrative
3. Implement `explainLossAttribution(runId, inputs)` in `lib/lossAttribution.ts` that:
   - Calls `/api/agent` via `callAIAgent` with `agent_id: "loss-attribution"`
   - Parses JSON through `parseLLMJson`
   - Falls back to the deterministic waterfall if parsing fails or costs are missing
4. In `BriefingSection.tsx`, load the explanation alongside `computeLossAttribution()` and render it in a collapsible panel.
5. Cache the result per `run_id` in component state; do not re-call on every render.

**Acceptance criteria:**
- Briefing section shows a narrative explaining shortfall drivers for the current run.
- Deterministic attribution still renders as a table/chart for traceability.
- Fallback works when `MOONSHOT_API_KEY` is unset or the LLM errors.

---

### Quick win 2: Personalized exception suggested actions

**Goal:** Replace the static `SUGGESTED_ACTIONS` map with LLM-generated, context-aware suggested actions for each exception.

**Files to change:**
- `app/api/agent/route.ts` — add `agent_id: "exception-suggested-action"` case.
- `lib/rebalancer.ts` — replace static map with a function that can be enhanced later; keep static strings as fallback.
- `app/api/exceptions/route.ts` — optionally enrich stored exceptions with agent-generated text.
- `app/sections/BriefingSection.tsx` or wherever exceptions are rendered — show enhanced suggested action.

**Steps:**
1. Add `agent_id: "exception-suggested-action"` in `app/api/agent/route.ts`.
   - Prompt asks for `suggested_action` (1 sentence), `rationale` (1–2 sentences), `next_steps` (bullets).
   - Inputs: exception type, SKU, node, projected DOH, national surplus, economics.
2. In `lib/rebalancer.ts`:
   - Change `SUGGESTED_ACTIONS` from a constant to `getSuggestedAction(exception, context)`.
   - Default returns the existing static strings; agent-enhanced path is called later.
3. In the client (e.g., `BriefingSection.tsx` or exception detail UI), when expanding an exception:
   - Call `callAIAgent` with `agent_id: "exception-suggested-action"` and the exception context.
   - Render `suggested_action`, `rationale`, `next_steps`.
   - Cache per exception ID.
4. Ensure fallback to static text if the agent fails.

**Acceptance criteria:**
- Each exception shows a tailored suggested action when expanded.
- Static fallback text still appears immediately while the agent loads.
- No API call is made for exceptions that are never expanded.

---

### Quick win 3: DecisionBrief “what would change it” sensitivity

**Goal:** Add a sensitivity narrative to each recommendation that explains what threshold change would alter the recommended action.

**Files to change:**
- `app/api/agent/route.ts` — add `agent_id: "sensitivity-narrative"` case.
- `lib/decisionBrief.ts` — add `buildSensitivityNarrative(brief, candidates, rejectedSources)`.
- `app/sections/RecommendationsSection.tsx` — render the narrative in the recommendation detail panel.

**Steps:**
1. Add `agent_id: "sensitivity-narrative"` case.
   - Prompt asks for:
     - `narrative`: paragraph explaining what would change the decision
     - `thresholds`: array of `{ variable, current_value, flip_value, direction }`
     - `key_risk`: single sentence on the biggest assumption
   - Inputs: `DecisionBrief`, `RecommendationCandidate[]`, `rejected_sources`.
2. In `lib/decisionBrief.ts`:
   - Add `buildSensitivityNarrative(recommendation)` that assembles inputs and calls `/api/agent`.
   - Keep the existing `bindingConstraint()` function unchanged as fallback metadata.
3. In `RecommendationsSection.tsx`:
   - Add a “Sensitivity” tab or expandable section in the recommendation detail view.
   - Load sensitivity on demand and cache per recommendation ID.
4. Add structured response normalization in `app/api/agent/route.ts` if needed.

**Acceptance criteria:**
- Recommendation detail includes a “What would change this decision?” section.
- Threshold values are surfaced as structured data (e.g., table).
- Fallback shows deterministic `bindingConstraint` text if agent fails.

---

### Quick win 4: Forecast accuracy diagnostics

**Goal:** Add LLM-generated diagnostic commentary to the forecast accuracy screen that explains *why* certain SKUs/zones are chronically wrong and what to do about it.

**Files to change:**
- `app/api/agent/route.ts` — add `agent_id: "forecast-diagnostics"` case.
- `lib/forecastAccuracy.ts` — add `explainForecastAccuracy(result, nodeStates, flags)`.
- `app/sections/ForecastAccuracySection.tsx` — render diagnostic commentary.

**Steps:**
1. Add `agent_id: "forecast-diagnostics"` case.
   - Prompt asks for:
     - `summary`: 2–3 sentence executive summary
     - `findings`: array of `{ dimension, finding, likely_cause, recommended_action }`
     - `watch_list`: top 5 SKU-node-zone combinations to investigate
   - Inputs: `ForecastAccuracyResult`, `NodeStateRow[]`, `data_quality_flags`, `sku_master` dimensions.
2. In `lib/forecastAccuracy.ts`:
   - Add `explainForecastAccuracy(...)` that calls `/api/agent`.
   - Keep deterministic computation unchanged.
3. In `ForecastAccuracySection.tsx`:
   - Add a “Diagnostic commentary” panel above or beside the WMAPE/bias tables.
   - Call the explainer when the section mounts or when the run changes.
   - Cache per `run_id`.

**Acceptance criteria:**
- Forecast accuracy screen shows a generated diagnostic summary.
- Findings link back to the existing tables (e.g., highlight the watched SKU-node rows).
- Fallback shows raw WMAPE/bias tables if the agent fails.

---

### Quick win 5: Data-steward triage for data-quality flags

**Goal:** Add an LLM-powered triage layer that explains *why* a data-quality flag likely fired and recommends whether to exclude, impute, or trust the row.

**Files to change:**
- `app/api/agent/route.ts` — add `agent_id: "data-steward-triage"` case.
- `lib/planningV2.ts` — expose `DataQualityFlag` context needed by the agent.
- `app/sections/DashboardSection.tsx` — render triage commentary in the reconciliation panel.

**Steps:**
1. Add `agent_id: "data-steward-triage"` case.
   - Prompt asks for:
     - `likely_cause`: one of `lost_sales`, `planned_stockout`, `promotion`, `new_product`, `data_error`, `other`
     - `confidence`: high/medium/low
     - `recommendation`: `exclude`, `impute`, `trust`, `investigate`
     - `rationale`: 1–2 sentences
   - Inputs: flag type, SKU, node, forecast curve, stock history window, `sku_master`.
2. In `app/sections/DashboardSection.tsx`:
   - For each flag in the reconciliation report, add a “Triage” button.
   - On click, call the agent and show the structured triage result.
   - Cache per flag key.
3. Optionally store the triage result back to the flag object if persistence is desired later.

**Acceptance criteria:**
- Each data-quality flag can be triaged with one click.
- Triage output includes likely cause, confidence, and recommendation.
- No persistence required in v1; results are computed on demand.

---

## Suggested implementation order

1. **Personalized exception suggested actions** — smallest surface area, immediate planner value, low risk.
2. **Loss-attribution RCA narration** — high visibility on the landing screen; pairs well with existing loss-attribution chart.
3. **Forecast accuracy diagnostics** — natural extension of an existing screen that currently only presents numbers.
4. **DecisionBrief sensitivity narrative** — adds explainability to the core recommendation object.
5. **Data-steward triage** — useful for onboarding and data-quality trust, but lower daily frequency.

---

## Risk mitigation patterns

All quick wins should follow these patterns to keep the system deterministic and safe:

- **Post-hoc only:** LLM outputs are annotations or suggestions; the deterministic engine continues to own the canonical recommendation/action.
- **Structured JSON prompts:** Every agent returns a predictable schema so the UI can render without brittle string parsing.
- **Parse through `lib/jsonParser.ts`:** Use `parseLLMJson` to handle code blocks and malformed output.
- **Fallback on failure:** Every agentic path must fall back to the existing deterministic output when the LLM errors, returns garbage, or API keys are missing.
- **Per-object caching:** Cache LLM results by ID (`run_id`, `exception_id`, `recommendation_id`, `flag_key`) to avoid repeated calls and cost.
- **Load on demand:** For detail panels, call the agent only when the user expands the section.
- **Respect iframe context:** Use `fetchWrapper` and `callAIAgent` for all client-side calls so errors are forwarded to the parent window.

---

## Future roadmap (after quick wins)

Once the quick wins are stable, consider the higher-impact structural agents:

1. **Source-selection refinement** — specialist agent for contested/high-value shortfalls.
2. **Action-plan contextual advisor** — wrap `planAction()` in `ActionCenterSection.tsx`.
3. **Confidence calibration via adherence** — close the feedback loop using `disposition_reason` and `ExecutionOutcome`.
4. **Excess disposition agent** — move excess decisions from reachability rules to value scoring.
5. **Optimized plan batching agent** — group plan lines into executable batches with conflict detection.
6. **Scenario designer agent** — generate realistic disruption parameters and interpret engine re-runs.
7. **Run comparison narration agent** — explain *why* recommendations changed between runs.
8. **Adherence and auto-execution agent** — compute approval rates and feed back into `auto_execute_eligible`.
