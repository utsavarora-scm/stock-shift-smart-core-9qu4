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
  '5. Use ONLY the numbers provided in the input. Never invent data.\n' +
  '6. Each paragraph should be 1-3 sentences. Be factual, quantitative, and concise. Do NOT repeat numbers the user can already see on screen — instead EXPLAIN what those numbers mean in business terms.'

const EXCEPTION_SCHEMA = '{"exceptions":[{"exception_type":"high_risk_sku","severity":"critical","sku":"SKU-A1001","node":"N05","description":"Brief explanation.","suggested_action":"Recommended fix."}]}'

const EXCEPTION_SYSTEM_PROMPT =
  'You are a supply chain exception analyst.\n' +
  '\n' +
  'Your task: Analyze inventory transfer recommendations and identify edge cases, risks, and anomalies.\n' +
  '\n' +
  'CRITICAL RULES:\n' +
  '1. Respond ONLY with a valid JSON object. No markdown, no explanations, no text outside the JSON.\n' +
  '2. Use this EXACT structure: ' + EXCEPTION_SCHEMA + '\n' +
  '3. Valid exception_type values: no_feasible_source, high_risk_sku, invalid_transfer, circular_risk.\n' +
  '4. Valid severity values: critical, high, medium, low.\n' +
  '5. If no exceptions are found, return {"exceptions": []}.'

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

  if ('recommendations' in parsed || 'exceptions' in parsed) {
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
    const { message, agent_id, model } = body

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

    const systemPrompt = agent_id === 'exception-analysis' ? EXCEPTION_SYSTEM_PROMPT : REASONING_SYSTEM_PROMPT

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

    const parsed = parseLLMJson(rawText)
    const normalized = normalizeResponse(parsed)

    console.log('[Agent API] Parsed result keys:', Object.keys(normalized.result || {}))

    return NextResponse.json({
      success: true,
      status: 'completed',
      response: normalized,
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
