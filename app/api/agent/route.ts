import { NextRequest, NextResponse } from 'next/server'
import OpenAI from 'openai'
import parseLLMJson from '@/lib/jsonParser'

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
      agent_id === 'why-not-source' ? WHY_NOT_SYSTEM_PROMPT :
      agent_id === 'recs-chat' ? CHAT_SYSTEM_PROMPT :
      REASONING_SYSTEM_PROMPT

    const response = await openai.chat.completions.create({
      model: model || 'anthropic/claude-3.5-haiku',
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
    if (agent_id === 'recs-chat') {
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
          model: model || 'anthropic/claude-3.5-haiku',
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
