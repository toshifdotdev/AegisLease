import { env } from "../../config/env";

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function deliverEmail(email: OutgoingEmail): Promise<void> {
  if (!isEmailDeliveryConfigured()) {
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
    console.error("[AegisLease Email] Delivery error", err);
  }
}

function layout(params: {
  title: string;
  paragraphs: string[];
  ctaLabel: string;
  ctaUrl: string;
  ctaBackground?: string;
}): { text: string; html: string } {
  const text = [...params.paragraphs, params.ctaUrl].join("\n\n");
  const bg = params.ctaBackground ?? "#111";
  const safeUrl = escapeHtml(params.ctaUrl);
  const html = `
<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;color:#111">
  <h2 style="font-size:18px;margin:24px 0 12px">${escapeHtml(params.title)}</h2>
  ${params.paragraphs
    .map(
      (line) =>
        `<p style="font-size:14px;line-height:1.6;margin:0 0 12px;white-space:pre-line">${escapeHtml(
          line
        )}</p>`
    )
    .join("")}
  <p style="font-size:14px;line-height:1.6;margin:16px 0 24px">
    <a href="${safeUrl}" style="display:inline-block;background:${bg};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escapeHtml(
      params.ctaLabel
    )}</a>
  </p>
  <p style="font-size:12px;color:#888;margin:0">${safeUrl}</p>
</div>`;
  return { text, html };
}

export function sendEmailVerificationEmail(
  to: string,
  name: string,
  verifyUrl: string
): void {
  const { text, html } = layout({
    title: "Verify your AegisLease email",
    paragraphs: [
      `Hi ${name},`,
      "Confirm this address to activate logins for your AegisLease account. The link expires in 24 hours.",
      "If you did not sign up, you can safely ignore this email.",
    ],
    ctaLabel: "Verify email",
    ctaUrl: verifyUrl,
  });
  void deliverEmail({ to, subject: "Verify your AegisLease email", text, html });
}

export function sendPasswordResetEmail(to: string, resetUrl: string): void {
  const { text, html } = layout({
    title: "Reset your AegisLease password",
    paragraphs: [
      "We received a request to reset the password for this account.",
      "This link is single-use and expires in 15 minutes. All active sessions will be signed out when the password changes.",
      "If you did not request this, ignore this email — your password stays unchanged.",
    ],
    ctaLabel: "Reset password",
    ctaUrl: resetUrl,
  });
  void deliverEmail({ to, subject: "Reset your AegisLease password", text, html });
}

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
  const { text, html } = layout({
    title: "Critical security event on AegisLease",
    paragraphs: [
      `A CRITICAL event occurred in the "${orgName}" workspace on AegisLease.`,
      `Event: ${action}`,
      detailLines,
      "Investigate immediately via the dashboard audit tab. Repeated alerts for the same event are suppressed for 5 minutes.",
    ],
    ctaLabel: "Open Audit Dashboard",
    ctaUrl: `${env.APP_BASE_URL}/dashboard`,
    ctaBackground: "#7f1d1d",
  });
  void deliverEmail({
    to,
    subject: `[CRITICAL] ${action} — ${orgName} on AegisLease`,
    text,
    html,
  });
}

export function sendOrgInviteEmail(
  to: string,
  orgName: string,
  inviterName: string,
  role: string,
  inviteUrl: string
): void {
  const { text, html } = layout({
    title: `You've been invited to ${orgName}`,
    paragraphs: [
      `${inviterName} invited you to join the "${orgName}" workspace on AegisLease as ${role}.`,
      "Create your account (or log in with this email) to accept the invite. Invites expire after 7 days.",
      `— ${inviterName} via AegisLease`,
    ],
    ctaLabel: "Join the workspace",
    ctaUrl: inviteUrl,
  });
  void deliverEmail({
    to,
    subject: `${inviterName} invited you to ${orgName} on AegisLease`,
    text,
    html,
  });
}

/** Tells a workspace owner that a refund was asked for, and the subscription ended if it was. */
export function sendRefundRequestedEmail(
  to: string,
  orgName: string,
  amountLabel: string,
  subscriptionCancelled: boolean
): void {
  const { text, html } = layout({
    title: "Your AegisLease refund",
    paragraphs: [
      subscriptionCancelled
        ? `We have cancelled the subscription for the "${orgName}" workspace and asked for a refund of ${amountLabel}. The workspace is now on the free Spark plan, and nothing in it was deleted.`
        : `We have asked for a refund of ${amountLabel} for the "${orgName}" workspace. Your subscription continues as before.`,
      "Dodo Payments, who processed your payment, sends you a receipt as soon as the refund is made. The money then takes 5 to 10 business days to reach your card or bank.",
      "If you have a question, reply to this email or write to the support address on our contact page.",
    ],
    ctaLabel: "Open billing",
    ctaUrl: `${env.APP_BASE_URL}/dashboard/billing`,
  });
  void deliverEmail({ to, subject: "Your AegisLease refund", text, html });
}

/** Billing problems that need a person: delayed or expired refunds and card disputes. */
export function sendBillingOperatorEmail(subject: string, lines: string[]): void {
  const to = env.AEGIS_OPERATOR_EMAIL.trim();
  if (!to) {
    console.warn(`[AegisLease Billing] ${subject} (set AEGIS_OPERATOR_EMAIL to be emailed)\n${lines.join("\n")}`);
    return;
  }
  const { text, html } = layout({
    title: subject,
    paragraphs: lines,
    ctaLabel: "Open Dodo Payments",
    ctaUrl: "https://app.dodopayments.com/",
  });
  void deliverEmail({ to, subject: `[AegisLease billing] ${subject}`, text, html });
}
