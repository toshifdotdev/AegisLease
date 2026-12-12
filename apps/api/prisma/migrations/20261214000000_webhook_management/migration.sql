-- Webhooks can be edited, paused, tested and given a new signing secret; deletes are audited.
-- WEBHOOK_TEST is only used as the event name of test deliveries.
ALTER TYPE "AuditAction" ADD VALUE 'WEBHOOK_ENDPOINT_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'WEBHOOK_ENDPOINT_DELETED';
ALTER TYPE "AuditAction" ADD VALUE 'WEBHOOK_SECRET_ROTATED';
ALTER TYPE "AuditAction" ADD VALUE 'WEBHOOK_TEST';
