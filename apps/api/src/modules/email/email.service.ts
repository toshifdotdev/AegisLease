import { env } from "../../config/env";

/**
 * Transactional email delivery via the Resend REST API (plain fetch — no SDK
 * dependency). When RESEND_API_KEY is not configured the module runs in dev
 * mode: emails are printed to the server log instead of being sent, which
 * keeps local development and CI usable without a mail provider.
 */

const RESEND_API_URL = "https://api.resend.com/emails";

export function isEmailDeliveryConfigured(): boolean {
  return env.RESEND_API_KEY.length > 0;
}

interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

async function deliverEmail(email: OutgoingEmail): Promise<void> {
  if (!isEmailDeliveryConfigured()) {
    // Dev mode — surface the full content so links are copy-pasteable locally.
    console.log(
      `[AegisLease Email → dev mode] To: ${email.to} | Subject: ${email.subject}\n${email.text}`
    );
    return;
  }

  try {
    const response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.error(
        `[AegisLease Email] Resend delivery failed (${response.status}) to ${email.to}: ${body}`
      );
    }
  } catch (err) {
    // Never let email delivery failures break the caller's transaction —
    // account creation / password changes are already committed at this point.
    console.error("[AegisLease Email] Delivery error", err);
  }
}

function layout(title: string, bodyLines: string[]): { text: string; html: string } {
  const text = bodyLines.join("\n\n");
  const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;color:#111">
  <h2 style="font-size:18px;margin:24px 0 12px">${title}</h2>
  ${bodyLines
    .slice(0, -1)
    .map((line) => `<p style="font-size:14px;line-height:1.6;margin:0 0 12px">${line}</p>`)
    .join("")}
  <p style="font-size:14px;line-height:1.6;margin:16px 0 24px">
    <a href="${bodyLines[bodyLines.length - 1]}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${title.includes("reset") ? "Reset password" : title.includes("invited") ? "Join the workspace" : "Verify email"}</a>
  </p>
  <p style="font-size:12px;color:#888;margin:0">${bodyLines[bodyLines.length - 1]}</p>
</div>`;
  return { text, html };
}

export function sendEmailVerificationEmail(to: string, name: string, verifyUrl: string): void {
  const { text, html } = layout("Verify your AegisLease email", [
    `Hi ${name},`,
    "Confirm this address to activate logins for your AegisLease account. The link expires in 24 hours.",
    `If you did not sign up, you can safely ignore this email.`,
    verifyUrl,
  ]);
  void deliverEmail({ to, subject: "Verify your AegisLease email", text, html });
}

export function sendPasswordResetEmail(to: string, resetUrl: string): void {
  const { text, html } = layout("Reset your AegisLease password", [
    "We received a request to reset the password for this account.",
    "This link is single-use and expires in 15 minutes. All active sessions will be signed out when the password changes.",
    `If you did not request this, ignore this email — your password stays unchanged.`,
    resetUrl,
  ]);
  void deliverEmail({ to, subject: "Reset your AegisLease password", text, html });
}

const CRITICAL_ALERT_STYLES = {
  background: "#7f1d1d",
  heading: "Critical security event",
};

export function sendCriticalAlertEmail(
  to: string,
  orgName: string,
  action: string,
  details: Record<string, unknown>
): void {
  const detailLines = Object.entries(details)
    .slice(0, 8)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join("\n");
  const { text, html } = layout("Critical security event on AegisLease", [
    `A CRITICAL event occurred in the "${orgName}" workspace on AegisLease.`,
    `Event: ${action}`,
    detailLines,
    "Investigate immediately via the dashboard audit tab. Repeated alerts for the same event are suppressed for 5 minutes.",
    `Event: ${action} — details above`,
  ]);
  void deliverEmail({
    to,
    subject: `[CRITICAL] ${action} — ${orgName} on AegisLease`,
    text,
    html: html.replace(CRITICAL_ALERT_STYLES.heading, CRITICAL_ALERT_STYLES.heading).replace(
      'style="display:inline-block;background:#111;',
      `style="display:inline-block;background:${CRITICAL_ALERT_STYLES.background};`
    ),
  });
}

export function sendOrgInviteEmail(
  to: string,
  orgName: string,
  inviterName: string,
  role: string,
  inviteUrl: string
): void {
  const { text, html } = layout(`You've been invited to ${orgName}`, [
    `${inviterName} invited you to join the "${orgName}" workspace on AegisLease as ${role}.`,
    "Create your account (or log in with this email) to accept the invite. Invites expire after 7 days.",
    `— ${inviterName} via AegisLease`,
    inviteUrl,
  ]);
  void deliverEmail({
    to,
    subject: `${inviterName} invited you to ${orgName} on AegisLease`,
    text,
    html,
  });
}
