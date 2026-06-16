'use client'

/**
 * Client-side helpers for the top 5 quick-win agentic workflows.
 *
 * These functions wrap /api/agent calls and add a simple in-memory cache so that
 * expanding the same loss attribution / exception / recommendation / forecast / flag
 * does not trigger repeated LLM calls in a session.
 *
 * All helpers are post-hoc annotations: they never change deterministic engine output;
 * they only provide narrative explanations and suggestions that fall back gracefully
 * when the LLM is unavailable or returns unexpected output.
 */

import { callAIAgent } from '@/lib/aiAgent'
import type {
  NodeStateRow,
  RebalanceException,
  DecisionBrief,
  RecommendationCandidate,
  ForecastAccuracyResult,
  DataQualityFlag,
} from '@/lib/types'
import type { LossAttributionResult } from '@/lib/lossAttribution'

const cache = new Map<string, any>()

function cacheKey(agentId: string, payload: any): string {
  return `${agentId}::${JSON.stringify(payload)}`
}

async function callStructuredAgent(
  agentId: string,
  message: string,
  options?: { model?: string }
): Promise<{ success: boolean; result?: any; error?: string }> {
  const key = cacheKey(agentId, message)
  if (cache.has(key)) return { success: true, result: cache.get(key) }

  const response = await callAIAgent(message, agentId, { model: options?.model })
  if (!response.success) {
    return { success: false, error: response.error || response.response?.message || 'Agent call failed' }
  }
  const result = response.response?.result
  if (!result || typeof result !== 'object') {
    return { success: false, error: 'Agent returned unexpected response shape' }
  }
  cache.set(key, result)
  return { success: true, result }
}

export interface ExceptionContext {
  total_network_surplus?: number
  total_network_shortfall?: number
  dest_projected_doh?: number
  dest_norm_doh?: number
  dest_current_stock?: number
  dest_avg_daily_demand?: number
}

export interface EnhancedSuggestedAction {
  suggested_action: string
  rationale: string
  next_steps: string[]
}

export async function enhanceExceptionSuggestedAction(
  exception: RebalanceException,
  context: ExceptionContext,
  options?: { model?: string }
): Promise<EnhancedSuggestedAction | null> {
  const payload = {
    exception_type: exception.exception_type,
    insight_type: exception.insight_type,
    sku: exception.sku,
    node: exception.node,
    severity: exception.severity,
    description: exception.description,
    context,
  }
  const res = await callStructuredAgent('exception-suggested-action', JSON.stringify(payload, null, 2), options)
  if (!res.success || !res.result) return null
  return {
    suggested_action: res.result.suggested_action || exception.suggested_action,
    rationale: res.result.rationale || '',
    next_steps: Array.isArray(res.result.next_steps) ? res.result.next_steps : [],
  }
}

export interface LossAttributionExplanation {
  summary: string
  drivers: Array<{ cause: string; probability: number; affected_units: number; description: string }>
  ranked_fixes: Array<{ action: string; expected_impact: string; rationale: string }>
}

export async function explainLossAttribution(
  result: LossAttributionResult,
  nodeStates: NodeStateRow[],
  exceptions: RebalanceException[],
  options?: { model?: string }
): Promise<LossAttributionExplanation | null> {
  const payload = {
    deterministic_result: result,
    miss_nodes: nodeStates
      .filter(n => n.position === 'below_ss' || n.position === 'below_norm')
      .map(n => ({
        node_id: n.node_id,
        sku: n.sku,
        position: n.position,
        shortfall_qty: n.shortfall_qty,
        risk_value: n.risk_value,
        projected_doh: n.projected_doh,
        norm_doh: n.norm_doh,
        current_stock: n.current_stock,
        avg_daily_demand: n.avg_daily_demand,
      })),
    exceptions: exceptions.map(e => ({
      exception_type: e.exception_type,
      insight_type: e.insight_type,
      sku: e.sku,
      node: e.node,
      severity: e.severity,
      description: e.description,
    })),
  }
  const res = await callStructuredAgent('loss-attribution', JSON.stringify(payload, null, 2), options)
  if (!res.success || !res.result) return null
  return {
    summary: res.result.summary || '',
    drivers: Array.isArray(res.result.drivers) ? res.result.drivers : [],
    ranked_fixes: Array.isArray(res.result.ranked_fixes) ? res.result.ranked_fixes : [],
  }
}

export interface SensitivityExplanation {
  narrative: string
  thresholds: Array<{ variable: string; current_value: number; flip_value: number; direction: string }>
  key_risk: string
}

export async function explainSensitivity(
  brief: DecisionBrief,
  candidates: RecommendationCandidate[],
  rejectedSources: any[],
  options?: { model?: string }
): Promise<SensitivityExplanation | null> {
  const payload = {
    decision_brief: brief,
    candidates: candidates.map(c => ({
      action_type: c.action_type,
      feasible_qty: c.feasible_qty,
      action_cost: c.action_cost,
      net_benefit: c.net_benefit,
      arrival_date: c.arrival_date,
    })),
    rejected_sources: rejectedSources,
  }
  const res = await callStructuredAgent('sensitivity-narrative', JSON.stringify(payload, null, 2), options)
  if (!res.success || !res.result) return null
  return {
    narrative: res.result.narrative || '',
    thresholds: Array.isArray(res.result.thresholds) ? res.result.thresholds : [],
    key_risk: res.result.key_risk || '',
  }
}

export interface ForecastDiagnostics {
  summary: string
  findings: Array<{ dimension: string; finding: string; likely_cause: string; recommended_action: string }>
  watch_list: Array<{ dimension: string; key: string; wmape_pct: number; bias_pct: number; rationale: string }>
}

export async function explainForecastAccuracy(
  result: ForecastAccuracyResult,
  nodeStates: NodeStateRow[],
  options?: { model?: string }
): Promise<ForecastDiagnostics | null> {
  const payload = {
    accuracy_result: result,
    snapshot: {
      total_forecast_qty: result.total_forecast_qty,
      total_actual_qty: result.total_actual_qty,
      matched_node_sku_count: result.matched_node_sku_count,
      date_window: result.date_window,
    },
    node_state_summary: nodeStates.map(n => ({
      node_id: n.node_id,
      sku: n.sku,
      zone: n.zone,
      category: n.category,
      current_stock: n.current_stock,
      projected_doh: n.projected_doh,
      position: n.position,
    })),
  }
  const res = await callStructuredAgent('forecast-diagnostics', JSON.stringify(payload, null, 2), options)
  if (!res.success || !res.result) return null
  return {
    summary: res.result.summary || '',
    findings: Array.isArray(res.result.findings) ? res.result.findings : [],
    watch_list: Array.isArray(res.result.watch_list) ? res.result.watch_list : [],
  }
}

export interface DataQualityTriage {
  likely_cause: string
  confidence: 'high' | 'medium' | 'low'
  recommendation: 'exclude' | 'impute' | 'trust' | 'investigate'
  rationale: string
}

export interface DataQualityFlagContext {
  current_stock: number
  total_forecast_qty: number
  avg_daily_demand?: number
  projected_doh?: number
  norm_doh?: number
  category?: string
  node_name?: string
}

export async function triageDataQualityFlag(
  flag: DataQualityFlag,
  context: DataQualityFlagContext,
  options?: { model?: string }
): Promise<DataQualityTriage | null> {
  const payload = {
    flag_type: flag.flag_type,
    node_id: flag.node_id,
    sku: flag.sku,
    detail: flag.detail,
    context,
  }
  const res = await callStructuredAgent('data-steward-triage', JSON.stringify(payload, null, 2), options)
  if (!res.success || !res.result) return null
  return {
    likely_cause: res.result.likely_cause || 'other',
    confidence: ['high', 'medium', 'low'].includes(res.result.confidence) ? res.result.confidence : 'low',
    recommendation: ['exclude', 'impute', 'trust', 'investigate'].includes(res.result.recommendation)
      ? res.result.recommendation
      : 'investigate',
    rationale: res.result.rationale || '',
  }
}
