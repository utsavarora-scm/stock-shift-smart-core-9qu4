# AGENTS.md — Inventory Planning Command Center

Agent-focused field guide for the **Inventory Planning Command Center** repository.

This file is written for AI coding agents that need to understand the project quickly. For day-to-day coding conventions, environment variables, and architecture notes, also read [CLAUDE.md](CLAUDE.md). For product intent and deferred features, read [PRD.md](PRD.md) and [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md). For end-user usage, read [INVENTORY_PLANNING_USER_GUIDE.md](INVENTORY_PLANNING_USER_GUIDE.md).

---

## Project overview

**Inventory Planning Command Center** is a Next.js 14 full-stack single-page application that helps inventory planning teams answer:

1. Where are we understocked, overstocked, or healthy?
2. Which SKU-node positions need action today?
3. Should we transfer, raise a PO, schedule an existing PO, bridge with transfer plus PO, redeploy excess, liquidate, or do nothing?
4. What is the projected service impact in cluster and zone terms?
5. What happened after execution, and where did plans fail?

The app was originally scaffolded by Lyzr Architect and later migrated to a local stack (OpenRouter + plain Mongoose) using Kimi Code. Some Lyzr-era scaffolding still exists in the tree but is unused — see [Stale references — ignore these](#stale-references--ignore-these).

### Key facts

- **Framework:** Next.js 14 (App Router), React 18, TypeScript.
- **Styling:** Tailwind CSS 3 + shadcn/ui.
- **Database:** MongoDB via Mongoose.
- **LLM provider:** OpenRouter (accessed through the OpenAI SDK).
- **Compute model:** The rebalancing engine runs **client-side** in the browser. The LLM is only a post-hoc annotator for reasoning and exception insights.
- **Port:** 3333 for both dev and production.
- **Deployment targets:** Netlify and Docker.
- **Iframe context:** The app is designed to run inside `architect.new`. Several browser APIs are blocked, so clipboard, fetch, and logging are iframe-aware.
- **No test framework is configured.** There are no `*.test.*` / `*.spec.*` files.
- **Agentic workflows:** See [AGENTIC_WORKFLOW_OPPORTUNITIES.md](AGENTIC_WORKFLOW_OPPORTUNITIES.md) for the inventory of heuristic-driven workflows and the quick-win implementation plan. Shared client-side helpers live in `lib/agenticHelpers.ts` and new `agent_id` cases are added to `app/api/agent/route.ts`.

---

## Build and test commands

All commands are managed through `package.json`.

```bash
# Install dependencies
npm install

# Start the development server (Turbopack, port 3333)
npm run dev

# Build for production
npm run build

# Start the production server (port 3333)
npm run start

# Run ESLint
npm run lint
```

### Build configuration notes

- `next.config.js` uses `output: 'standalone'` for Docker deployments.
- Type checking is skipped during builds (`typescript.ignoreBuildErrors: true`). Run type checks separately if needed.
- ESLint is skipped during builds (`eslint.ignoreDuringBuilds: true`).
- Images are served unoptimized (`images.unoptimized: true`).
- A rewrite maps `/uploads/:path*` to `/api/uploads/:path*`.

### Testing

There is **no test framework** in this project. There are no `*.test.*` or `*.spec.*` files. Validation is manual through the UI and sample data in `public/samples/`.

---

## Environment variables

Copy `.env.example` to `.env.local` and fill in the required values.

| Variable | Required? | Purpose |
|---|---|---|
| `DATABASE_URL` | **Yes** | MongoDB connection string. Mongoose connects on first model use. Example: `mongodb://localhost:27017/inventory_rebalancer`. |
| `MOONSHOT_API_KEY` | **Yes** | OpenRouter API key. The name is historical/misnamed — this is **not** a Moonshot key. See `app/api/agent/route.ts`. |
| `NEXT_PUBLIC_APP_URL` | No | Used as `HTTP-Referer` for OpenRouter and as the public app URL. Example: `http://localhost:3333`. |
| `IS_PAID_USER` | No | Set to `true` to hide the `architect.new` badge injected in `app/layout.tsx`. |
| `UPLOAD_DIR` | No | Directory for file uploads. Defaults to `./uploads`. |
| `OPTIMIZER_WORKER_URL` | No | Optional external MIP/optimizer worker URL. If absent, optimizer routes fall back to a local fallback. |
| `ANTHROPIC_API_KEY` | No | Optional fallback Anthropic key (not currently used by the running app). |
| `MOONSHOT_BASE_URL` | No | Optional override base URL (not currently used). |

---

## Directory structure and module divisions

### `app/` — App Router

- `layout.tsx` — Root layout with Inter font, iframe logger, client providers, and optional `architect.new` badge.
- `page.tsx` — Single-page shell that renders all screens based on a `screen` state variable. This is the main client entry point.
- `globals.css` — Tailwind directives and default CSS variables.
- `error.tsx`, `loading.tsx`, `not-found.tsx` — Next.js error and loading boundaries.
- `sections/` — UI screens rendered by `page.tsx`. See [UI screens](#ui-screens) below.
- `api/` — API routes. See [API routes](#api-routes) below.

### `app/sections/` — UI screens

The shell `app/page.tsx` renders these based on a `screen` state. There are 14 screens plus one shared primitives file.

| File | Screen / purpose |
|---|---|
| `BriefingSection.tsx` | Morning Briefing — situation-awareness landing with health tiles and action queue. |
| `ActionCenterSection.tsx` | Band-driven action worklist with workflow popups (escalate, transfer, bridge+PO, purchase, schedule, PO-review). |
| `ExcessRadarSection.tsx` | Overstock mirror of Stockout Watch; redeploy/liquidate disposition. |
| `NetworkMapSection.tsx` | 2-tier topology visual (deep reserves + forward reserves). |
| `ForecastAccuracySection.tsx` | Post-hoc WMAPE/bias and projected-vs-realized fulfillment. |
| `ControlTowerSection.tsx` | Post-decision GMV, net-benefit, execution-outcome view. |
| `DashboardSection.tsx` | Data & Run — CSV upload, validation, and generation pipeline. |
| `RecommendationsSection.tsx` | Transfer recommendation list with reasoning and approval controls. |
| `ScenariosSection.tsx` | What-if scenario builder and comparison. |
| `OptimizedPlanSection.tsx` | Approved / selected plan lines. |
| `VisualizationsSection.tsx` | Charts and exploratory analytics. |
| `PivotBuilderSection.tsx` | Drag-and-drop pivot over NodeState / recommendations. |
| `HistorySection.tsx` | Past runs browser. |
| `CompareSection.tsx` | Side-by-side run comparison. |
| `commandCenter.tsx` | Shared primitives: global filters, formatters, sparklines, `BriefView`. |

### `app/api/` — API routes

All data routes follow the same convention: a single `handler(req)` exported as `GET = POST = PUT = DELETE = handler`, switching on `req.method`. Responses are always `{ success: true, data }` or `{ success: false, error }`. There is no auth middleware.

| Route | Methods | Purpose |
|---|---|---|
| `agent/route.ts` | `POST` | OpenRouter proxy for all LLM agents. Switches on `agent_id`. |
| `exceptions/route.ts` | `GET, POST, DELETE` | CRD for `Exception` documents by `run_id`. |
| `execution-outcomes/route.ts` | `GET, POST` | Stores post-execution outcome rows; enriches with matched `OptimizedPlanLine`. |
| `health/route.ts` | `GET` | Liveness check `{ status: 'ok' }`. |
| `insights/route.ts` | `GET, POST, DELETE` | CRD for `Insight` documents by `run_id`. |
| `node-states/route.ts` | `GET, POST, DELETE` | CRD for `NodeState` snapshots by `run_id` / `position`. |
| `optimized-plan-lines/route.ts` | `GET, POST, PUT` | Paginated CRU for `OptimizedPlanLine`. |
| `optimized-plans/route.ts` | `GET, POST, PUT` | CRU for `OptimizedPlan`; exposes `optimizer_configured` flag. |
| `planning-jobs/route.ts` | `GET, POST, PUT` | Creates optimizer jobs; status depends on `OPTIMIZER_WORKER_URL`. |
| `recommendation-candidates/route.ts` | `GET, POST, DELETE` | CRD for `RecommendationCandidate` alternatives. |
| `recommendations/route.ts` | `GET, POST, PUT, DELETE` | Full CRUD for `Recommendation` by `run_id` or `id`. |
| `runs/route.ts` | `GET, POST, PUT, DELETE` | Full CRUD for `Run` summaries. |
| `scenarios/route.ts` | `GET, POST, PUT` | CRU for what-if `Scenario` configs. |
| `scheduler/route.ts` | `GET, POST, DELETE` | REST/cron scheduler around the `Schedule` model and `cronRegistry`. |
| `upload/route.ts` | `POST` | Multipart file upload to `./uploads` (or `UPLOAD_DIR`). |
| `uploads/[...path]/route.ts` | `GET` | Serves uploaded files with traversal guard. |

### `models/` — Mongoose models

All models use a **lazy-getter singleton pattern**. Never call `mongoose.model()` at module top-level; always import and `await` the default getter so `connectDB()` runs first.

```ts
let _model: any = null
export default async function getXxxModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Xxx || mongoose.model('Xxx', XxxSchema)
  }
  return _model
}
```

| Model | Purpose |
|---|---|
| `Run.ts` | Run summary + projected fulfillment metrics + post-hoc sales fulfillment / WMAPE / bias. |
| `Recommendation.ts` | Full transfer recommendation: qty, dates, priority, rejected sources, reasoning, geo coords, dimensions, `decision_brief`, `confidence`. |
| `RecommendationCandidate.ts` | Alternative actions (`transfer`, `expedite_po`, `vendor_replenishment`, `do_nothing`) with qty, cost, benefit. |
| `Exception.ts` / `Insight.ts` | Algorithmic or LLM-derived planning insights/exceptions. |
| `NodeState.ts` | Per-`(run_id, node_id, sku)` snapshot: effective stock, projected DOH, position band, dimensions, action/rationale, economics, fulfillment signals. |
| `OptimizedPlan.ts` / `OptimizedPlanLine.ts` | Optimizer output and selected plan lines. |
| `PlanningJob.ts` | Async optimizer job tracking. |
| `ExecutionOutcome.ts` | Post-execution outcome tracking. |
| `Scenario.ts` | What-if scenario configuration. |
| `Schedule.ts` | Cron schedule for agent-triggered runs. |

### `lib/` — Core business logic

| File | Responsibility |
|---|---|
| `rebalancer.ts` | Deterministic core rebalancer: parse CSV, project DOH shortfalls, rank transfers, flag exceptions. |
| `planningV2.ts` | V2 input normalization, effective-stock pipeline, candidate alternatives, enrichment, reconciliation. |
| `actionPlanner.ts` | Deterministic action agent: assigns one remediation action per `(node, sku)` band. |
| `decisionBrief.ts` | Builds deterministic `DecisionBrief` and confidence per recommendation. |
| `fulfillment.ts` | Projected and post-hoc (sales) fulfillment waterfall; NodeState availability. |
| `metrics.ts` | Single governed metric registry: DOH, coverage, surplus, shortfall, confidence, band classification. |
| `forecastAccuracy.ts` | WMAPE, bias, and worst-offender breakdowns from `actuals.csv`. |
| `lossAttribution.ts` | Waterfall decomposition of shortfall into drivers. |
| `runDiff.ts` | Diffs two recommendation arrays by SKU + source + dest. |
| `aiAgent.ts` | Client-side wrapper for `/api/agent` and `/api/upload`. |
| `fetchWrapper.ts` | Iframe-aware fetch wrapper; forwards errors to parent window. |
| `clipboard.ts` | Iframe-safe `copyToClipboard` with `execCommand` fallback. |
| `jsonParser.ts` | Bulletproof LLM JSON parser with code-block extraction and fix heuristics. |
| `db.ts` | Mongoose connection cache on `globalThis.mongoose`. |
| `types.ts` | Central TypeScript domain types. |
| `utils.ts` | shadcn `cn()` helper + `generateUUID()`. |
| `cityCoords.ts` / `indiaOutline.ts` | Map data for the network visual. |
| `v2InputGuide.ts` | CSV templates and guide for all V2 advanced inputs. |
| `scheduler.ts` / `cronRegistry.ts` | Client-side scheduler helpers and in-memory cron registry. |
| `agent-fetch-interceptor.ts` | Global fetch interceptor for `/api/agent` calls. |
| `iframeLogger.ts` | Forwards console/network events to parent window. |

### `components/` — React components

- `ui/*` — shadcn/ui components only. Do not add custom files here.
- `ClientProviders.tsx` — Mounts `ErrorBoundary → AgentInterceptorProvider → HydrationGuard`.
- `ErrorBoundary.tsx` — Global error boundary; sends errors to parent iframe.
- `AgentInterceptorProvider.tsx` — Installs the agent fetch interceptor and renders the “Fix with AI” modal.
- `HydrationGuard.tsx` — Shows a spinner until client hydration completes.
- `IframeLoggerInit.tsx` — Initializes `lib/iframeLogger` on mount.

### `hooks/` — React hooks

- `use-mobile.tsx` — `useIsMobile()` media-query hook.
- `useAgent.ts` — React wrapper around `lib/aiAgent` with error-state management.

### `public/samples/`

Sample CSV files generated by `scripts/gen_enriched_samples.mjs`:

- `cluster_definition.csv`
- `inventory_snapshot.csv`
- `holding_norms.csv`
- `demand_forecast.csv`
- `lead_times.csv`
- `safety_stock.csv`
- `sku_master.csv`
- `sku_economics.csv`
- `scheduled_pos.csv`
- `in_transit_transfers.csv`
- `open_pos.csv`
- `actuals.csv`

### `response_schemas/`

- `exception_analysis_agent_response.json`
- `recommendation_reasoning_agent_response.json`

These are **documentation-only**. They are not loaded at runtime. To change agent behavior, edit the hardcoded system prompts in `app/api/agent/route.ts`.

### `pages/`

Kept from the original Pages Router scaffold:

- `_document.tsx`
- `_error.tsx`

The running app uses the App Router.

---

## Architecture and data flow

1. **CSV upload + parse** — `DashboardSection.tsx` parses CSVs in the browser and validates required columns per file.
2. **Normalize** — `lib/planningV2.ts` normalizes advanced inputs (scheduled POs, in-transit transfers, adjustments, economics, lane overrides, safety stock, open POs, SKU master) and builds effective stock.
3. **Rebalance** — `lib/rebalancer.ts` computes projected DOH per `(node, sku)`, finds shortfalls, picks the best source by lead time + surplus, computes a priority score `(shortfallSeverity*0.5 + demandVelocity*0.3 - ltPenalty*0.2)`, keeps the top 50 ranked, and flags algorithmic exceptions (`no_feasible_source`, `high_risk_sku`, `circular_risk`).
4. **Enrich** — `lib/planningV2.ts` creates alternative candidates, attaches economics, builds `DecisionBrief` and confidence, denormalizes SKU/network dimensions, and reconciles.
5. **Action planning** — `lib/actionPlanner.ts` assigns one recommended action per at-risk `(node, sku)` based on safety-stock / norm / excess bands and national cover.
6. **Fulfill** — `lib/fulfillment.ts` runs the zone/cluster demand-allocation waterfall to compute Cluster Fulfillment % and Zonal Fulfillment %.
7. **Persist** — POSTs the run, recommendations, exceptions, insights, node-states, and candidates through the API routes before any LLM call.
8. **LLM annotation (on-demand)** — `page.tsx` calls `callAIAgent(...)` from `lib/aiAgent.ts` per row to fill `reasoning`, and once per run to add LLM-derived exceptions on top of the algorithmic ones.

### How `/api/agent` works

`app/api/agent/route.ts` is a thin OpenAI-SDK call to OpenRouter:

- `agent_id` is a string switch — `"recommendation-reasoning"`, `"exception-analysis"`, `"why-not-source"`, `"recs-chat"` — that selects one of four hardcoded system prompts in this file.
- `model` is forwarded to OpenRouter. The UI offers `openai/gpt-4o-mini`, `anthropic/claude-haiku-4.5`, and `moonshotai/kimi-k2.7-code`. Legacy `anthropic/claude-3.5-haiku` requests are aliased server-side to `anthropic/claude-haiku-4.5`.
- The raw text is run through `lib/jsonParser.ts` (`parseLLMJson`), then `normalizeResponse()` shapes it into `{ status, result, message, metadata }`.
- The client always reads `result?.response?.result?.recommendations` or `result?.response?.result?.exceptions`. Preserve those keys if you change a prompt.
- Optional `replicate: true` body flag runs a second LLM call and checks numeric stability of the reasoning (PRD §7.6).

---

## Code style guidelines

### TypeScript

- TypeScript strict mode is **off** (`"strict": false` in `tsconfig.json`), but `strictNullChecks` is enabled.
- Path alias `@/*` maps to the project root.
- `any` is used pragmatically throughout the codebase; follow existing patterns rather than introducing heavy typing unless asked.

### Imports

- Use the `@/*` path alias for project imports.
- Icons: `lucide-react` only. `react-icons` is banned by ESLint.
- shadcn components: import from `@/components/ui/*`.

### React / UI

- All UI lives in `app/page.tsx` and `app/sections/`. Define new small components inline in the file that uses them.
- `components/ui/` is shadcn/ui only. Do not add custom files there.
- Cards in this codebase use `border shadow-none rounded-sm` styling — match that when adding new cards.
- Theme variables are inlined as `THEME_VARS` on the root `<div>` in `app/page.tsx`. The app overrides shadcn defaults locally rather than editing `globals.css` per-screen.

### API routes

- Use the single `handler(req)` pattern and export `GET = POST = PUT = DELETE = handler`.
- Always return `{ success: true, data }` or `{ success: false, error }` envelopes.
- Always import models through their lazy getter (`getRunModel()`, etc.) and `await` it inside the request handler.
- Do not introduce auth checks unless explicitly asked; the app is open access in v1.

### Client-side fetch

- Use `fetchWrapper` from `lib/fetchWrapper.ts` for any new client-side fetch. It forwards 404/5xx/network errors and tool-auth messages to the parent iframe.

### Clipboard

- Use `copyToClipboard` from `lib/clipboard.ts` instead of `navigator.clipboard.writeText` because the app runs inside an iframe where clipboard access may be blocked.

### Models

- Follow the lazy-getter pattern. Never call `mongoose.model()` at module top-level.
- Keep schema definitions co-located with their getter in `models/`.

---

## Testing instructions

There is no automated test suite. Validate changes using:

1. The sample dataset in `public/samples/`.
2. `npm run lint` to catch lint errors.
3. `npm run build` to catch build errors.
4. Manual UI flows in `npm run dev`.

If you add significant business logic, consider adding a small Node script under `scripts/` to exercise it against the sample data, but there is no formal test harness.

---

## Security considerations

- **No authentication or authorization** is implemented. `app/page.tsx` explicitly notes "Auth removed for v1 - app is open access". Do not reintroduce auth checks unless asked.
- **API keys are server-side only.** The OpenRouter key lives in `MOONSHOT_API_KEY` and is used only in `app/api/agent/route.ts`. It is never sent to the client.
- **No input sanitization framework** is in place. API routes trust the MongoDB driver and Mongoose. If you add user-facing query parameters used in raw queries, sanitize them.
- **File uploads** are written to `./uploads` (or `UPLOAD_DIR`). The `uploads/[...path]/route.ts` route has a traversal guard, but uploads are otherwise served openly.
- **Iframe execution:** The app runs inside `architect.new` and uses `postMessage` with `*` target origin in several places (`fetchWrapper.ts`, `ErrorBoundary.tsx`, `iframeLogger.ts`). This is intentional for the iframe integration but be cautious about what data is forwarded to the parent window.
- **CORS / Referer:** `NEXT_PUBLIC_APP_URL` is sent as `HTTP-Referer` to OpenRouter. Keep it accurate for your deployment.

---

## Deployment

### Netlify

Configured in `netlify.toml`:

```toml
[build]
  command = "npm run build"
  publish = ".next"

[[plugins]]
  package = "@netlify/plugin-nextjs"
```

### Docker

Multi-stage `node:20-alpine` build in `Dockerfile`:

- Builder stage runs `npm ci` and `npm run build`.
- Runner stage copies the standalone output, runs as non-root `nextjs` user.
- Exposes port `3333` and sets `HOSTNAME=0.0.0.0`.

### Docker Compose

`docker-compose.yml` spins up:

- `mongodb` — MongoDB 7 on port `27017`.
- `app` — the Next.js app on port `3333`, depending on MongoDB health.

Environment variables are read from `.env.local`. `DATABASE_URL` is overridden to `mongodb://mongodb:27017/inventory_rebalancer`.

---

## Stale references — ignore these

The repo has scaffolding from the original Lyzr template that is **not used** by the running app. Do not extend it without asking:

- `app/api/rag/` — exists as an empty directory; no runtime references.
- `app/api/scheduler/route.ts`, `lib/cronRegistry.ts`, `lib/scheduler.ts` — implemented but not wired into the main `page.tsx` navigation flow.
- `app/api/upload/route.ts` and `app/api/uploads/[...path]/route.ts` — used by `lib/aiAgent.ts` (`uploadFiles` / `useFileUpload`), not by the core planning flow.
- `lib/agent-fetch-interceptor.ts` — installed defensively; mostly a safety net.
- `OptimizedPlan`, `OptimizedPlanLine`, `PlanningJob` — placeholders for an external optimizer worker gated by `OPTIMIZER_WORKER_URL`.
- `Recommendation.auto_execute_eligible`, `reversibility`, `value` — populated but not acted on; auto-execution is deferred.
- The `lyzr-architect` package referenced in some scaffolding is not installed (verify in `package.json`).
- The `architect.new` badge script in `app/layout.tsx` is intentional and gated by `IS_PAID_USER`.

---

## When in doubt

1. Read [CLAUDE.md](CLAUDE.md) for coding conventions and agent behavior.
2. Read [PRD.md](PRD.md) for product intent and deferred features.
3. Read [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md) for action-intelligence and band logic details.
4. Read [INVENTORY_PLANNING_USER_GUIDE.md](INVENTORY_PLANNING_USER_GUIDE.md) for end-user workflows and formula definitions.
