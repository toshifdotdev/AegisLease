import { describe, expect, it } from "vitest";
import {
  costMicroUsd,
  findPrice,
  planCall,
  settleAmount,
  StreamUsageCollector,
  usageFromJson,
  worstCaseMicroUsd,
} from "../src/modules/proxy/proxy-metering";
import { spendSettings } from "../src/modules/proxy/proxy.service";

// Pure unit tests: no database, Redis or network.
const body = (o: unknown) => Buffer.from(JSON.stringify(o));
const enc = (s: string) => new TextEncoder().encode(s);

describe("model prices", () => {
  it("matches exact names and dated snapshots, never a different variant", () => {
    expect(findPrice("gpt-4o-2024-08-06")?.inputPerMTokUsd).toBe(2.5);
    expect(findPrice("gpt-4o-mini")?.inputPerMTokUsd).toBe(0.15);
    expect(findPrice("claude-sonnet-4-5-20250929")?.outputPerMTokUsd).toBe(15);
    expect(findPrice("claude-3-5-haiku-latest")?.inputPerMTokUsd).toBe(0.8);
    expect(findPrice("gpt-5-pro")).toBeNull();
    expect(findPrice("my-finetune")).toBeNull();
  });

  it("lets a lease add or replace prices", () => {
    const overrides = [{ model: "gpt-4o", inputPerMTokUsd: 1, outputPerMTokUsd: 2 }, { model: "acme-large", inputPerMTokUsd: 3, outputPerMTokUsd: 6 }];
    expect(findPrice("gpt-4o", overrides)?.inputPerMTokUsd).toBe(1);
    expect(findPrice("acme-large-2026-01-01", overrides)?.outputPerMTokUsd).toBe(6);
  });
});

describe("the most a call can cost", () => {
  it("bounds input by bytes and output by the request's limit", () => {
    const b = body({ model: "gpt-4o-mini", max_tokens: 1000, messages: [{ role: "user", content: "hi" }] });
    const plan = planCall(b, "/v1/chat/completions");
    expect(plan).toMatchObject({ model: "gpt-4o-mini", maxOutputTokens: 1000, inputTokenBound: b.length });
    // Input at the cache-write rate (1.25 × 0.15) per byte, output at 0.60.
    expect(worstCaseMicroUsd(plan)).toBe(Math.ceil(b.length * 0.1875) + 600);
  });

  it("can't bound a call with no output limit or an unknown model", () => {
    expect(worstCaseMicroUsd(planCall(body({ model: "gpt-4o" }), "/v1/chat/completions"))).toBeNull();
    expect(worstCaseMicroUsd(planCall(body({ model: "acme", max_tokens: 10 }), "/v1/chat/completions"))).toBeNull();
    expect(worstCaseMicroUsd(planCall(Buffer.from("not json"), "/v1/x"))).toBeNull();
  });

  it("asks OpenAI streams for their usage chunk, and leaves caller options alone", () => {
    const added = planCall(body({ model: "gpt-4o", stream: true }), "/v1/chat/completions");
    expect(added.streamUsageAdded).toBe(true);
    expect(JSON.parse(added.body!.toString())).toMatchObject({ stream_options: { include_usage: true } });
    expect(planCall(body({ model: "gpt-4o", stream: true, stream_options: { include_usage: false } }), "/v1/chat/completions").streamUsageAdded).toBe(false);
    expect(planCall(body({ model: "claude-sonnet-4-5", stream: true }), "/v1/messages").streamUsageAdded).toBe(false);
  });
});

describe("what a call cost", () => {
  it("reads OpenAI chat usage, separating cached input", () => {
    const u = usageFromJson({ model: "gpt-4o-2024-08-06", usage: { prompt_tokens: 1200, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 1000 } } });
    expect(u).toEqual({ model: "gpt-4o-2024-08-06", inputTokens: 200, outputTokens: 300, cachedInputTokens: 1000, cacheWriteTokens: 0 });
    // 200 × 2.5 + 300 × 10 + 1000 × 1.25 micro-USD
    expect(costMicroUsd(u!, findPrice(u!.model)!)).toBe(500 + 3000 + 1250);
  });

  it("reads Anthropic and Responses API usage", () => {
    expect(usageFromJson({ type: "message", model: "claude-haiku-4-5", usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 } }))
      .toEqual({ model: "claude-haiku-4-5", inputTokens: 10, outputTokens: 20, cachedInputTokens: 5, cacheWriteTokens: 7 });
    expect(usageFromJson({ object: "response", model: "gpt-4.1", usage: { input_tokens: 50, output_tokens: 9, input_tokens_details: { cached_tokens: 20 } } }))
      .toMatchObject({ inputTokens: 30, outputTokens: 9, cachedInputTokens: 20 });
    expect(usageFromJson({ ok: true })).toBeNull();
  });

  it("follows OpenAI and Anthropic streams, even when a line is split across chunks", () => {
    const openai = new StreamUsageCollector();
    const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"model":"gpt-4o-mini","choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\ndata: [DONE]\n\n';
    openai.push(enc(sse.slice(0, 70)));
    openai.push(enc(sse.slice(70)));
    expect(openai.result()).toMatchObject({ model: "gpt-4o-mini", inputTokens: 11, outputTokens: 7 });

    const anthropic = new StreamUsageCollector();
    anthropic.push(enc('event: message_start\ndata: {"type":"message_start","message":{"type":"message","model":"claude-sonnet-4-5","usage":{"input_tokens":25,"output_tokens":1}}}\n\n'));
    anthropic.push(enc('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":42}}\n\n'));
    expect(anthropic.result()).toMatchObject({ model: "claude-sonnet-4-5", inputTokens: 25, outputTokens: 42 });

    const responses = new StreamUsageCollector();
    responses.push(enc('data: {"type":"response.completed","response":{"model":"gpt-4.1","usage":{"input_tokens":5,"output_tokens":3}}}\n'));
    expect(responses.result()).toMatchObject({ inputTokens: 5, outputTokens: 3 });
  });

  it("charges real cost, nothing for a refused call, and the full hold when the cost can't be read", () => {
    const usage = { model: "gpt-4o-mini", inputTokens: 100, outputTokens: 100, cachedInputTokens: 0, cacheWriteTokens: 0 };
    expect(settleAmount({ usage, requestModel: "gpt-4o-mini", status: 200, holdMicro: 5000 })).toEqual({ chargeMicro: 15 + 60, metered: true });
    expect(settleAmount({ usage: null, requestModel: "gpt-4o", status: 429, holdMicro: 5000 })).toEqual({ chargeMicro: 0, metered: true });
    expect(settleAmount({ usage: null, requestModel: "gpt-4o", status: 200, holdMicro: 5000 })).toEqual({ chargeMicro: 5000, metered: false });
    expect(settleAmount({ usage: { ...usage, model: "acme" }, requestModel: "acme", status: 200, holdMicro: 5000 })).toEqual({ chargeMicro: 5000, metered: false });
  });
});

describe("lease spend settings", () => {
  it("meters tokens by default with a $1 per-call limit, or a fixed price per request", () => {
    expect(spendSettings({ spendCapUsd: 20 })).toEqual({ meter: "tokens", capMicro: 20_000_000, costPerRequestMicro: 0, maxCallMicro: 1_000_000 });
    expect(spendSettings({ spendCapUsd: 0.5 }).maxCallMicro).toBe(500_000);
    expect(spendSettings({ spendCapUsd: 20, maxCostPerCallUsd: 3 }).maxCallMicro).toBe(3_000_000);
    expect(spendSettings({ spendCapUsd: 1, costPerRequestUsd: 0.01 })).toMatchObject({ meter: "requests", costPerRequestMicro: 10_000, maxCallMicro: 0 });
    expect(spendSettings({})).toMatchObject({ meter: "tokens", capMicro: 0, maxCallMicro: 0 });
  });
});
