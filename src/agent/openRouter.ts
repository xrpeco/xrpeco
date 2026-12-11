import * as v from 'valibot';
import { env } from 'void/env';

type Message = { content: string; role: string };

type ToolSpec = { description: string; name: string; parameters: unknown };

type ModelRequest = {
  max_tokens?: number;
  messages: ReadonlyArray<Message>;
  stream?: boolean;
  temperature?: number;
  tool_choice?: 'auto' | 'required';
  tools?: ReadonlyArray<ToolSpec>;
};

// OpenRouter through the AI binding's gateway (`env.AI_GATEWAY_ID`, production's `ai`): the binding authenticates to
// the gateway, and the gateway adds the OpenRouter key it keeps (BYOK), so the Worker holds no provider key. Null when
// Workers AI answers instead.
export const openRouterGateway = (binding: Ai | undefined, origin: string) =>
  env.AI_PROVIDER === 'openrouter' && binding
    ? { gateway: binding.gateway(env.AI_GATEWAY_ID), origin }
    : null;

export type Gateway = NonNullable<ReturnType<typeof openRouterGateway>>;

// OpenRouter takes OpenAI's tool shape. Workers AI's flat `{name, description, parameters}` passed some of the free
// router's providers, but Nvidia refused it ("missing field `type`") and every chat fell back.
export const openRouterFetch = (
  { gateway, origin }: Gateway,
  { tools, ...payload }: ModelRequest,
  timeoutMs: number,
) =>
  gateway.run(
    {
      endpoint: 'v1/chat/completions',
      headers: { 'Content-Type': 'application/json', 'HTTP-Referer': origin, 'X-Title': 'xrpeco' },
      provider: 'openrouter',
      query: {
        ...payload,
        models: openRouterModels(),
        // The free router often picks a reasoning model, which spent the whole answer budget thinking and streamed
        // no text (finish_reason `length`). Off, the same model answers.
        reasoning: { enabled: false },
        ...(tools && { tools: tools.map((tool) => ({ function: tool, type: 'function' })) }),
      },
    },
    { signal: AbortSignal.timeout(timeoutMs) },
  );

/** The configured OpenRouter models, in the order to try. */
export const openRouterModels = () => env.OPENROUTER_MODEL.split(',').map((model) => model.trim());

const modelEndpoints = v.object({
  data: v.object({
    endpoints: v.array(
      v.object({ pricing: v.object({ completion: v.string(), prompt: v.string() }) }),
    ),
  }),
});

/**
 * Which configured models OpenRouter no longer serves (an unknown id fails the whole request, so every chat falls
 * back) and which now cost money. From OpenRouter's public endpoints list, about 1.4 KB per model and no key; null
 * when OpenRouter could not be asked, so a network blip does not read as a lost model.
 */
export const readModelStatus = async (
  models: ReadonlyArray<string>,
  signal?: AbortSignal,
): Promise<{ missing: Array<string>; paid: Array<string> } | null> => {
  const states = await Promise.all(
    models.map(async (model) => {
      const response = await fetch(`https://openrouter.ai/api/v1/models/${model}/endpoints`, {
        signal,
      });

      if (response.status === 404) {
        return 'missing' as const;
      }

      if (!response.ok) {
        throw new Error(`OpenRouter models HTTP ${response.status}`);
      }

      const { endpoints } = v.parse(modelEndpoints, await response.json()).data;

      if (endpoints.length === 0) {
        return 'missing' as const;
      }

      return endpoints.some(
        ({ pricing }) => Number(pricing.prompt) === 0 && Number(pricing.completion) === 0,
      )
        ? ('free' as const)
        : ('paid' as const);
    }),
  ).catch(() => null);

  return states
    ? {
        missing: models.filter((_, index) => states[index] === 'missing'),
        paid: models.filter((_, index) => states[index] === 'paid'),
      }
    : null;
};
