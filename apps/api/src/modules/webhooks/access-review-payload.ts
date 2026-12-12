export interface AccessReviewNotice {
  requestId: string;
  requester: string;
  environment: string;
  leaseType: string;
  scope: string;
  ttlSeconds: number;
  reason: string;
}

export function accessReviewData(origin: string, notice: AccessReviewNotice) {
  const url = new URL("/dashboard/access-requests", origin);
  url.searchParams.set("request", notice.requestId);
  return { ...notice, reviewUrl: url.toString() };
}

const slackEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function duration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "unknown";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  const hours = seconds / 3600;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

interface EventEnvelope {
  event: string;
  data: Record<string, unknown>;
}

export function formatWebhookPayload(destination: string, envelope: EventEnvelope) {
  if (envelope.event !== "ACCESS_REQUEST_CREATED" && envelope.event !== "ACCESS_REQUEST_FIRST_APPROVAL") return envelope;
  const url = new URL(destination);
  if (url.protocol !== "https:") return envelope;
  const { requester, environment, leaseType, scope, ttlSeconds, reason, reviewUrl } = envelope.data;
  // Only the review-event producer supplies this field. The link opens the
  // signed-in console and never carries a credential or calls the review API.
  if (typeof reviewUrl !== "string") return envelope;
  const heading = envelope.event === "ACCESS_REQUEST_CREATED" ? "Access requested" : "Access request needs a second approval";
  const access = leaseType === "STATIC_ENV_BUNDLE" ? "Environment bundle" : scope === "READ_WRITE" ? "Read and write" : "Read only";
  const message = `Requester: ${requester}\nEnvironment: ${environment}\nAccess: ${access}\nDuration: ${duration(Number(ttlSeconds))}\nReason: ${reason}`;
  if ((url.hostname === "hooks.slack.com" || url.hostname === "hooks.slack-gov.com") && url.pathname.startsWith("/services/")) {
    return {
      // Slack parses <!channel>, <@user> and links in the fallback text even with
      // mrkdwn off, so the requester's reason is escaped there. plain_text blocks don't parse.
      text: slackEscape(`${heading}\n${message}\n${reviewUrl}`), mrkdwn: false,
      blocks: [
        { type: "header", text: { type: "plain_text", text: heading } },
        { type: "section", text: { type: "plain_text", text: message } },
        { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Review in AegisLease" }, url: reviewUrl }] },
      ],
    };
  }
  const teamsConnector = (url.hostname === "outlook.office.com" || url.hostname.endsWith(".webhook.office.com"))
    && /\/webhook(?:b2)?\//i.test(url.pathname);
  const teamsWorkflow = url.hostname.endsWith(".environment.api.powerplatform.com")
    && /^\/powerautomate\/automations\/direct\/workflows\/[^/]+\/triggers\/manual\/paths\/invoke$/i.test(url.pathname);
  if (teamsConnector || teamsWorkflow) {
    return {
      type: "message",
      attachments: [{
        contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null,
        content: {
          type: "AdaptiveCard", version: "1.2",
          body: [
            { type: "TextBlock", text: heading, weight: "Bolder", wrap: true },
            ...message.split("\n").map((text) => ({ type: "RichTextBlock", inlines: [{ type: "TextRun", text }] })),
          ],
          actions: [{ type: "Action.OpenUrl", title: "Review in AegisLease", url: reviewUrl }],
        },
      }],
    };
  }
  return envelope;
}
