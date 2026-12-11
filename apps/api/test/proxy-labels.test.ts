import { ProxyLabelsSchema } from "@aegislease/shared";
import { expect, it } from "vitest";

it("accepts 20 distinct labels, trims surrounding whitespace and preserves order and case", () => {
  const labels = [" ticket=OPS-12 ", "run=nightly", ...Array.from({ length: 18 }, (_, i) => `task_${i}=qa.1`)];
  expect(ProxyLabelsSchema.parse(labels)).toEqual(labels.map((label) => label.trim()));
  expect(ProxyLabelsSchema.safeParse([...labels, "extra=label"]).success).toBe(false);
});

it.each([
  ["missing separator", ["run"]],
  ["missing value", ["run="]],
  ["missing key", ["=nightly"]],
  ["additional separator", ["run=a=b"]],
  ["embedded newline", ["run=a\nb"]],
  ["non-ASCII letters", ["run=mañana"]],
  ["key longer than 32", [`${"k".repeat(33)}=nightly`]],
  ["value longer than 64", [`run=${"x".repeat(65)}`]],
  ["duplicate keys", ["run=nightly", "run=weekly"]],
  ["keys that differ only in case", ["run=nightly", "Run=weekly"]],
])("rejects %s", (_reason, labels) => {
  expect(ProxyLabelsSchema.safeParse(labels).success).toBe(false);
});

it("accepts values at their length limits and an empty list", () => {
  const maxLength = `${"k".repeat(32)}=${"x".repeat(64)}`;
  expect(ProxyLabelsSchema.parse([maxLength])).toEqual([maxLength]);
  expect(ProxyLabelsSchema.parse([])).toEqual([]);
});
