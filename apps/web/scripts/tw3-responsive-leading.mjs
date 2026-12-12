// One-off Tailwind 3 → 4 compatibility fix.
//
// In Tailwind 3, a responsive font size such as `sm:text-sm` also reset the
// line height at that breakpoint, overriding a base `leading-*` class. Tailwind
// 4 keeps the `leading-*` value instead, so those elements grew taller. This
// adds the line height Tailwind 3 produced (e.g. `sm:leading-5`) wherever a
// class list has a base `leading-*`, a responsive `text-<size>`, and no
// responsive `leading-*` for that breakpoint. Run once: node scripts/tw3-responsive-leading.mjs
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const V3_LINE_HEIGHT = { xs: "leading-4", sm: "leading-5", base: "leading-6", lg: "leading-7", xl: "leading-7", "2xl": "leading-8", "3xl": "leading-9", "4xl": "leading-10", "5xl": "leading-none", "6xl": "leading-none", "7xl": "leading-none", "8xl": "leading-none", "9xl": "leading-none" };
const BPS = ["sm", "md", "lg", "xl", "2xl"];

const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
let edits = 0;
for (const file of walk(new URL("../src", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")).filter((f) => /\.(tsx|ts)$/.test(f))) {
  const src = readFileSync(file, "utf8");
  // Class lists inside "..." or `...` that contain a base leading-* class.
  const out = src.replace(/(["`])([^"`\n]*\bleading-[\w.[\]-]+[^"`\n]*)\1/g, (whole, q, list) => {
    const classes = list.split(/\s+/);
    if (!classes.some((c) => /^leading-/.test(c))) return whole;
    const add = [];
    for (const bp of BPS) {
      const size = classes.map((c) => c.match(new RegExp(`^${bp}:text-(${Object.keys(V3_LINE_HEIGHT).join("|")})$`))).find(Boolean)?.[1];
      if (size && !classes.some((c) => c.startsWith(`${bp}:leading-`))) add.push(`${bp}:${V3_LINE_HEIGHT[size]}`);
    }
    if (!add.length) return whole;
    edits += add.length;
    console.log(`${file.split(/[\\/]src[\\/]/)[1]}: + ${add.join(" ")}`);
    return `${q}${list} ${add.join(" ")}${q}`;
  });
  if (out !== src) writeFileSync(file, out);
}
console.log(`${edits} classes added`);
