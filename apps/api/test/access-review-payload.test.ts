import { expect, it } from "vitest";
import { accessReviewData, formatWebhookPayload } from "../src/modules/webhooks/access-review-payload";

const data = accessReviewData("https://app.example.test/settings", {
  requestId: "request-fixture", requester: "ready@example.test", environment: "prod",
  leaseType: "POSTGRES_DYNAMIC", scope: "READ_ONLY", ttlSeconds: 900, reason: "Investigate <!channel>",
});
const envelope = { id: "evt_test", event: "ACCESS_REQUEST_CREATED", data };

it("builds a console link whose only query parameter is the request identifier", () => {
  expect(data.reviewUrl).toBe("https://app.example.test/dashboard/access-requests?request=request-fixture");
  expect(formatWebhookPayload("https://hooks.slack.com.example.test/services/test", envelope)).toBe(envelope);
  expect(formatWebhookPayload("https://logic.azure.com/workflows/example", envelope)).toBe(envelope);
});

it("renders Slack with plain-text fields and a review URL", () => {
  expect(formatWebhookPayload("https://hooks.slack.com/services/test", envelope)).toMatchObject({
    mrkdwn: false, text: expect.stringContaining("Duration: 15 min"),
    blocks: expect.arrayContaining([{ type: "actions", elements: [expect.objectContaining({ url: data.reviewUrl })] }]),
  });
});

it("escapes Slack mentions in the fallback text so a reason can't ping the channel", () => {
  const slack = formatWebhookPayload("https://hooks.slack.com/services/test", envelope) as { text: string };
  expect(slack.text).toContain("Investigate &lt;!channel&gt;");
  expect(slack.text).not.toContain("<!channel>");
});

it("renders a Teams second-review notice with a browser-only card action", () => {
  const result = formatWebhookPayload("https://example.webhook.office.com/webhookb2/test", {
    ...envelope, event: "ACCESS_REQUEST_FIRST_APPROVAL",
  });
  expect(result).toMatchObject({ type: "message", attachments: [{ content: {
    actions: [{ type: "Action.OpenUrl", title: "Review in AegisLease", url: data.reviewUrl }],
    body: expect.arrayContaining([expect.objectContaining({ text: "Access request needs a second approval" })]),
  } }] });
});
