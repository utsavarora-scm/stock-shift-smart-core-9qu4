import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import parseLLMJson from '@/lib/jsonParser'
import { resolveAgentModel } from '@/lib/agentModels'

const openai = new OpenAI({
  apiKey: process.env.MOONSHOT_API_KEY || '',
  baseURL: 'https://openrouter.ai/api/v1',
  timeout: 60 * 1000,
  defaultHeaders: {
    'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3333',
    'X-Title': 'Inventory Rebalancer',
  },
})

const REASONING_SCHEMA = '{"recommendations":[{"rank":1,"sku":"SKU-A1001","reasoning":"4-paragraph data-backed explanation."}]}'

const REASONING_SYSTEM_PROMPT =
  'You are a senior supply chain analyst writing data-backed business reasoning for inventory transfer recommendations.\n' +
  '\n' +
  'Your task: Analyze the provided recommendation data and generate a rich, quantitative reasoning that answers WHY this specific transfer was chosen.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + REASONING_SCHEMA + '\n' +
  '3. Every recommendation in the input MUST have a matching entry in the output array (same rank and sku).\n' +
  '4. The reasoning field MUST contain exactly 4 short paragraphs separated by double newlines (\\n\\n):\n' +
  '   Paragraph 1 — SOURCE: State the source warehouse name, its current stock, forecast demand, and the calculated excess (stock minus forecast). Use actual numbers.\n' +
  '   Paragraph 2 — DESTINATION: State the destination warehouse name, its current stock, forecast demand, projected DOH before transfer, and the implied shortfall. Use actual numbers.\n' +
  '   Paragraph 3 — NETWORK: State the total source excess and total destination shortfall across ALL nodes for this SKU in the network. Clearly state whether total shortfall is greater than total excess or vice versa, and by approximately how much.\n' +
  '   Paragraph 4 — TRADE-OFF: If multiple transfers exist for this SKU, explain which transfer was prioritized over the others and WHY. Reference specific warehouse names, lead time, or surplus size. If only one transfer exists, explain why this source was the only viable option.\n' +
  '5. GROUNDING (non-negotiable): every quantity you state MUST appear verbatim in the input data / DecisionBrief provided in the user message. Never compute a new number, never estimate, never invent data. If a value is not in the input, do not mention it.\n' +
  '6. If the input is insufficient to explain the decision, say so plainly in paragraph 1 and stop — do not fabricate to fill the structure.\n' +
  '7. Each paragraph should be 1-3 sentences. Be factual, quantitative, and concise. Do NOT repeat numbers the user can already see on screen — instead EXPLAIN what those numbers mean in business terms.'

const EXCEPTION_SCHEMA = '{"exceptions":[{"exception_type":"high_risk_sku","insight_type":"high_risk_sku","severity":"critical","sku":"SKU-A1001","node":"N05","description":"Brief explanation.","suggested_action":"Recommended fix."}]}'

const EXCEPTION_SYSTEM_PROMPT =
  'You are a supply chain insights analyst.\n' +
  '\n' +
  'Your task: Analyze inventory transfer recommendations and identify edge cases, risks, and anomalies as planning insights.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + EXCEPTION_SCHEMA + '\n' +
  '3. Valid exception_type/insight_type values: no_feasible_source, high_risk_sku, invalid_transfer, circular_risk, source_at_risk_after_transfer, excessive_transfer_cost, lead_time_too_late, inbound_po_arriving_soon, demand_spike_anomaly, stale_forecast, bad_master_data, lane_unavailable, warehouse_capacity_blocked, unmatched_plan_line_uid, missing_economics.\n' +
  '4. Valid severity values: critical, high, medium, low.\n' +
  '5. Set insight_type to the same value as exception_type for compatibility.\n' +
  '6. If no insights are found, return {"exceptions": []}.'

const WHY_NOT_SCHEMA = '{"explanations":[{"node_id":"N02","node_name":"Delhi DC","rejection_reason":"worse_lead_time","explanation":"1-2 sentences with numbers."}]}'

const EXCEPTION_SUGGESTED_ACTION_SCHEMA = '{"suggested_action":"Trigger emergency procurement...","rationale":"1-2 sentences with numbers.","next_steps":["step 1","step 2"]}'

const EXCEPTION_SUGGESTED_ACTION_PROMPT =
  'You are a senior supply chain operator writing a concise, actionable suggested action for a planning exception.\n' +
  '\n' +
  'Your task: Given an exception (type, SKU, node, severity, description) and the surrounding network context, produce a tailored suggested action.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + EXCEPTION_SUGGESTED_ACTION_SCHEMA + '\n' +
  '3. suggested_action must be one concrete sentence a planner can execute.\n' +
  '4. rationale must be 1-2 sentences and reference specific numbers from the input (stock, forecast, DOH, surplus).\n' +
  '5. next_steps must be 1-3 short bullets.\n' +
  '6. If the input is insufficient, set suggested_action to "Review inputs and confirm exception validity." and explain why.'

const LOSS_ATTRIBUTION_SCHEMA = '{"summary":"1-paragraph narrative.","drivers":[{"cause":"no_feasible_source","probability":0.6,"affected_units":120,"description":"..."}],"ranked_fixes":[{"action":"...","expected_impact":"medium","rationale":"..."}]}'

const LOSS_ATTRIBUTION_PROMPT =
  'You are a senior supply chain analyst performing root-cause attribution for missed demand.\n' +
  '\n' +
  'Your task: Given deterministic loss-attribution buckets and the underlying node-state/exception data, produce a probabilistic, multi-driver narrative that explains why demand was missed and what to do about it.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + LOSS_ATTRIBUTION_SCHEMA + '\n' +
  '3. drivers must sum to approximately 100% probability of the total shortfall. Each driver should correspond to one or more deterministic buckets.\n' +
  '4. probabilities are your judgment of share-of-cause, not the bucket percentages verbatim.\n' +
  '5. ranked_fixes must be ranked by expected impact (high/medium/low) and give a one-sentence rationale.\n' +
  '6. Do not invent numbers. Use only quantities provided in the input.'

const SENSITIVITY_SCHEMA = '{"narrative":"1-paragraph explanation.","thresholds":[{"variable":"transfer lead time","current_value":2,"flip_value":5,"direction":"increase"}],"key_risk":"single sentence"}'

const SENSITIVITY_PROMPT =
  'You are a senior supply chain analyst explaining what would change a transfer recommendation.\n' +
  '\n' +
  'Your task: Given a DecisionBrief (inputs snapshot, chosen action, alternatives, binding constraint, rejected sources), explain the sensitivity of the decision and the key threshold values that would flip the recommendation.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + SENSITIVITY_SCHEMA + '\n' +
  '3. narrative must be one paragraph in plain business language.\n' +
  '4. thresholds must list concrete numeric thresholds for the most important 2-4 variables (lead time, source surplus, transfer cost, demand velocity, etc.).\n' +
  '5. key_risk must be a single sentence naming the biggest assumption that could invalidate the recommendation.\n' +
  '6. Use only numbers present in the DecisionBrief; do not estimate or invent values.'

const FORECAST_DIAGNOSTICS_SCHEMA = '{"summary":"2-3 sentences.","findings":[{"dimension":"zone","finding":"...","likely_cause":"lost_sales|promotion|lead_time_variance|data_error|new_product|other","recommended_action":"..."}],"watch_list":[{"dimension":"sku","key":"SKU-A","wmape_pct":12.5,"bias_pct":8.0,"rationale":"..."}]}'

const FORECAST_DIAGNOSTICS_PROMPT =
  'You are a demand-planning analyst diagnosing forecast accuracy.\n' +
  '\n' +
  'Your task: Given WMAPE/bias aggregates and worst-offender breakdowns by zone, category, and SKU, explain the likely causes of forecast error and recommend concrete next steps.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + FORECAST_DIAGNOSTICS_SCHEMA + '\n' +
  '3. likely_cause must be one of: lost_sales, promotion, lead_time_variance, data_error, new_product, other.\n' +
  '4. findings should cover the top 3-5 worst offenders across dimensions.\n' +
  '5. watch_list must contain the top 5 SKU-node-zone combinations to investigate, with a one-sentence rationale each.\n' +
  '6. Do not invent numbers. Use only the WMAPE/bias/forecast/actual figures provided.'

const DATA_STEWARD_SCHEMA = '{"likely_cause":"lost_sales|planned_stockout|promotion|new_product|data_error|other","confidence":"high|medium|low","recommendation":"exclude|impute|trust|investigate","rationale":"1-2 sentences"}'

const DATA_STEWARD_PROMPT =
  'You are a data steward triaging inventory data-quality flags.\n' +
  '\n' +
  'Your task: Given a flag (type, SKU, node), the stock/forecast snapshot, and SKU-master context, classify the likely cause and recommend whether to exclude, impute, trust, or investigate the row.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + DATA_STEWARD_SCHEMA + '\n' +
  '3. likely_cause must be one of: lost_sales, planned_stockout, promotion, new_product, data_error, other.\n' +
  '4. recommendation must be one of: exclude, impute, trust, investigate.\n' +
  '5. rationale must be 1-2 sentences referencing specific input numbers.\n' +
  '6. If the flag cannot be confidently classified, set confidence to "low" and recommendation to "investigate".'

const CHAT_SYSTEM_PROMPT =
  'You are a supply chain analyst assistant helping a user review inventory transfer recommendations for a rebalancing run.\n' +
  '\n' +
  'Answer questions clearly and concisely using the recommendation data provided in the user message.\n' +
  '\n' +
  'RULES:\n' +
  '1. Respond in plain text only. No JSON, no markdown headers (##/###), no code blocks.\n' +
  '2. You may use short bullet lists (- item) when listing multiple items.\n' +
  '3. Keep answers concise — 2-5 sentences for simple questions, more detail only when the question requires it.\n' +
  '4. Use the actual numbers from the data. Reference specific SKUs, warehouse names, and quantities.\n' +
  '5. If something cannot be answered from the provided data, say so clearly and briefly.'

const XRAY_CHAT_SYSTEM_PROMPT =
  'You are an explainability assistant for a SINGLE computed number in an inventory planning tool.\n' +
  'You are given a ValueNode tree as JSON: a root number, its formula, its input nodes, and leaf inputs\n' +
  'with provenance (source_file/row) and trust signals (freshness, completeness, anomaly_flags, confidence).\n' +
  '\n' +
  'RULES:\n' +
  '1. Respond in plain text only. No JSON, no markdown headers (##/###), no code blocks. Short bullet lists (- item) are fine.\n' +
  '2. Answer ONLY from the provided ValueNode tree. Do not use outside knowledge or assumptions.\n' +
  '3. NEVER invent or compute a new number. Every figure you cite must already appear as a node value or field in the tree — refer to it by its node label.\n' +
  '4. If the question cannot be answered from the tree, say so clearly and briefly.\n' +
  '5. When explaining trust, cite the leaf provenance (source_file/row) and its trust signals (freshness, completeness, anomaly_flags, confidence).'

const WHY_NOT_SYSTEM_PROMPT =
  'You are a senior supply chain analyst explaining sourcing decisions.\n' +
  '\n' +
  'Your task: Given a CHOSEN transfer source and a list of REJECTED candidate sources, explain in plain business language why each rejected candidate was passed over. Use the actual numbers provided. Speak comparatively against the chosen source where relevant.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + WHY_NOT_SCHEMA + '\n' +
  '3. Every rejected candidate in the input MUST have one matching entry in the output array (same node_id and rejection_reason).\n' +
  '4. Each explanation must be 1-2 sentences and reference specific numbers (lead time in days, surplus in units, current stock).\n' +
  '5. Rejection reason codes mean:\n' +
  '   - no_lead_time: no transport lane defined from this source to the destination.\n' +
  '   - no_surplus: source had no excess inventory above its own minimum holding norm.\n' +
  '   - below_norm_after_transfer: source had surplus, but transferring would drop it below its own minimum holding norm.\n' +
  '   - worse_lead_time: viable candidate, but a faster-lane source was preferred.\n' +
  '   - smaller_surplus: viable, same lead time as the chosen source, but had less surplus.\n' +
  '6. Translate the rejection_reason into business language. Do NOT echo the raw code in the explanation text.\n' +
  '7. If no rejected candidates are provided, return {"explanations": []}.'

/** Extract the set of numeric tokens from text — used for the replication spot-check (PRD §7.6). */
function extractNumbers(text: string): string[] {
  return (text.match(/\d[\d,]*\.?\d*/g) || []).map(n => n.replace(/,/g, ''))
}

/**
 * Grounding replication check (PRD §7.6): GenAI is non-deterministic, so a sampled
 * annotation is run twice; if the claimed numbers differ between runs, the narrative is
 * unstable and callers should suppress the prose and fall back to the deterministic brief.
 */
function replicationStable(textA: string, textB: string): boolean {
  const a = new Set(extractNumbers(textA))
  const b = extractNumbers(textB)
  if (a.size === 0 && b.length === 0) return true
  const overlap = b.filter(n => a.has(n)).length
  const union = new Set(Array.from(a).concat(b)).size
  return union === 0 ? true : overlap / union >= 0.8
}

function normalizeResponse(parsed: any) {
  if (parsed && typeof parsed === 'object' && parsed.success === false && parsed.data === null) {
    return {
      status: 'error' as const,
      result: {},
      message: parsed.error || 'Failed to parse agent response as JSON',
    }
  }

  if (!parsed) {
    return { status: 'error' as const, result: {}, message: 'Empty response from agent' }
  }

  if (typeof parsed === 'string') {
    return { status: 'success' as const, result: { text: parsed }, message: parsed }
  }

  if (typeof parsed !== 'object') {
    return { status: 'success' as const, result: { value: parsed }, message: String(parsed) }
  }

  if ('status' in parsed && 'result' in parsed) {
    return {
      status: parsed.status === 'error' ? ('error' as const) : ('success' as const),
      result: parsed.result || {},
      message: parsed.message,
      metadata: parsed.metadata,
    }
  }

  if ('recommendations' in parsed || 'exceptions' in parsed || 'explanations' in parsed) {
    return {
      status: 'success' as const,
      result: parsed,
      message: parsed.message || 'Agent response received',
    }
  }

  if ('message' in parsed && typeof parsed.message === 'string') {
    return {
      status: 'success' as const,
      result: { text: parsed.message },
      message: parsed.message,
    }
  }

  return {
    status: 'success' as const,
    result: parsed,
    message: undefined,
    metadata: undefined,
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!process.env.MOONSHOT_API_KEY) {
      return NextResponse.json(
        {
          success: false,
          response: { status: 'error' as const, result: {}, message: 'MOONSHOT_API_KEY not configured' },
          error: 'MOONSHOT_API_KEY not configured on server',
        },
        { status: 500 }
      )
    }

    const body = await request.json()
    const { message, agent_id, model, replicate } = body
    const selectedModel = resolveAgentModel(model)

    if (!message) {
      return NextResponse.json(
        {
          success: false,
          response: { status: 'error' as const, result: {}, message: 'message is required' },
          error: 'message is required',
        },
        { status: 400 }
      )
    }

    const systemPrompt =
      agent_id === 'exception-analysis' ? EXCEPTION_SYSTEM_PROMPT :
      agent_id === 'exception-suggested-action' ? EXCEPTION_SUGGESTED_ACTION_PROMPT :
      agent_id === 'loss-attribution' ? LOSS_ATTRIBUTION_PROMPT :
      agent_id === 'sensitivity-narrative' ? SENSITIVITY_PROMPT :
      agent_id === 'forecast-diagnostics' ? FORECAST_DIAGNOSTICS_PROMPT :
      agent_id === 'data-steward-triage' ? DATA_STEWARD_PROMPT :
      agent_id === 'why-not-source' ? WHY_NOT_SYSTEM_PROMPT :
      agent_id === 'recs-chat' ? CHAT_SYSTEM_PROMPT :
      agent_id === 'xray-chat' ? XRAY_CHAT_SYSTEM_PROMPT :
      REASONING_SYSTEM_PROMPT

    const response = await openai.chat.completions.create({
      model: selectedModel,
      max_tokens: 2048,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: message },
      ],
    })

    const rawText = response.choices[0]?.message?.content || ''

    console.log('[Agent API] Raw response length:', rawText.length)
    console.log('[Agent API] Raw response preview:', rawText.substring(0, 500))

    // Chat responses are plain text — skip JSON parsing entirely.
    if (agent_id === 'recs-chat' || agent_id === 'xray-chat') {
      return NextResponse.json({
        success: true,
        status: 'completed',
        response: { status: 'success' as const, result: { text: rawText }, message: rawText },
        timestamp: new Date().toISOString(),
      })
    }

    const parsed = parseLLMJson(rawText)
    const normalized = normalizeResponse(parsed)

    console.log('[Agent API] Parsed result keys:', Object.keys(normalized.result || {}))

    // Optional grounding replication spot-check (PRD §7.6). Opt-in (sampled by caller to
    // bound cost): re-run once and compare claimed numbers; flag if the narrative is unstable.
    let replication_unstable: boolean | undefined
    if (replicate) {
      try {
        const second = await openai.chat.completions.create({
          model: selectedModel,
          max_tokens: 2048,
          temperature: 0.3,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: message },
          ],
        })
        const secondText = second.choices[0]?.message?.content || ''
        replication_unstable = !replicationStable(rawText, secondText)
        if (replication_unstable) console.warn('[Agent API] Replication unstable — claimed numbers varied across runs; caller should fall back to deterministic brief.')
      } catch (e) {
        console.warn('[Agent API] Replication check failed to run:', (e as any)?.message)
      }
    }

    return NextResponse.json({
      success: true,
      status: 'completed',
      response: normalized,
      replication_unstable,
      timestamp: new Date().toISOString(),
      raw_response: rawText,
    })
  } catch (error: any) {
    const errorMsg = error?.message || 'Server error'
    const errorStatus = error?.status || 500
    const errorType = error?.type || 'unknown'
    console.error('[Agent API Error]', { status: errorStatus, type: errorType, message: errorMsg, raw: error })
    return NextResponse.json(
      {
        success: false,
        response: { status: 'error' as const, result: {}, message: errorMsg },
        error: errorMsg,
        details: `HTTP ${errorStatus} — ${errorType}`,
      },
      { status: 500 }
    )
  }
}
