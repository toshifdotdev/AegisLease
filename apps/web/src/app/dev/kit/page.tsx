"use client";

// Internal design kit: renders the console tokens and the HeroUI components the
// console will be built from. Exists so Phase 0 can prove HeroUI v3 works on
// Next 16 + React 19, and as a reference while building Phase 1.
// Returns 404 unless the build sets NEXT_PUBLIC_DEV_KIT=1 (only the visual
// test build does).
import { notFound } from "next/navigation";
import { useState } from "react";
import { Button, Chip, Kbd, Switch, Tooltip } from "@heroui/react";
import { AegisLogoMark } from "@/components/aegis-logos";
import { KillSwitchMark } from "@/components/brand/kill-switch-mark";

const SWATCHES: Array<[string, string]> = [
  ["Teal", "bg-brand-teal"],
  ["Blue", "bg-brand-blue"],
  ["Indigo", "bg-brand-indigo"],
  ["Amber · time running out", "bg-brand-amber"],
  ["Production", "bg-env-prod"],
  ["Staging", "bg-env-staging"],
  ["Development", "bg-env-dev"],
];

export default function DevKitPage() {
  const [autoRevoke, setAutoRevoke] = useState(true);
  if (process.env.NEXT_PUBLIC_DEV_KIT !== "1") notFound();

  return (
    <main className="min-h-screen bg-console px-10 py-10 font-console text-[13px] leading-5 text-console-ink">
      <header className="flex items-center gap-3">
        <AegisLogoMark className="h-6 w-6" />
        <h1 className="text-xl font-semibold tracking-tight">Console kit</h1>
        <span className="text-console-ink-3">Phase 0 · tokens and HeroUI v3</span>
      </header>

      <section aria-labelledby="palette" className="mt-8">
        <h2 id="palette" className="mb-3 font-medium text-console-ink-2">Palette</h2>
        <div className="flex flex-wrap gap-3">
          {SWATCHES.map(([label, cls]) => (
            <div key={label} className="w-40 rounded-lg border border-console-line bg-console-panel p-3">
              <div className={`h-8 rounded-md ${cls}`} />
              <div className="mt-2 text-console-ink-2">{label}</div>
            </div>
          ))}
          <div className="w-40 rounded-lg border border-console-line bg-console-panel p-3">
            <div className="h-8 rounded-md" style={{ background: "var(--al-brand-gradient)" }} />
            <div className="mt-2 text-console-ink-2">Brand gradient · selected</div>
          </div>
        </div>
      </section>

      <section aria-labelledby="controls" className="mt-8">
        <h2 id="controls" className="mb-3 font-medium text-console-ink-2">Controls</h2>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm">Request access</Button>
          <Button variant="secondary" size="sm">Grant access</Button>
          <Button variant="ghost" size="sm">Cancel</Button>
          <Tooltip delay={0}>
            <Button variant="danger" size="sm" isIconOnly aria-label="Kill switch" className="group">
              <KillSwitchMark className="h-4 w-4" />
            </Button>
            <Tooltip.Content>Kill switch · revoke all access</Tooltip.Content>
          </Tooltip>
          <Kbd>⌘K</Kbd>
          <Switch isSelected={autoRevoke} onChange={setAutoRevoke} size="sm" className="flex-row items-center gap-2">
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
            <Switch.Content>Auto-revoke on canary trip</Switch.Content>
          </Switch>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Chip size="sm" variant="soft" color="accent">Read only</Chip>
          <Chip size="sm" variant="soft" color="warning">Expiring in 2m</Chip>
          <Chip size="sm" variant="soft" color="danger">Canary tripped</Chip>
          <Chip size="sm" variant="soft" color="success">Audit log verified</Chip>
        </div>
      </section>

      <section aria-labelledby="kill" className="mt-8">
        <h2 id="kill" className="mb-3 font-medium text-console-ink-2">Kill switch mark</h2>
        <div className="flex items-end gap-6 text-[#f4656b]">
          <KillSwitchMark className="h-4 w-4" />
          <KillSwitchMark className="h-7 w-7" shards />
          <KillSwitchMark className="h-12 w-12" shards />
          <button type="button" className="group rounded-xl border border-[#f4656b]/30 p-3" aria-label="Hover to see the halves part">
            <KillSwitchMark className="h-12 w-12" shards />
          </button>
        </div>
      </section>

      <section aria-labelledby="type" className="mt-8">
        <h2 id="type" className="mb-3 font-medium text-console-ink-2">Type</h2>
        <p className="text-base">Instrument Sans · 9 live grants across 4 databases</p>
        <p className="mt-1 font-console-mono text-xs text-console-ink-2">Geist Mono · payments-prod-replica · lease_c2d8f1</p>
      </section>
    </main>
  );
}
