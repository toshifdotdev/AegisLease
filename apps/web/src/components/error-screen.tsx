import Link from "next/link";
import { AegisLogoMark } from "@/components/aegis-logos";

type Action = { label: string; href?: string; onClick?: () => void; primary?: boolean };

const button = "inline-flex flex-1 items-center justify-center rounded-xl py-2.5 text-xs font-semibold transition";
const styles = {
  primary: `${button} bg-white text-neutral-950 hover:bg-neutral-200`,
  secondary: `${button} border border-white/15 bg-white/4 text-white hover:bg-white/8`,
};

/** A full-page error for the public site: what happened, and where to go next. */
export function ErrorScreen({ code, title, message, actions, reference }: {
  code: string; title: string; message: string; actions: Action[]; reference?: string;
}) {
  return (
    <main className="film-grain flex min-h-screen flex-col items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 inline-flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/4">
            <AegisLogoMark className="h-5 w-5" />
          </span>
          <span className="text-sm font-semibold text-white">AegisLease</span>
        </Link>
        <div className="specular-card rounded-2xl border border-white/11 bg-[#08080b] p-7 sm:p-8">
          <p className="font-mono text-xs text-neutral-400">{code}</p>
          <h1 className="mt-2 text-xl font-semibold text-white">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-400">{message}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            {actions.map((a) => {
              const className = a.primary ? styles.primary : styles.secondary;
              return a.href
                ? <Link key={a.label} href={a.href} className={className}>{a.label}</Link>
                : <button key={a.label} type="button" onClick={a.onClick} className={className}>{a.label}</button>;
            })}
          </div>
          {reference && <p className="mt-5 font-mono text-[11px] text-neutral-500">Reference {reference}</p>}
        </div>
      </div>
    </main>
  );
}
