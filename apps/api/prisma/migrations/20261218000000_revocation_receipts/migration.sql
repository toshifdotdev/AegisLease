-- Signed revocation receipts, and an alert when a revocation stays unconfirmed.
ALTER TYPE "AuditAction" ADD VALUE 'REVOCATION_RECEIPT_ISSUED';
ALTER TYPE "AuditAction" ADD VALUE 'LEASE_REVOCATION_STALLED';

ALTER TABLE "Lease" ADD COLUMN "cleanupAlertedAt" TIMESTAMP(3);

CREATE TABLE "RevocationReceipt" (
    "id" TEXT NOT NULL,
    "leaseId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "body" JSONB NOT NULL,
    "bodySha256" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RevocationReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RevocationReceipt_leaseId_key" ON "RevocationReceipt"("leaseId");
CREATE INDEX "RevocationReceipt_organizationId_createdAt_idx" ON "RevocationReceipt"("organizationId", "createdAt");

ALTER TABLE "RevocationReceipt" ADD CONSTRAINT "RevocationReceipt_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "Lease"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RevocationReceipt" ADD CONSTRAINT "RevocationReceipt_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
