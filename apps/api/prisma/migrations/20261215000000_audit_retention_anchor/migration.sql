-- Retention removes the oldest audit entries. Verification used to start from the
-- genesis hash, so any pruned chain looked tampered. The hash of the newest pruned
-- entry is now kept as the anchor verification starts from.
ALTER TYPE "AuditAction" ADD VALUE 'AUDIT_PRUNED';

ALTER TABLE "Organization" ADD COLUMN "auditChainAnchorHash" TEXT,
ADD COLUMN "auditChainAnchorSequence" INTEGER,
ADD COLUMN "auditPrunedAt" TIMESTAMP(3);
