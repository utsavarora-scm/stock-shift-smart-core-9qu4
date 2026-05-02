# AGENTS.md — Inventory Rebalancing Command Center

> This file is intended for AI coding agents. It describes the project's architecture, conventions, and critical rules based on the actual codebase.

---

## Project Overview

This is a **Next.js 14** full-stack web application called **Inventory Rebalancing Command Center**. It is built on the **Lyzr Architect** platform and runs inside an iframe (architect.new).

**Core Purpose:**
- Users upload five CSV files (cluster definition, inventory snapshot, holding norms, demand forecast, lead times).
- The client computes inventory shortfalls and generates transfer recommendations (source → destination, quantities, priority scores, dates).
- Recommendations are saved to MongoDB.
- Two Lyzr AI agents are called asynchronously:
  1. **Recommendation Reasoning Agent** (`69ec68b90e3264a9041bab11`) — generates business reasoning text for each transfer.
  2. **Exception Analysis Agent** (`69ec68b90e3264a9041bab13`) — classifies edge cases and exceptions.
- Users can approve/reject recommendations, view exception tables, browse run history, and visualize data via charts and network flow maps.

**Key File:** `workflow_state.json` defines the agents, database collections, and workflow graph.

---

## Technology Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js 14.2.23 (App Router) |
| Language | TypeScript 5.6 (strict mode OFF, `strictNullChecks: true`) |
| UI | React 18.3, Tailwind CSS 3.4, shadcn/ui |
| Styling | CSS variables (HSL), `tailwindcss-animate`, `class-variance-authority` |
| State | React `useState`/`useCallback` (no external state library) |
| Database | MongoDB via `lyzr-architect` (Mongoose wrapper with RLS) |
| Auth | `lyzr-architect` pre-built JWT handlers |
| AI Platform | Lyzr Agent API v3 (`agent-prod.studio.lyzr.ai`) |
| Scheduler | Lyzr Scheduler API (`scheduler.studio.lyzr.ai`) |
| RAG | Lyzr RAG API v3 (`rag-prod.studio.lyzr.ai`) |
| Icons | `lucide-react` ONLY |
| Charts | `recharts` |
| Forms | `react-hook-form` + `zod` |
| Tables | `@tanstack/react-table` |
| Dev Server | Turbopack (`next dev --turbo -p 3333`) |

---

## Build, Dev, and Test Commands

```bash
# Install dependencies
npm install

# Start development server (Turbopack, port 3333)
npm run dev

# Production build (standalone output)
npm run build

# Start production server (port 3333)
npm run start

# Lint (Next.js ESLint)
npm run lint
```

**No test framework is currently configured.** There are no `*.test.*` or `*.spec.*` files. If adding tests, follow the existing TypeScript setup.

---

## Project Structure

```
app/
  api/              # API routes (pre-built — NEVER create new route.ts files)
    agent/route.ts
    auth/{login,logout,me,register}/route.ts
    exceptions/route.ts
    health/route.ts
    rag/route.ts
    recommendations/route.ts
    runs/route.ts
    scheduler/route.ts
    upload/route.ts
  sections/         # Page-level section components (max 4 files)
    DashboardSection.tsx
    RecommendationsSection.tsx
    HistorySection.tsx
    VisualizationsSection.tsx
  page.tsx          # Main page component — ALL UI code goes here or in sections/
  layout.tsx        # Root layout with providers
  globals.css       # Tailwind directives + CSS variables
  error.tsx, loading.tsx, not-found.tsx

components/
  ui/               # shadcn/ui components ONLY — do NOT create custom files here
  ClientProviders.tsx
  ErrorBoundary.tsx
  AgentInterceptorProvider.tsx
  HydrationGuard.tsx
  IframeLoggerInit.tsx
  KnowledgeBaseUpload.tsx

hooks/
  useAgent.ts       # Alternative hook for AI agent calls with error modals
  use-mobile.tsx

lib/
  aiAgent.ts        # callAIAgent, uploadFiles, hooks (ONLY way to call agents)
  fetchWrapper.ts   # iframe-safe fetch wrapper with error reporting
  scheduler.ts      # Client scheduler API wrapper
  ragKnowledgeBase.ts
  clipboard.ts      # iframe-safe clipboard (navigator.clipboard is blocked)
  jsonParser.ts     # Bulletproof LLM JSON parser
  utils.ts          # cn(), generateUUID()

models/             # Lazy-getter database models
  Run.ts
  Recommendation.ts
  Exception.ts

response_schemas/   # Agent response JSON schemas
  recommendation_reasoning_agent_response.json
  exception_analysis_agent_response.json

public/samples/     # Sample CSV files for download
  cluster_definition.csv
  demand_forecast.csv
  holding_norms.csv
  inventory_snapshot.csv
  lead_times.csv
```

---

## Critical Code Conventions

### 1. UI Code Location
- **ALL UI code** goes in `app/page.tsx` or `app/sections/*.tsx`.
- Define custom components **inline** as functions in `page.tsx` — do NOT create new files in `components/`.
- `components/` is reserved for shadcn/ui components only.
- Sections: max 4 files. Each must be `'use client'`, one `export default function`, typed props.

### 2. Imports

**Icons:** `lucide-react` ONLY. `react-icons` is banned (ESLint rule).
```tsx
import { Loader2, Send, X } from 'lucide-react'
```

**Components:** shadcn/ui from `@/components/ui/<name>`.
```tsx
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardContent } from '@/components/ui/card'
```

**Agent Calls:** `@/lib/aiAgent` ONLY. Never write custom `fetch()` to agent endpoints.
```tsx
import { callAIAgent } from '@/lib/aiAgent'
```

### 3. Agent Response Access Pattern

The response shape is guaranteed:
```
result.success          // boolean
result.response.status  // "success" | "error"
result.response.result  // { ...agent data }
result.response.message // string | undefined
result.module_outputs   // { artifact_files?: [...] }
```

Access agent-specific fields from `response_schemas/*.json`:
```tsx
const parsed = result?.response?.result ?? result?.response ?? null
const text = parsed.summary ?? parsed.message ?? parsed.response
  ?? parsed.text ?? parsed.content ?? JSON.stringify(parsed, null, 2)
```

**Never use static fallback strings** like `'Analysis complete.'` — show an error state if empty.

### 4. Database & Auth (`lyzr-architect`)

- **NEVER** use `localStorage`/`sessionStorage` for application data. Only for UI preferences (theme, sidebar).
- **NEVER** write custom JWT, bcrypt, session, or cookie auth code.
- **NEVER** manually filter queries by user ID — RLS plugin does it automatically.
- **NEVER** access `_users` collection directly.
- **NEVER** use raw `mongodb` driver or `mongoose` directly.

**Model Pattern (Lazy Getter — CRITICAL):**
```ts
import { initDB, createModel } from 'lyzr-architect'

let _model: any = null
export default async function getTaskModel() {
  if (!_model) {
    await initDB()
    _model = createModel('Task', {
      title: { type: String, required: true },
    })
  }
  return _model
}
```

**Protected API Route Pattern:**
```ts
import { authMiddleware } from 'lyzr-architect'
import getTaskModel from '@/models/task'

export const GET = authMiddleware(async (req) => {
  try {
    const Task = await getTaskModel()
    const tasks = await Task.find({}).sort({ created_at: -1 })
    return NextResponse.json({ success: true, data: tasks })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 400 })
  }
})
```

**Auth Routes (pre-built, never modify):**
```ts
import { handleRegister } from 'lyzr-architect'
export const POST = handleRegister
```

**Client Auth UI:**
```tsx
import { AuthProvider, LoginForm, RegisterForm, UserMenu, ProtectedRoute } from 'lyzr-architect/client'
```

### 5. API Route Conventions

All API routes must:
- Be wrapped in `try/catch`
- Return `{ success: true, data }` or `{ success: false, error }`
- Use `authMiddleware` for data routes (runs, recommendations, exceptions)
- NOT create new `route.ts` files except for database-backed data routes

Existing routes (do NOT recreate):
| Route | Method | Purpose |
|-------|--------|---------|
| `/api/agent` | POST | Submit/poll AI agent tasks |
| `/api/upload` | POST | Upload files to Lyzr |
| `/api/rag` | POST/PATCH/DELETE | RAG knowledge base ops |
| `/api/scheduler` | GET/POST/DELETE | Schedule management |
| `/api/runs` | GET/POST/PUT/DELETE | Run records |
| `/api/recommendations` | GET/POST/PUT/DELETE | Recommendations |
| `/api/exceptions` | GET/POST/DELETE | Exceptions |
| `/api/auth/*` | POST/GET | Login, register, logout, me |
| `/api/health` | GET | Health check |

### 6. Iframe-Specific Constraints

This app runs in an iframe. These APIs are blocked:
- `navigator.clipboard.writeText()` — **USE** `@/lib/clipboard` (`copyToClipboard()`)
- `navigator.geolocation`
- `navigator.share()`
- `window.open()`

Error reporting uses `postMessage` to the parent window via `ErrorBoundary` and `fetchWrapper`.

### 7. Styling

- Use Tailwind utility classes.
- Theme is customized via inline CSS variables in `page.tsx` (`THEME_VARS`).
- Cards use `border shadow-none rounded-sm` pattern.
- shadcn/ui components are configured in `components.json` with `"style": "default"`, `"baseColor": "slate"`.

---

## Environment Variables

Create `.env.local` from `.env.example`:

```bash
# Required
LYZR_API_KEY=your-lyzr-api-key-here

# Optional
AGENT_ID=your-agent-id-here
DATABASE_URL=mongodb://...        # Set by platform for DB apps
APP_JWT_SECRET=...                # Set by platform for auth
```

Client-side env vars must use `NEXT_PUBLIC_` prefix.

---

## Deployment

**Netlify:**
- Build command: `npm run build`
- Publish directory: `.next`
- Plugin: `@netlify/plugin-nextjs`

**Docker:**
- Multi-stage build using `node:20-alpine`
- Standalone output copied to runner stage
- Runs as non-root user (`nextjs`) on port `3333`
- `HOSTNAME=0.0.0.0`

---

## Security Considerations

1. **API keys never reach the client.** All Lyzr API calls go through server-side API routes.
2. **Auth is JWT-based** via `lyzr-architect`. RLS auto-scopes queries to the logged-in user.
3. **No localStorage for app data.** All persistent data must go through API routes backed by MongoDB.
4. **ESLint bans `react-icons`** to enforce `lucide-react` and prevent bundle bloat.
5. **Error boundaries** catch React errors and report them to the parent iframe (no sensitive data leakage).
6. **fetchWrapper** handles 404/500 errors and iframe `postMessage` error reporting.

---

## When Modifying This Project

1. Read `workflow_state.json` to understand agent IDs and DB schema.
2. Read `response_schemas/*.json` to understand agent response shapes.
3. Read `app/page.tsx` first to understand current UI state.
4. Use ONLY shadcn/ui components and lucide-react icons.
5. Use ONLY `@/lib/aiAgent` for agent calls.
6. Use lazy getter pattern for any new models.
7. Wrap new API routes with `authMiddleware` and `try/catch`.
8. Do NOT create files in `components/`.
9. Do NOT create new API routes unless they are database-backed data routes.
