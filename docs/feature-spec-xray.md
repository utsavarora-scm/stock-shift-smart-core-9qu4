# Feature Spec — X-Ray Vision (Glass-Box Planning)

**Status:** Draft for review · **Owner:** Utsav · **Date:** June 2026
**Companion to:** *PRD v2 — Inventory Planning Command Center*
**Builds on (do not duplicate):** v2 §7.9 metric registry · §7.5 DecisionBrief + confidence · §7.6 grounded annotator · §7.3 censored-demand flags · §7.7 learning loop · §8.8 history dependency

---

## 1. The problem this exists to kill

Planners at companies running SAP/Kinaxis don't distrust the **math** — they distrust the **inputs**. The forecast is stale, the lead time is a 2019 default, a `min_doh` was fat-fingered, master data is mis-mapped. Because they can't see *which* inputs fed a number or *how fresh/sane* those inputs are, they re-derive the whole calculation in a spreadsheet they control. That shadow spreadsheet is the real competitor — and it wins on exactly one axis: **transparency.**

The spreadsheet wins on transparency, loses on math/scale. SAP/Kinaxis win on math/scale, lose on transparency. **Nobody owns transparency-at-scale.** X-Ray Vision is StockBridge's claim on that ground.

**North star:** kill the shadow spreadsheet — make the planner trust the screen enough to stop re-deriving in Excel.

---

## 2. What it is — and what it is NOT

**Is:** every number on the screen is a live, drillable, self-attesting object. Click it and you see the formula, every input (recursively, down to raw cells), the **provenance and trust of each input**, the alternatives considered, and the risk of inaction — then ask follow-ups in a chat grounded to that exact data.

**Is NOT:** a tooltip that explains the formula. That is **explainability theater** — it explains the part nobody doubted (the math) and stays silent on the part everybody doubts (the inputs). If we ship only the formula prose, planners abandon it in week two.

> **The 90/10 rule for this feature.** ~90% of the trust value is in the **input-provenance-trust layer** (where did this come from, when, who touched it, does it look insane). ~10% is the formula. Build accordingly. If you find yourself polishing formula prose before provenance works, stop.

**The reframe:** X-Ray's job is not to prove a number is *right*. It is to be **honest about when a number might be wrong** — to flag its own weak ingredients at the point of decision. A system that says *"PO 320, based on a forecast that's 3× your trailing average"* earns more trust than one that's silently, confidently wrong.

---

## 3. Design principles (non-negotiable)

1. **Explanation is a byproduct of computation, never a reconstruction of it.** The same code path that produces the number produces its explanation. If an LLM (or any second path) ever re-derives an explanation that disagrees with the displayed number, trust is destroyed *permanently* — one mismatch and the planner never returns. This is the single hardest constraint and it drives the whole architecture (§5).
2. **Trust lives at the leaves.** Drill-down bottoms out not at a formula but at a raw input with provenance + trust signals. That terminal node is where trust is won or lost.
3. **AI narrates; it never computes.** Numbers come from deterministic tools (the v2 rule). The LLM's only jobs are narration, grounded Q&A, and anomaly sense-making (§6).
4. **Honest by default.** Weak inputs are flagged passively and always-on, not buried behind a hover. Confidence is hard-capped by the worst input (v2 §7.5).
5. **The moat is the graph, not the model.** The defensible IP is the deterministic provenance/trust kernel. The LLM is the interface to it.

---

## 4. The ValueNode model

Every displayed value becomes a `ValueNode`. The structure is recursive: a node's inputs are themselves nodes, until you reach **leaf nodes** (raw inputs) that carry provenance + trust instead of a formula.

```ts
type ValueNode = {
  id: string;                  // stable: `${entity}:${metric}` e.g. "572048@LKO:po_qty"
  label: string;              // "PO quantity"
  value: number | string;
  unit?: string;              // "units" | "days" | "₹"

  // INTERNAL nodes (have a formula + children)
  formula_id?: string;        // "order_up_to_po" — keys into the metric registry
  formula_human?: string;     // "S − (on-hand + on-order)"
  formula_ref?: string;       // → Formula Registry (§7.4): name · formula · philosophy · assumptions
  thresholds?: Record<string, number>;  // gating constants used, e.g. { NATIONAL_SUFFICIENCY_MULTIPLIER: 1.5 }
  inputs?: ValueNodeRef[];    // children, each {role, ref} — recursive

  // LEAF nodes (raw inputs — no formula)
  provenance?: {
    source_file: string;      // "demand_forecast_v3.csv"
    row?: number | string;    // row / record id
    field: string;
    uploaded_at?: string;     // ISO; null if unknown
    edited_by?: string;       // null if untouched since upload
    is_default?: boolean;     // true = system/global default, not a real config
  };

  // TRUST — present on every node, dominated by leaves
  trust: {
    freshness?: "fresh" | "aging" | "stale" | "unknown";   // needs history (§8.8)
    completeness: "real" | "derived" | "defaulted" | "unmapped";
    anomaly_flags: AnomalyFlag[];   // [] when clean
    confidence: number;             // 0–1, hard-capped by worst input
  };

  // DECISION nodes only
  alternatives?: Alternative[];     // transfer vs buy vs do-nothing (existing candidates)
  decision_path?: string[];         // the waterfall branches taken, thresholds inline — e.g.
                                    // ["band:below_norm", "national_sufficient:false (1200<1.5×1000)", "transfer_economical:false (₹12>₹8)"]
  counterfactual?: { if_no_action: Outcome; sensitivity?: Sensitivity[] };
};

type AnomalyFlag = {
  kind: "outlier" | "stale" | "missing_window" | "default_used" | "unit_mismatch" | "config_suspect";
  severity: "info" | "warn" | "block";
  detail: string;                 // "3.1× trailing 8-wk avg (12.7/day)"
};
```

**Three node kinds:**
- **Internal** — has `formula_id` + `inputs[]`. Carries no provenance (it's computed).
- **Leaf** — has `provenance` + `trust`, no formula. The trust terminal.
- **Decision** — an internal node that also carries `alternatives[]` + `counterfactual` (this is the DecisionBrief from v2 §7.5, now expressed as a ValueNode).

**Drill-down = graph traversal.** The UI renders the root value; expanding a node walks its `inputs[]`; a leaf shows provenance + trust. No special-casing per screen.

---

## 5. The trust layer (the actual product)

Every node — dominated by leaves — carries trust signals. These are the five questions a planner silently asks:

| Signal | Question it answers | Source today | Needs history? |
|---|---|---|---|
| **Provenance** | Which file/row/field, who touched it? | input manifest + row index | No — ships now |
| **Completeness** | Real value, or derived/defaulted/"Unmapped"? | v2 missing-data policy | No — ships now |
| **Sanity / anomaly** | Outlier vs peers / impossible value? | cross-sectional z-score, zero-where-nonzero, censored-demand flag (v2 §7.3) | Partial — intra-snapshot now |
| **Freshness** | How stale vs how stale is acceptable? | upload timestamp vs drift | **Yes** (§8.8) |
| **Configuration** | Real norm, or a global default masquerading as one? | `is_default` flag on leaf | No — ships now |

**Trust score (composite, 0–100).** Dominated by inputs, not the formula. Computed deterministically; **hard-capped by the worst leaf**: any `block`-severity flag caps the node's confidence so it can never read "high" on flagged data. This is the v2 §7.5 confidence formula, made recursive. The displayed `confidence` on a recommendation = its root node's trust score.

**The fat-finger moment.** When a leaf is anomalous (forecast 3× trailing), X-Ray surfaces it *at the point of decision*, not in a data-quality report nobody opens. That is the moment trust is built — the system caught its own bad input.

---

## 6. Where AI fits (and where it must not)

The AI has exactly three jobs. All three are narration/reasoning over the deterministic graph; none touch a number.

1. **Narrate the node** at the altitude the question implies (one-line peek vs full brief).
2. **Grounded Q&A** — the chat is RAG-bound to the clicked node's ValueNode + its subtree. "Why is the forecast high?" is answered from `provenance` + `anomaly_flags`, never from model memory. Reuse the v2 §7.6 grounded-annotator + replication discipline; on numeric variance across replications, **suppress the prose and show the deterministic brief**.
3. **Anomaly sense-making** — translate a flag into plain language and propose the likely cause ("this spike aligns with Diwali week + a promo not in your calendar"), clearly labeled as a hypothesis.

Anything beyond these means the LLM is inventing numbers → pull it back. **Test:** every quantity in any AI sentence must be traceable to a field in the node it's narrating.

---

## 7. Architecture & kernel refactor path

### 7.1 The core change
Today metrics are computed imperatively and intermediates are discarded (e.g. `rebalancer.ts` computes surplus transiently and throws it away — v2 §2.3). To make explanation a byproduct, **every metric must be defined once, as a pure function that returns a `ValueNode` instead of a `number`.** That single definition is the v2 §7.9 metric registry (`lib/metrics.ts`) — upgraded from "returns numbers" to "returns nodes."

```
v2 metric registry:   doh(node, sku) -> number
X-Ray kernel:         doh(node, sku) -> ValueNode   // value + formula + input refs + trust
```

Every screen renders from nodes. The number shows `node.value`; the X-ray shows the node. **One source of truth → the explanation can never drift from the number** (Principle 1).

### 7.2 Refactor sequence (incremental, not a rewrite)
1. **Define the `ValueNode` type + a `node()` builder** that records value, formula_id, input refs, and runs the trust evaluators.
2. **Trust evaluators** as pure functions: `provenanceOf(field)`, `anomalyScan(value, peers)`, `freshnessOf(field)` (returns `unknown` until §8.8), `completenessOf(field)`. These attach to any leaf.
3. **Wrap the leaves first** — turn raw CSV reads into leaf nodes with provenance (cheap; the input manifest already knows the file; add row index + timestamp).
4. **Wrap the kernel formulas** — `doh`, `availability`, `surplus`, `safety_stock`, `order_up_to`, `po_qty`, `fulfillment` — each returns an internal node referencing its input nodes. This is also where the **DecisionBrief becomes a decision node** (no new schema — DecisionBrief *is* a ValueNode with `alternatives` + `counterfactual`).
5. **Instrument the rebalancer to emit the binding reason** (v2 §7.5): capture which rejection bound the source choice. This is output instrumentation, **not** a change to the priority formula (consistent with v2 §9).
6. **Persist nodes lazily.** Store the decision node (the rec's full ValueNode tree, bounded — top-50 recs) on the `Recommendation`. For arbitrary metric drill-downs, **recompute on demand** from stored inputs using the *same kernel* (safe because the kernel is the single source of truth) rather than persisting a node per cell at 100K-SKU scale.

### 7.3 Performance & storage
- **Don't persist a node per cell.** Persist decision-node trees (bounded) + raw inputs; recompute non-decision drill-downs on click from the kernel.
- **Lazy expansion.** The peek (hover) needs only the node + its direct children; the full tree streams on click. Don't build the whole DAG eagerly.
- **`inputs_snapshot` is a minimal slice** (only the values used), not a full input dump (v2 §7.5).
- Client-side compute stays (v2 philosophy); the kernel runs in the browser exactly where the rebalancer runs today. No new infra for the wedge.

### 7.4 Formula registry (the "philosophy" layer)
Every `formula_id` resolves to a registry entry: `{ name, formula_human, philosophy, assumptions }` — the single, governed answer to "what does this metric *mean* and why is it defined this way?" (e.g. why ROP = norm, why fulfillment ≠ fill-rate, why national-sufficient uses 1.5×). This is what serves the "explain the philosophy" requirement and doubles as onboarding/tribal-knowledge capture.

**Co-location discipline (critical).** The registry must not be a free-floating doc that can drift from the code — a formula card that says one thing while `metrics.ts` computes another is the exact trust-killer this feature exists to prevent. So the registry is the **single source of truth that `metrics.ts` imports from** (or is co-located with each metric and the node's `formula_ref` points at it), never a parallel hand-maintained file. The `formula_human` shown in the X-ray and the registry entry are the same string.

### 7.5 Fix-first — provenance gaps & known code-bugs (verified)
X-Ray exposes its own foundation honestly, so these must be fixed *before* the wedge ships or the panel will surface blanks and incomplete "why-nots":

1. **Provenance not captured at ingest.** CSVs are parsed straight into values; `{source_file, row, uploaded_at, edited_by?, is_default}` is not retained. This is the leaf trust payload — fix first (Build §12 step 1).
2. **`chosen_source_lead_time` is hardcoded `undefined`** (`lib/decisionBrief.ts:94`). The lead-time leaf and the "short lead time vs cover window" driver render empty today. Populate it from the chosen source's lane.
3. **`restrictToCluster` drops sources before they reach `rejected_sources`** (`lib/rebalancer.ts:161` — the `return` fires before the eval is pushed). When cluster restriction is on, the X-ray "why not transfer from X" is silently incomplete. Record cross-cluster rejections with reason `cluster_restricted` instead of dropping them.
4. **Priority-score weights are unversioned constants.** The score is persisted but the `0.5/0.3/0.2` weights are not, so an old run's score can't be re-explained if they change. Stamp the weight set onto the trace (or version it) for run-over-run reproducibility (§8.5).
5. **Master-data reconciliation is computed but not persisted.** Persist it so the `data_completeness` / `completeness` trust signal is reproducible per run, not recomputed from possibly-changed inputs.

*(Bugs 2–3 verified against the repo on review; both directly degrade X-ray quality, which is why they surface here rather than in a backlog.)*

---

## 8. UX spec

### 8.1 Modes
- **Passive trust flags: always on.** Numbers with `warn`/`block` anomaly flags carry a small marker (dot/underline) **regardless of X-Ray toggle** — the planner must know which numbers to distrust without hunting.
- **X-Ray toggle: deep drill on demand.** When ON, all numbers become drillable (dotted underline). When OFF, the screen is today's clean black box — useful as a deliberate contrast ("this is what SAP shows you").

### 8.2 Interaction ladder (progressive disclosure)
1. **Hover → peek:** formula + top 2 inputs + one-line trust summary.
2. **Click → panel:** full ValueNode tree (expand/collapse), alternatives ("why buy not transfer"), counterfactual ("if you don't act"), trust score, grounded chat.
3. **Chat → grounded thread:** anchored to the node; suggested questions + free text; opens the real chat for deep follow-up.

### 8.3 Two-way audit (the spreadsheet-killer)
The panel doesn't just *show* a bad input — it lets the planner **correct it inline and re-run live.** Flag forecast as wrong → "use trailing avg 12.7" → PO recomputes in front of them (in the mockup, 320 → 0: "no PO required") → the override is logged to episodic memory (v2 §7.7). In Excel they'd fix the cell; here they fix the cell **and keep the math, the audit trail, and the scale.** Corrections feed the learning loop and the master-data reconciliation report (v2 §7.12).

### 8.4 The 80/20 — don't gold-plate the trivial
All numbers are drillable, but invest the deep trust UX where distrust actually lives: **(a) every recommended action, (b) any number carrying an anomaly flag, (c) the north-star metrics (cluster/zonal fulfillment).** A routine, clean, non-decision number gets a basic peek, not the full treatment.

### 8.5 Run-over-run trace compare
Because traces persist per run, the **Compare** screen can diff two runs' ValueNodes for the same number and answer the question planners actually ask: *"why did this PO change from 320 to 180 since last run?"* The diff walks the two trees and surfaces which **input** moved (forecast 40→16/day), which **branch** flipped (`decision_path`: was `transfer_economical:false` → now `true`), or which **threshold/weight** changed — i.e. it attributes the *change in the number to the change in its inputs*, deterministically. This is high-trust, reuses the existing Compare screen, and is why §7.5(4) insists priority-weights be versioned. Ships after the wedge; build the trace to support it from day one.

---

## 9. The one-number wedge — ship this first

Do **not** X-ray all 9 screens on day one. Prove the trust lift on a single high-stakes number, then generalize.

**Target:** the **PO / transfer recommendation quantity** on Stockout Watch — it already has DecisionBrief scaffolding (v2 §7.5) and it's where distrust is highest and money moves.

**Build steps**
0. **Fix-first (§7.5):** capture provenance at ingest; fix `chosen_source_lead_time` and the `restrictToCluster` rejected-source drop — so the PO's leaves and its "why-not" are complete before anything renders.
1. `ValueNode` type + `node()` builder + trust evaluators; seed the **Formula Registry (§7.4)** with the PO-related metrics (co-located with `metrics.ts`).
2. Leaf provenance for the 6 inputs to a PO: forecast, lead time, review period, σ/SS, on-hand, on-order.
3. Decision node for PO qty (= DecisionBrief as ValueNode) with alternatives + counterfactual + binding reason + **`decision_path`** (the action-planner waterfall branches taken, thresholds inline).
4. Anomaly scan on the forecast leaf (cross-sectional outlier + censored-demand flag).
5. UI: passive flag on the rec number + X-Ray panel with the drill tree, why-buy-not-transfer, if-you-don't-act, trust score.
6. Grounded chat on the node (3 canned-grounded suggestions + free text).
7. Inline correct-and-rerun on the forecast leaf.
8. *(after the wedge proves out)* run-over-run trace compare on the Compare screen (§8.5).

**Ship criteria / what to measure**
- Planners can trace the recommended quantity to raw inputs in <10 seconds.
- The forecast anomaly is caught and surfaced before approval in test data.
- **Adoption signal:** does the planner stop re-deriving *this* number in Excel? If yes on one number, generalize. If no, you've spent a week, not a quarter.

---

## 10. Phasing (maps to v2 roadmap)

- **Phase 0 (with current build):** `ValueNode` type, kernel-as-node-builder seam on `lib/metrics.ts`, leaf provenance, decision node = DecisionBrief, binding-reason instrumentation, intra-snapshot anomaly scan. (Most of this is *already* in v2 Phase 0 — X-Ray is the user-facing payoff of those foundations.)
- **Phase 1:** the one-number wedge UI end-to-end (PO rec) + grounded chat + two-way audit; wire corrections into the learning loop (§7.7) and reconciliation report (§7.12).
- **Phase 1.5 (gated on §8.8 history):** freshness/drift trust signals (stale-input detection) once run-over-run snapshots accumulate. Until then, freshness reads `unknown` and we show provenance + sanity only.
- **Phase 2+:** generalize X-Ray to all decision numbers and the north-star metrics; when the Phase-2 optimizer lands, `binding_constraint` and `sensitivities` upgrade from heuristic proxies to real solver duals — the X-ray "what would change it" becomes exact.

---

## 11. What it reuses (nothing here is net-new infra)

| X-Ray needs | Already specced in v2 |
|---|---|
| Single metric definitions | §7.9 metric registry |
| Decision node + confidence | §7.5 DecisionBrief + confidence formula |
| Grounded narration + replication | §7.6 grounded annotator |
| Anomaly/censored-demand flags | §7.3 censored-demand detection |
| Provenance / "Unmapped" / defaults | §8 missing-data policy + §7.12 reconciliation |
| Correction → memory loop | §7.7 learning loop |
| Freshness signal | §8.8 history (gated) |

X-Ray is not a new pillar — it's the **interactive surface** of the Phase-0/1 trust foundations already in v2.

---

## 12. Risks & failure modes (read before building)

1. **Explainability theater** — shipping formula prose without the provenance/trust layer. Mitigation: §2 90/10 rule; build leaves first.
2. **Explanation drift** — explanation diverges from the number. Mitigation: Principle 1 — explanation is a byproduct of the one kernel; never a second path.
3. **Garbage-provenance ceiling** — can't show "stale" without history. Mitigation: ship provenance + intra-snapshot sanity now; gate freshness on §8.8; never fake a freshness signal.
4. **Scope blow-out** — X-raying everything at once. Mitigation: §9 one-number wedge; 80/20 in §8.4.
5. **Performance** — node-per-cell at 100K SKUs. Mitigation: §7.3 — persist decision trees, recompute the rest on demand, lazy expansion.
6. **AI overreach** — LLM starts implying numbers. Mitigation: §6 three-jobs rule + traceability test + replication suppression.

---

## 13. Success metrics — the trust curve

- **Primary:** shadow-spreadsheet usage drops (survey + observed) — the only metric that matters.
- Override rate and **time-to-approve** fall as trust compounds.
- **X-ray-before-approve frequency declines over time** — early on planners inspect everything; as trust builds they inspect less. That decline *is* the trust curve, and it's the same flywheel as the v2 §7.7 adherence loop.
- Count of bad inputs caught/corrected via two-way audit (proves the input thesis and feeds master-data quality).

---

## 14. Competitive framing (the one-liner)

> SAP and Kinaxis show you the answer. The spreadsheet shows you the work. **X-Ray Vision is the first to show you the work *and* the answer at network scale — and to tell you, honestly, which inputs you shouldn't trust.** That's transparency-at-scale, and nobody owns it yet.
