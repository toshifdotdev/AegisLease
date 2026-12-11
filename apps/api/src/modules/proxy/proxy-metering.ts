/**
 * Token metering for the scoped AI proxy: what a call may cost at most
 * (reserved before it goes upstream) and what it actually cost (settled from
 * the `usage` the provider returns). Pure functions, no I/O.
 *
 * Money is handled in integer micro-dollars (1 USD = 1,000,000) so Redis can
 * add it atomically without rounding drift.
 */

export interface ModelPrice {
  /** USD per 1M input tokens. */
  inputPerMTokUsd: number;
  /** USD per 1M output tokens (includes reasoning tokens). */
  outputPerMTokUsd: number;
  /** USD per 1M cached input tokens read. Defaults to the input price. */
  cachedInputPerMTokUsd?: number;
  /** USD per 1M input tokens written to a prompt cache (Anthropic). Defaults to 1.25 × input. */
  cacheWritePerMTokUsd?: number;
}

/**
 * Standard list prices, December 2026, for models whose prices have been
 * stable. Long-context and batch tiers aren't modelled. Anything not listed
 * (or a new variant such as "-pro") is unpriced and is charged the lease's
 * per-call limit in full, so an unknown model can never slip past the cap.
 * Issuers can add or override prices per lease (`modelPrices`).
 */
export const PRICE_TABLE_DATE = "2026-12";
export const BUILT_IN_PRICES: Record<string, ModelPrice> = {
  // OpenAI
  "gpt-4o": { inputPerMTokUsd: 2.5, outputPerMTokUsd: 10, cachedInputPerMTokUsd: 1.25 },
  "gpt-4o-mini": { inputPerMTokUsd: 0.15, outputPerMTokUsd: 0.6, cachedInputPerMTokUsd: 0.075 },
  "gpt-4.1": { inputPerMTokUsd: 2, outputPerMTokUsd: 8, cachedInputPerMTokUsd: 0.5 },
  "gpt-4.1-mini": { inputPerMTokUsd: 0.4, outputPerMTokUsd: 1.6, cachedInputPerMTokUsd: 0.1 },
  "gpt-4.1-nano": { inputPerMTokUsd: 0.1, outputPerMTokUsd: 0.4, cachedInputPerMTokUsd: 0.025 },
  "gpt-5": { inputPerMTokUsd: 1.25, outputPerMTokUsd: 10, cachedInputPerMTokUsd: 0.125 },
  "gpt-5.1": { inputPerMTokUsd: 1.25, outputPerMTokUsd: 10, cachedInputPerMTokUsd: 0.125 },
  "gpt-5-mini": { inputPerMTokUsd: 0.25, outputPerMTokUsd: 2, cachedInputPerMTokUsd: 0.025 },
  "gpt-5-nano": { inputPerMTokUsd: 0.05, outputPerMTokUsd: 0.4, cachedInputPerMTokUsd: 0.005 },
  "o3": { inputPerMTokUsd: 2, outputPerMTokUsd: 8, cachedInputPerMTokUsd: 0.5 },
  "o4-mini": { inputPerMTokUsd: 1.1, outputPerMTokUsd: 4.4, cachedInputPerMTokUsd: 0.275 },
  // Anthropic (cache reads 0.1 × input, cache writes 1.25 × input)
  "claude-opus-4": { inputPerMTokUsd: 15, outputPerMTokUsd: 75, cachedInputPerMTokUsd: 1.5, cacheWritePerMTokUsd: 18.75 },
  "claude-opus-4-1": { inputPerMTokUsd: 15, outputPerMTokUsd: 75, cachedInputPerMTokUsd: 1.5, cacheWritePerMTokUsd: 18.75 },
  "claude-opus-4-5": { inputPerMTokUsd: 5, outputPerMTokUsd: 25, cachedInputPerMTokUsd: 0.5, cacheWritePerMTokUsd: 6.25 },
  "claude-opus-5": { inputPerMTokUsd: 5, outputPerMTokUsd: 25, cachedInputPerMTokUsd: 0.5, cacheWritePerMTokUsd: 6.25 },
  "claude-opus-5-5": { inputPerMTokUsd: 4, outputPerMTokUsd: 20, cachedInputPerMTokUsd: 0.4, cacheWritePerMTokUsd: 5 },
  "claude-sonnet-4": { inputPerMTokUsd: 3, outputPerMTokUsd: 15, cachedInputPerMTokUsd: 0.3, cacheWritePerMTokUsd: 3.75 },
  "claude-sonnet-4-5": { inputPerMTokUsd: 3, outputPerMTokUsd: 15, cachedInputPerMTokUsd: 0.3, cacheWritePerMTokUsd: 3.75 },
  "claude-sonnet-5": { inputPerMTokUsd: 2, outputPerMTokUsd: 10, cachedInputPerMTokUsd: 0.2, cacheWritePerMTokUsd: 2.5 },
  "claude-sonnet-5-5": { inputPerMTokUsd: 2, outputPerMTokUsd: 10, cachedInputPerMTokUsd: 0.2, cacheWritePerMTokUsd: 2.5 },
  "claude-haiku-4-5": { inputPerMTokUsd: 1, outputPerMTokUsd: 5, cachedInputPerMTokUsd: 0.1, cacheWritePerMTokUsd: 1.25 },
  // Priced at the long-prompt tier so a long prompt is never under-counted.
  "claude-haiku-5-5": { inputPerMTokUsd: 0.5, outputPerMTokUsd: 2.5, cachedInputPerMTokUsd: 0.05, cacheWritePerMTokUsd: 0.625 },
  "claude-3-5-haiku": { inputPerMTokUsd: 0.8, outputPerMTokUsd: 4, cachedInputPerMTokUsd: 0.08, cacheWritePerMTokUsd: 1 },
};

export interface PriceOverride extends ModelPrice { model: string }

// A dated snapshot or alias of a listed model: "-2024-08-06", "-20250929", "-latest".
const VERSION_SUFFIX = /^(-\d{4}-\d{2}-\d{2}|-\d{8}|-latest)$/;

/**
 * Finds the price for a model name as the provider reports it. A listed name
 * matches exactly or with a date or "-latest" suffix only, so "gpt-5-pro"
 * never borrows the cheaper "gpt-5" price.
 */
export function findPrice(model: string | null | undefined, overrides: PriceOverride[] = []): ModelPrice | null {
  if (!model) return null;
  const name = model.trim().toLowerCase().replace(/^(openai|anthropic)\//, "");
  const table: Array<[string, ModelPrice]> = [
    ...overrides.map((o) => [o.model.toLowerCase(), o] as [string, ModelPrice]),
    ...Object.entries(BUILT_IN_PRICES),
  ];
  let best: [string, ModelPrice] | null = null;
  for (const entry of table) {
    const [key] = entry;
    if (name !== key && !(name.startsWith(key) && VERSION_SUFFIX.test(name.slice(key.length)))) continue;
    // Overrides come first, so on a tie they win; otherwise the longest name wins.
    if (!best || key.length > best[0].length) best = entry;
  }
  return best?.[1] ?? null;
}

const micro = (tokens: number, perMTokUsd: number) => Math.ceil(tokens * perMTokUsd);

// ── Before the call: the most it can cost ───────────────────────────────────

export interface CallPlan {
  model: string | null;
  /** The output token limit the request sets, or null when it sets none. */
  maxOutputTokens: number | null;
  /** An upper bound on input tokens: a token is never shorter than one byte. */
  inputTokenBound: number;
  /** OpenAI chat streaming without usage: the proxy asks for the final usage chunk. */
  body: Buffer | undefined;
  streamUsageAdded: boolean;
}

const OUTPUT_LIMIT_FIELDS = ["max_tokens", "max_completion_tokens", "max_output_tokens"] as const;

/**
 * Reads a JSON request body for the model and output limit. For OpenAI chat
 * completions that stream, it adds `stream_options.include_usage` (unless the
 * caller set stream options) so the final chunk carries token usage; the
 * extra chunk has an empty `choices` array, which OpenAI's SDKs expect.
 */
export function planCall(body: Buffer | undefined, path: string): CallPlan {
  const empty = { model: null, maxOutputTokens: null, inputTokenBound: body?.length ?? 0, body, streamUsageAdded: false };
  if (!body?.length) return empty;
  let json: Record<string, unknown>;
  try {
    const parsed = JSON.parse(body.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
    json = parsed as Record<string, unknown>;
  } catch {
    return empty;
  }
  const model = typeof json.model === "string" ? json.model : null;
  const limits = OUTPUT_LIMIT_FIELDS.map((f) => json[f]).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  const maxOutputTokens = limits.length ? Math.ceil(Math.max(...limits)) : null;

  let out = body;
  let streamUsageAdded = false;
  if (json.stream === true && /\/chat\/completions$/.test(path) && json.stream_options === undefined) {
    out = Buffer.from(JSON.stringify({ ...json, stream_options: { include_usage: true } }), "utf8");
    streamUsageAdded = true;
  }
  return { model, maxOutputTokens, inputTokenBound: body.length, body: out, streamUsageAdded };
}

/**
 * The amount to reserve for one call, in micro-USD, or null when it can't be
 * bounded (unknown model or no output limit): the lease's per-call limit is
 * reserved instead.
 */
export function worstCaseMicroUsd(plan: Pick<CallPlan, "model" | "maxOutputTokens" | "inputTokenBound">, overrides: PriceOverride[] = []): number | null {
  const price = findPrice(plan.model, overrides);
  if (!price || plan.maxOutputTokens === null) return null;
  // Every input token could be a cache write, the dearest input rate.
  const inputRate = Math.max(price.inputPerMTokUsd, price.cacheWritePerMTokUsd ?? price.inputPerMTokUsd * 1.25);
  return micro(plan.inputTokenBound, inputRate) + micro(plan.maxOutputTokens, price.outputPerMTokUsd);
}

// ── After the call: what it cost ────────────────────────────────────────────

export interface TokenUsage {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * Reads usage from an OpenAI Chat Completions or Responses body, or an
 * Anthropic Messages body. Returns null when there is none.
 */
export function usageFromJson(json: unknown): TokenUsage | null {
  if (!json || typeof json !== "object") return null;
  const root = json as Record<string, unknown>;
  // Responses API stream event: { type: "response.completed", response: { usage, model } }
  const holder = (root.response && typeof root.response === "object" ? root.response : root) as Record<string, unknown>;
  const usage = holder.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== "object") return null;
  const model = typeof holder.model === "string" ? holder.model : null;

  if ("prompt_tokens" in usage || "completion_tokens" in usage) {
    // OpenAI Chat Completions: prompt_tokens includes cached ones.
    const cached = n((usage.prompt_tokens_details as Record<string, unknown> | undefined)?.cached_tokens);
    return { model, inputTokens: Math.max(0, n(usage.prompt_tokens) - cached), outputTokens: n(usage.completion_tokens), cachedInputTokens: cached, cacheWriteTokens: 0 };
  }
  if ("cache_read_input_tokens" in usage || "cache_creation_input_tokens" in usage || (holder.type === "message")) {
    // Anthropic: input_tokens excludes cache reads and writes.
    return { model, inputTokens: n(usage.input_tokens), outputTokens: n(usage.output_tokens),
      cachedInputTokens: n(usage.cache_read_input_tokens), cacheWriteTokens: n(usage.cache_creation_input_tokens) };
  }
  if ("input_tokens" in usage || "output_tokens" in usage) {
    // OpenAI Responses: input_tokens includes cached ones.
    const cached = n((usage.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens);
    return { model, inputTokens: Math.max(0, n(usage.input_tokens) - cached), outputTokens: n(usage.output_tokens), cachedInputTokens: cached, cacheWriteTokens: 0 };
  }
  return null;
}

export function costMicroUsd(usage: TokenUsage, price: ModelPrice): number {
  return micro(usage.inputTokens, price.inputPerMTokUsd)
    + micro(usage.outputTokens, price.outputPerMTokUsd)
    + micro(usage.cachedInputTokens, price.cachedInputPerMTokUsd ?? price.inputPerMTokUsd)
    + micro(usage.cacheWriteTokens, price.cacheWritePerMTokUsd ?? price.inputPerMTokUsd * 1.25);
}

/**
 * Watches a server-sent event stream for usage without changing it. Handles
 * OpenAI's final usage chunk, the Responses API's `response.completed`, and
 * Anthropic's `message_start` (input) plus `message_delta` (output so far).
 */
export class StreamUsageCollector {
  private pending = "";
  private decoder = new TextDecoder();
  private usage: TokenUsage | null = null;

  push(chunk: Uint8Array) {
    this.pending += this.decoder.decode(chunk, { stream: true });
    // Guard memory: a line longer than 1 MB is not something we need to read.
    if (this.pending.length > 1_048_576) this.pending = this.pending.slice(-65_536);
    let nl: number;
    while ((nl = this.pending.indexOf("\n")) >= 0) {
      const line = this.pending.slice(0, nl).replace(/\r$/, "");
      this.pending = this.pending.slice(nl + 1);
      if (line.startsWith("data:")) this.line(line.slice(5).trim());
    }
  }

  private line(data: string) {
    if (!data || data === "[DONE]" || data[0] !== "{") return;
    let json: Record<string, unknown>;
    try { json = JSON.parse(data) as Record<string, unknown>; } catch { return; }
    if (json.type === "message_start" && json.message && typeof json.message === "object") {
      const u = usageFromJson(json.message);
      if (u) this.usage = u;
      return;
    }
    if (json.type === "message_delta" && json.usage && typeof json.usage === "object") {
      // Anthropic's delta carries the cumulative output count (and on newer APIs, input too).
      const d = json.usage as Record<string, unknown>;
      const base = this.usage ?? { model: null, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
      this.usage = {
        ...base,
        outputTokens: n(d.output_tokens),
        inputTokens: "input_tokens" in d ? n(d.input_tokens) : base.inputTokens,
        cachedInputTokens: "cache_read_input_tokens" in d ? n(d.cache_read_input_tokens) : base.cachedInputTokens,
        cacheWriteTokens: "cache_creation_input_tokens" in d ? n(d.cache_creation_input_tokens) : base.cacheWriteTokens,
      };
      return;
    }
    const u = usageFromJson(json);
    if (u) this.usage = { ...u, model: u.model ?? this.usage?.model ?? null };
  }

  result(): TokenUsage | null {
    if (this.pending.startsWith("data:")) this.line(this.pending.slice(5).trim());
    this.pending = "";
    return this.usage;
  }
}

/**
 * What to charge once the call is over, in micro-USD.
 * - usage reported and the model priced: its real cost;
 * - the provider refused the call (status ≥ 400) without usage: nothing;
 * - otherwise (no usage, or an unpriced model): the full reservation, so the
 *   cap stays a hard limit even when the cost can't be read.
 */
export function settleAmount(params: {
  usage: TokenUsage | null; requestModel: string | null; status: number; holdMicro: number; overrides?: PriceOverride[];
}): { chargeMicro: number; metered: boolean } {
  const { usage, status, holdMicro } = params;
  if (usage) {
    const price = findPrice(usage.model ?? params.requestModel, params.overrides) ?? findPrice(params.requestModel, params.overrides);
    if (price) return { chargeMicro: costMicroUsd(usage, price), metered: true };
    return { chargeMicro: holdMicro, metered: false };
  }
  if (status >= 400) return { chargeMicro: 0, metered: true };
  return { chargeMicro: holdMicro, metered: false };
}
