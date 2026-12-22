import Anthropic from '@anthropic-ai/sdk';

/**
 * The one place the Worker talks to the model (D-230), behind a small
 * interface so the routes' tests hand in a recorded fake and never reach the
 * real API.
 *
 * One request, one answer: structured outputs with a strict schema,
 * adaptive thinking at a fixed effort, the stable system prompt cached, and
 * the server-side refusal fallback on. The routes decide what a refusal or a
 * schema failure means; this only reports what came back.
 */

/** The model every AI feature uses. */
export const AI_MODEL = 'claude-opus-5-6';
/** Fixed per route, never varied per request: effort is part of the cached prefix. */
export const AI_EFFORT = 'medium' as const;

export type ModelCall = {
  readonly system: string;
  /** Cache the system prompt: worth it only when it is long and the same every time (the catalogue). */
  readonly cacheSystem: boolean;
  readonly user: string;
  readonly schema: Record<string, unknown>;
  readonly maxTokens: number;
};

export type ModelUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
};

export type ModelResult = {
  /** 'end_turn' when the answer is complete; 'refusal' or 'schema_enforcement_failed' are failures. */
  readonly stopReason: string | null;
  /** The parsed answer, only when it ended normally and parsed; null otherwise. */
  readonly json: unknown;
  readonly usage: ModelUsage | null;
  /** The model that answered: a refusal fallback answers as another. */
  readonly model: string;
};

export interface AiModel {
  call(request: ModelCall): Promise<ModelResult>;
}

/** Models with a server-side refusal fallback; Haiku has none, and the parameter is an error there. */
function hasServerFallback(model: string): boolean {
  return !model.startsWith('claude-haiku');
}

export function claudeModel(apiKey: string, model: string = AI_MODEL): AiModel {
  const client = new Anthropic({ apiKey });
  return {
    async call(request: ModelCall): Promise<ModelResult> {
      const response = await client.beta.messages.create({
        model,
        max_tokens: request.maxTokens,
        ...(hasServerFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        thinking: { type: 'adaptive' },
        output_config: { effort: AI_EFFORT, format: { type: 'json_schema', schema: request.schema } },
        system: [{ type: 'text', text: request.system, ...(request.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}) }],
        messages: [{ role: 'user', content: request.user }],
      });
      const usage: ModelUsage = {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      };
      let json: unknown = null;
      if (response.stop_reason === 'end_turn') {
        // The answer is the last text block; read by key, never by position.
        const text = response.content.filter((block) => block.type === 'text').at(-1);
        if (text?.type === 'text') {
          try {
            json = JSON.parse(text.text) as unknown;
          } catch {
            json = null;
          }
        }
      }
      return { stopReason: response.stop_reason, json, usage, model: response.model };
    },
  };
}
