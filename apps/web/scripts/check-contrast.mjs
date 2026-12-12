import { readFileSync } from "node:fs";

const theme = readFileSync(new URL("../src/styles/console-theme.css", import.meta.url), "utf8");
const tokens = Object.fromEntries([...theme.matchAll(/--([\w-]+):\s*(#[\da-f]{6});/gi)].map(m => [m[1], m[2]]));

function luminance(name) {
  if (!tokens[name]) throw new Error(`Missing six-digit colour token --${name}`);
  const [r, g, b] = tokens[name].slice(1).match(/../g).map(hex => {
    const c = parseInt(hex, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

let pairs = 0;
function check(text, bg) {
  const a = luminance(text), b = luminance(bg);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  pairs++;
  if (ratio < 4.5) {
    console.error(`--${text} on --${bg} is ${ratio.toFixed(3)}:1 (requires 4.5:1)`);
    process.exitCode = 1;
  }
}

for (const bg of ["bg", "sidebar", "surface", "panel", "raised", "field"]) {
  for (const text of ["ink", "ink-2", "ink-3", "accent", "accent-hover", "red", "green", "amber", "env-prod", "env-dev", "env-staging"]) {
    check("al-" + text, "al-" + bg);
  }
}
for (const bg of ["al-accent-fill", "al-accent-fill-hover"]) check("accent-foreground", bg);
for (const bg of ["al-danger-fill", "al-danger-fill-hover"]) check("danger-foreground", bg);
check("success-foreground", "al-green");
check("warning-foreground", "al-amber");
console.log(`Checked ${pairs} WCAG AA text pairs.`);
