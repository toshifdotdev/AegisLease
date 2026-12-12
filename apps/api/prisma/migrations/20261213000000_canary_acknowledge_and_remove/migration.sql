-- Admins can mark a canary trip as handled, or remove a canary and its decoy secret.
ALTER TYPE "AuditAction" ADD VALUE 'CANARY_ACKNOWLEDGED';
ALTER TYPE "AuditAction" ADD VALUE 'CANARY_REMOVED';

ALTER TABLE "CanaryToken" ADD COLUMN "acknowledgedAt" TIMESTAMP(3),
ADD COLUMN "acknowledgedBy" TEXT;
