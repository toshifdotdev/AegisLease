import { describe, expect, it } from "vitest";
import { credentialPatterns, ResponseScrubber } from "../src/modules/proxy/proxy-redaction";

const secret = "fixture-only-π";
const prefix = "Bearer ";
const marker = "[redacted by AegisLease]";

describe("proxy credential scrubbing", () => {
  for (const value of [secret, prefix + secret, ...[secret, prefix + secret].map((s) => Buffer.from(s).toString("base64"))]) {
    it("removes the complete representation across every byte boundary", () => {
      const message = Buffer.from(value + value);
      for (let split = 0; split <= message.length; split++) {
        const scrubber = new ResponseScrubber(credentialPatterns(secret, prefix));
        const bytes = Buffer.concat([scrubber.push(message.subarray(0, split)), scrubber.push(message.subarray(split), true)]);
        expect(bytes.toString()).toBe(marker.repeat(2));
        expect(scrubber.matched).toBe(true);
      }
    });
  }
  it("preserves binary data and flushes an unfinished prefix", () => {
    const input = Buffer.from([0xff, 0, 0x42, 0x65]);
    const s = new ResponseScrubber(credentialPatterns(secret, prefix));
    expect(Buffer.concat([s.push(input), s.push(Buffer.alloc(0), true)])).toEqual(input);
    expect(s.matched).toBe(false);
  });
  it("leaves text alone when a value is too short to scrub safely", () => {
    const patterns = credentialPatterns("abc", "");
    expect(patterns).toEqual([]);
    const s = new ResponseScrubber(patterns);
    expect(s.push(Buffer.from("abc abc"), true).toString()).toBe("abc abc");
    expect(s.matched).toBe(false);
  });
});
