# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Inventory Rebalancing Command Center** — a Next.js 14 (App Router) full-stack app that takes five supply-chain CSVs (cluster definition, inventory snapshot, holding norms, demand forecast, lead times), computes inter-warehouse transfer recommendations entirely **client-side**, persists them to MongoDB, and uses an LLM only to generate (a) per-recommendation business reasoning and (b) exception flags.

The app was originally scaffolded by Lyzr Architect and later migrated to a local stack (OpenRouter + plain Mongoose) using Kimi Code. Some Lyzr-era scaffolding still exists in the tree but is unused — see "Stale references" below.

## Commands

```bash
npm install
npm run dev        # Turbopack on port 3333 (not 3000)
npm run build
npm run start      # production server on port 3333
npm run lint       # next lint
```

No test framework is configured. There are no `*.test.*` / `*.spec.*` files.

## Required env vars

```
DATABASE_URL=mongodb://...      # required — Mongoose connects on first model use
MOONSHOT_API_KEY=sk-or-...      # required — used as the OpenRouter key in /api/agent
NEXT_PUBLIC_APP_URL=http://...  # optional — sent as HTTP-Referer to OpenRouter
IS_PAID_USER=true               # optional — hides the architect.new badge in layout.tsx
```

`MOONSHOT_API_KEY` is misnamed — it is the **OpenRouter** API key. See [app/api/agent/route.ts](app/api/agent/route.ts).

## Architecture — read this before changing agent or data flow

The rebalancing engine is a **client-side algorithm**, not an agent. The two "agents" are post-hoc LLM annotators.

1. **CSV upload + parse** — [app/sections/DashboardSection.tsx](app/sections/DashboardSection.tsx) parses CSVs in the browser and validates required columns per file.
2. **Shortfall + recommendation generation** — same file, [DashboardSection.tsx:120-293](app/sections/DashboardSection.tsx#L120-L293). For each `(node, sku)` it computes projected DOH (days-on-hand), finds shortfalls, picks the best source by lead time + surplus, computes a priority score `(shortfallSeverity*0.5 + demandVelocity*0.3 - ltPenalty*0.2)`, and keeps the top 50 ranked. It also flags `no_feasible_source`, `high_risk_sku` (projected DOH < 1.0), and `circular_risk` exceptions algorithmically.
3. **Persistence** — POSTs the run, recommendations, and exceptions through [app/api/runs/route.ts](app/api/runs/route.ts), [app/api/recommendations/route.ts](app/api/recommendations/route.ts), [app/api/exceptions/route.ts](app/api/exceptions/route.ts) before any LLM call. The UI navigates to the recommendations screen with reasoning still empty.
4. **LLM annotation (on-demand)** — [app/page.tsx](app/page.tsx) calls `callAIAgent(...)` from [lib/aiAgent.ts](lib/aiAgent.ts) per row to fill `reasoning`, and once per run to add LLM-derived exceptions on top of the algorithmic ones.

### How `/api/agent` actually works

[app/api/agent/route.ts](app/api/agent/route.ts) is **not** a Lyzr proxy. It is a thin OpenAI-SDK call to OpenRouter:

- `agent_id` is a string switch — `"recommendation-reasoning"` vs `"exception-analysis"` — that selects one of two **hardcoded system prompts** in this file (`REASONING_SYSTEM_PROMPT`, `EXCEPTION_SYSTEM_PROMPT`).
- `model` is forwarded to OpenRouter (UI offers `anthropic/claude-3.5-haiku`, `moonshotai/kimi-k2.6`, `openai/gpt-4o-mini`).
- The raw text is run through [lib/jsonParser.ts](lib/jsonParser.ts) (`parseLLMJson`), then `normalizeResponse()` shapes it into `{ status, result, message, metadata }` so callers see the same envelope regardless of which model they used.
- **To change agent behavior, edit the system prompts in this route, not the response schemas.** The `response_schemas/*.json` files are documentation only — they are not loaded at runtime.

The client always reads `result?.response?.result?.recommendations` or `result?.response?.result?.exceptions`. Preserve those keys if you change a prompt.

### Database

Plain Mongoose (no `lyzr-architect`, no RLS, no auth). Connection is cached on `globalThis.mongoose` per [lib/db.ts](lib/db.ts).

**Model lazy-getter pattern** ([models/Run.ts](models/Run.ts), [models/Recommendation.ts](models/Recommendation.ts), [models/Exception.ts](models/Exception.ts), [models/Schedule.ts](models/Schedule.ts)) — never call `mongoose.model()` at module top-level; always go through the cached `getXModel()` so the connection is established first:

```ts
let _model: any = null
export default async function getRunModel() {
  if (!_model) {
    await connectDB()
    _model = mongoose.models.Run || mongoose.model('Run', RunSchema)
  }
  return _model
}
```

**API route convention.** All data routes are a single `handler(req)` exported as `GET = POST = PUT = DELETE = handler`, switching on `req.method`. Responses are always `{ success: true, data }` or `{ success: false, error }`. There is no auth middleware — `page.tsx` notes "Auth removed for v1 - app is open access". Do not reintroduce auth checks unless asked.

### Iframe constraints

The app is designed to run inside `architect.new`. Several browser APIs are blocked:

- `navigator.clipboard.writeText` → use `copyToClipboard` from [lib/clipboard.ts](lib/clipboard.ts).
- `navigator.geolocation`, `navigator.share()`, `window.open()` are unreliable.
- [lib/fetchWrapper.ts](lib/fetchWrapper.ts) wraps `fetch` to forward errors to the parent window via `postMessage`. Use it for any new client-side fetch (it is what `lib/aiAgent.ts` uses).

## UI conventions

- All UI lives in [app/page.tsx](app/page.tsx) and [app/sections/](app/sections/) (`DashboardSection`, `RecommendationsSection`, `VisualizationsSection`, `PivotBuilderSection`, `HistorySection`). Define new small components inline in the file that uses them.
- `components/ui/` is shadcn/ui only. Do not add custom files there.
- Icons: `lucide-react` only.
- Theme variables are inlined as `THEME_VARS` on the root `<div>` in [app/page.tsx:24-41](app/page.tsx#L24-L41) — the app overrides shadcn defaults locally rather than editing `globals.css` per-screen.
- Cards in this codebase use `border shadow-none rounded-sm` styling (small radius, flat) — match that when adding new cards.

## Stale references — ignore these

The repo has scaffolding from the original Lyzr template that is **not used** by the running app. Do not extend it without asking:

- [app/api/rag/](app/api/rag/), [app/api/scheduler/](app/api/scheduler/), [app/api/upload/](app/api/upload/), [app/api/uploads/](app/api/uploads/), [lib/scheduler.ts](lib/scheduler.ts), [lib/cronRegistry.ts](lib/cronRegistry.ts), [lib/agent-fetch-interceptor.ts](lib/agent-fetch-interceptor.ts) — none are referenced from `page.tsx` or its sections.
- The `lyzr-architect` package referenced in some scaffolding is not installed (check `package.json`).
- The architect.new badge script in [app/layout.tsx](app/layout.tsx) is intentional and gated by `IS_PAID_USER`.

## Deployment

- **Netlify**: `@netlify/plugin-nextjs`, build `npm run build`, publish `.next` (see [netlify.toml](netlify.toml)).
- **Docker**: multi-stage `node:20-alpine`, runs as non-root `nextjs` user on port 3333 with `HOSTNAME=0.0.0.0` (see [Dockerfile](Dockerfile)). Requires Next.js standalone output.
