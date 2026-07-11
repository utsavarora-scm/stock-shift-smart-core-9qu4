export const DEFAULT_AGENT_MODEL = 'openai/gpt-4o-mini'

export const AGENT_MODEL_OPTIONS = [
  { value: DEFAULT_AGENT_MODEL, label: 'GPT-4o Mini' },
  { value: 'anthropic/claude-haiku-4.5', label: 'Claude Haiku 4.5' },
  { value: 'moonshotai/kimi-k2.7-code', label: 'Kimi K2.7 Code' },
] as const

const LEGACY_MODEL_ALIASES: Record<string, string> = {
  'anthropic/claude-3.5-haiku': 'anthropic/claude-haiku-4.5',
}

export function resolveAgentModel(model?: string | null) {
  if (!model) return DEFAULT_AGENT_MODEL
  return LEGACY_MODEL_ALIASES[model] || model
}
