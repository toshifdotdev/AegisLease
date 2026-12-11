const replacement = Buffer.from("[redacted by AegisLease]");

/** Shorter values would match ordinary response text, so they aren't scrubbed. */
export const MIN_PATTERN_BYTES = 8;

export function credentialPatterns(secret: string, prefix: string) {
  const values = new Set<string>();
  if (secret) {
    for (const value of [secret, prefix + secret]) {
      values.add(value);
      values.add(Buffer.from(value).toString("base64"));
    }
  }
  return [...values]
    .map((value) => Buffer.from(value))
    .filter((pattern) => pattern.length >= MIN_PATTERN_BYTES)
    .sort((a, b) => b.length - a.length);
}

/** Each body has its own carry. Headers are independent, complete messages. */
export class ResponseScrubber {
  private carry = Buffer.alloc(0);
  matched = false;

  constructor(private readonly patterns: Buffer[]) {}

  push(chunk: Uint8Array, final = false): Buffer {
    const data = this.carry.length
      ? Buffer.concat([this.carry, chunk])
      : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (final && !this.patterns.some((pattern) => data.includes(pattern))) {
      this.carry = Buffer.alloc(0);
      return data;
    }
    const parts: Buffer[] = [];
    let start = 0;
    let pos = 0;
    while (pos < data.length) {
      const remaining = data.subarray(pos);
      let match: Buffer | undefined;
      let incomplete = false;
      for (const pattern of this.patterns) {
        if (pattern[0] !== data[pos]) continue;
        if (remaining.length < pattern.length) {
          if (!final && pattern.subarray(0, remaining.length).equals(remaining)) {
            incomplete = true;
            break;
          }
        } else if (remaining.subarray(0, pattern.length).equals(pattern)) {
          match = pattern;
          break;
        }
      }
      if (incomplete) break;
      if (match) {
        parts.push(data.subarray(start, pos), replacement);
        this.matched = true;
        pos += match.length;
        start = pos;
      } else {
        pos++;
      }
    }
    parts.push(data.subarray(start, pos));
    this.carry = Buffer.from(data.subarray(pos));
    return Buffer.concat(parts);
  }
}
