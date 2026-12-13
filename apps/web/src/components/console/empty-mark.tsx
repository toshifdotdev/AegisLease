import { Bell, ClipboardCheck, Database, GitCompare, KeyRound, Radio, Webhook } from "lucide-react";

const icons = { leases: Database, reviews: ClipboardCheck, tokens: KeyRound, drift: GitCompare, proxy: Radio, webhook: Webhook, canary: Bell };

/** A quiet end to the row grid. The accompanying text describes the actual state. */
export function EmptyMark({ kind }: { kind: keyof typeof icons }) {
  const Icon = icons[kind];
  return (
    <span aria-hidden="true" className="relative mx-auto mb-3 grid h-14 w-36 place-items-center">
      <svg className="absolute inset-0 text-[#3d414b]" viewBox="0 0 144 56" fill="none" stroke="currentColor">
        <path d="M0 28h144M16 16h18l12 12m52 0 12 12h18" strokeDasharray="3 3" />
        <circle cx="16" cy="16" r="2" fill="currentColor" />
        <circle cx="128" cy="40" r="2" fill="currentColor" />
        <circle cx="72" cy="28" r="26" strokeDasharray="1 4" />
        <circle cx="72" cy="28" r="20" fill="#191b20" />
      </svg>
      <Icon className="relative h-5 w-5 text-[#adb5c4]" strokeWidth={1.6} />
    </span>
  );
}
