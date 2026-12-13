import { ArrowUpRight, BookOpen, House, LayoutDashboard, RotateCw } from "lucide-react";
import { Illustration } from "./illustration";
import styles from "./recovery.module.css";

export type ErrorProps = {
  error: unknown;
  retry: () => void;
};

type RecoveryProps = {
  title: string;
  children: string;
} & (
  | { kind: "missing"; error?: never; retry?: never }
  | ({ kind: "page" | "app" | "console" } & ErrorProps)
);

const labels = {
  missing: "Error 404",
  page: "Page error",
  app: "Application error",
  console: "Console error",
};

// Only expose the support reference, never the underlying exception or request.
function referenceFor(error: unknown) {
  if (error && typeof error === "object" && "digest" in error && typeof error.digest === "string") {
    return error.digest;
  }
}

export function Recovery({ kind, title, children, error, retry }: RecoveryProps) {
  const embedded = kind === "console";
  const missing = kind === "missing";
  const reference = referenceFor(error);
  const Container = embedded ? "section" : "main";

  return (
    <Container className={embedded ? styles.embedded : styles.page} aria-labelledby="recovery-title">
      {!embedded && (
        <div className={styles.masthead}>
          <a href="/" className={styles.brand}>
            <img src="/icon.svg" width="30" height="30" alt="" />
            AegisLease
          </a>
          {missing ? (
            <a href="/docs" className={styles.shortcut}>
              <BookOpen /> Docs
            </a>
          ) : (
            <a href="/dashboard" className={styles.shortcut}>
              Go to the console <ArrowUpRight />
            </a>
          )}
        </div>
      )}
      <div className={styles.scene}>
        <div className={styles.art} aria-hidden="true">
          <Illustration kind={kind} />
        </div>
        <div className={styles.copy}>
          <div role={missing ? undefined : "alert"}>
            <p className={styles.label}>{labels[kind]}</p>
            <h1 id="recovery-title" className={styles.title}>{title}</h1>
            <p className={styles.detail}>{children}</p>
          </div>
          <div className={styles.actions}>
            {retry ? (
              <button type="button" onClick={() => retry()}><RotateCw /> Try again</button>
            ) : (
              <a href="/dashboard"><LayoutDashboard /> Go to the console</a>
            )}
            {embedded && <a href="/dashboard"><LayoutDashboard /> Overview</a>}
            <a href="/"><House /> Home</a>
          </div>
          {reference && (
            <p className={styles.reference}>Reference <code>{reference}</code></p>
          )}
        </div>
      </div>
    </Container>
  );
}
