-- Refunds are recorded and retried until Dodo accepts them; disputes are audited.
ALTER TYPE "AuditAction" ADD VALUE 'BILLING_REFUND_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'BILLING_DISPUTE_UPDATED';

CREATE TYPE "BillingRefundStatus" AS ENUM ('REQUESTED', 'RETRYING', 'PENDING', 'SUCCEEDED', 'EXPIRED');

CREATE TABLE "BillingRefund" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "ownerUserIds" TEXT[],
    "dodoCustomerId" TEXT,
    "dodoPaymentId" TEXT NOT NULL,
    "dodoRefundId" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "guarantee" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "BillingRefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3),
    "deadlineAt" TIMESTAMP(3) NOT NULL,
    "escalatedAt" TIMESTAMP(3),
    "requestedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingRefund_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BillingRefund_dodoPaymentId_key" ON "BillingRefund"("dodoPaymentId");
CREATE UNIQUE INDEX "BillingRefund_dodoRefundId_key" ON "BillingRefund"("dodoRefundId");
CREATE INDEX "BillingRefund_status_nextAttemptAt_idx" ON "BillingRefund"("status", "nextAttemptAt");
CREATE INDEX "BillingRefund_organizationId_idx" ON "BillingRefund"("organizationId");
CREATE INDEX "BillingRefund_dodoCustomerId_idx" ON "BillingRefund"("dodoCustomerId");

ALTER TABLE "BillingRefund" ADD CONSTRAINT "BillingRefund_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
