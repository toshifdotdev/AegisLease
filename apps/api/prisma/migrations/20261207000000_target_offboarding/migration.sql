ALTER TYPE "AuditAction" ADD VALUE 'DB_TARGET_DISCONNECTING';
ALTER TYPE "AuditAction" ADD VALUE 'DB_TARGET_DISCONNECTED';
ALTER TABLE "DatabaseTarget" ADD COLUMN "disconnectRequestedAt" TIMESTAMP(3);
ALTER TABLE "Lease" ADD COLUMN "cleanupRequestedAt" TIMESTAMP(3),
    ADD COLUMN "cleanupAttemptedAt" TIMESTAMP(3),
    ADD COLUMN "cleanupVerifiedAt" TIMESTAMP(3),
    ADD COLUMN "cleanupTargetId" TEXT;
