# Claude Code kickoff — X-Ray Step 1 (provenance-at-ingest + ValueNode foundation)

Paste the block below into Claude Code in the repo. It is scoped to the **foundation only** (no UI yet), plan-gated, and test-gated. Steps 3–6 of the wedge (PO ValueNode tree, override capture, X-Ray UI, measure) come in later sessions — see `docs/prd-v3.md` §12.

---

## Prompt to paste

```
Read these first, write NO code yet:
- docs/prd-v3.md  (§2 implementation status, §7 X-Ray, §9 sequencing, §12 build steps)
- docs/feature-spec-xray.md  (§4 ValueNode model, §5 trust layer, §7 kernel refactor)
- CLAUDE.md  (the "X-Ray Vision" section — the 4 invariants + build order)
- lib/metrics.ts, lib/decisionBrief.ts, lib/planningV2.ts, lib/types.ts

Context: X-Ray Vision is the next milestone. Phase-0/1 foundations ALREADY EXIST
(metric registry, DecisionBrief + confidence, grounded annotator + replication,
censored-demand/data-quality flags). This task EXTENDS them — do not rebuild or
create parallel modules.

Scope for THIS session = docs/prd-v3.md §12 Step 0 (fix-first) + Steps 1–2 ONLY:

  (0) Fix-first (feature-spec §7.5 — required before the trust layer is honest):
      - Capture provenance at ingest: retain, per parsed input value,
        { source_file, row, uploaded_at, edited_by?, is_default }. Extend the
        planningV2 normalize path and the input manifest. No UI.
      - Bug: lib/decisionBrief.ts:94 hardcodes chosen_source_lead_time = undefined
        → populate it from the chosen source's lane (so the lead-time leaf isn't blank).
      - Bug: lib/rebalancer.ts:161 — when restrictToCluster is on, cross-cluster
        sources `return` before being pushed to rejected_sources, so the "why not
        transfer from X" is silently incomplete. Record them as rejected with
        reason `cluster_restricted` instead of dropping them.
  (1) ValueNode foundation — the ValueNode type (per feature-spec §4, incl.
      formula_ref + decision_path + thresholds) + a node() builder + trust
      evaluators: provenanceOf, anomalyScan (REUSE the existing data-quality flags
      in planningV2 / DataQualityFlagType — do not invent a second anomaly system),
      freshnessOf (returns "unknown" until run-over-run history exists — never
      fabricate freshness), completenessOf (real/derived/defaulted/unmapped).
      Seed a co-located Formula Registry (name · formula · philosophy · assumptions)
      for the PO metrics — single source of truth that metrics.ts imports from, NOT
      a parallel doc that can drift.
  (2) Wrap the raw leaves with provenance (no PO decision tree yet — that's step 3).
  Do NOT touch the UI, the rebalancer priority formula, or refactor all of
  metrics.ts. Do NOT build the PO ValueNode tree yet (that's the next session).

Hard invariants (from CLAUDE.md / prd-v3 §7.2 — non-negotiable):
  - Explanation is a byproduct of the SAME computation that makes the number.
    A node's `value` MUST equal the number the screen renders. Never a 2nd path.
  - Numbers come from deterministic tools; the LLM never computes a binding number.
  - Trust lives at the leaves: a leaf carries provenance + trust, not a formula.
  - Confidence is hard-capped by the worst input (reuse FLAGGED_CONFIDENCE_CAP
    in metrics.ts — do not duplicate that logic).
  - Do not change the rebalancer priority formula; instrument outputs only.

Deliver in this order, then STOP for my review:
  1. A short assessment: what in metrics.ts / decisionBrief.ts / planningV2.ts /
     types.ts the ValueNode + provenance layer should EXTEND, and exactly where
     ingest currently drops provenance (file + line refs).
  2. A plan: the ValueNode type, the node() builder signature, each trust
     evaluator, the provenance-capture change points, files touched, and the
     Jest tests you will add (incl. a guardrail test asserting
     node.value === the value the metric function returns today).
  3. STOP. Do not write code until I approve the plan.

After approval, implement with: diffs (not prose summaries) + a Jest test per
chunk (npm test, ts-jest, tests in lib/__tests__).
```

---

## Why this scoping
- **Plan-first** catches the one fatal invariant (explanation = byproduct of the single kernel) before any code is written.
- **Steps 1–2 only** keeps the first PR small and reviewable; it lays the foundation without touching the working engine or UI.
- **"Extend, don't rebuild"** is stated explicitly because `metrics.ts`, `decisionBrief.ts`, and the data-quality flags already exist — the common failure mode is a parallel structure.
- The **guardrail test** (`node.value === current return value`) is the contract that makes the whole feature trustworthy; it ships from the first chunk.

## Next sessions (do not start until step 1–2 land)
- **Step 3** — express the existing DecisionBrief as the PO ValueNode tree (value + binding_constraint + alternatives + counterfactual), guardrail test `node.value === rendered PO`.
- **Step 4** — override capture (PRD §7.7 half): structured reason codes + write-path.
- **Step 5** — X-Ray UI on the Action Center PO row (passive flags + toggle + hover peek + click panel + grounded chat reusing `app/api/agent/route.ts` + inline correct-and-rerun).
- **Step 6** — measure: does shadow-spreadsheet use drop for that number? Then generalize.
