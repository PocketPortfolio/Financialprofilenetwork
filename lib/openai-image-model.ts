/**
 * OpenAI Image API model selection for blog hero art.
 * gpt-image-1-mini / 1.5 / chatgpt-image-latest shut down 2026-12-01
 * (OpenAI deprecation reminder). Default to Flare for everyday cron cost/latency;
 * set OPENAI_IMAGE_MODEL=gpt-image-2.6-sunburst for edit-precision workflows.
 */
export const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-2.6-flare' as const;

export type OpenAIImageModelId =
  | typeof DEFAULT_OPENAI_IMAGE_MODEL
  | 'gpt-image-2.6-sunburst'
  | 'gpt-image-2.5-flare'
  | 'gpt-image-2.5-sunburst'
  | 'gpt-image-2'
  | (string & {});

export function resolveOpenAIImageModel(
  override?: string | null,
): OpenAIImageModelId {
  const fromEnv = (override ?? process.env.OPENAI_IMAGE_MODEL)?.trim();
  return (fromEnv && fromEnv.length > 0
    ? fromEnv
    : DEFAULT_OPENAI_IMAGE_MODEL) as OpenAIImageModelId;
}
