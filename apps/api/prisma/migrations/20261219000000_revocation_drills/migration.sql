-- Scheduled revocation drills per database.
ALTER TYPE "AuditAction" ADD VALUE 'REVOCATION_DRILL_PASSED';
ALTER TYPE "AuditAction" ADD VALUE 'REVOCATION_DRILL_FAILED';
ALTER TYPE "AuditAction" ADD VALUE 'REVOCATION_DRILL_SETTINGS_UPDATED';

ALTER TABLE "DatabaseTarget" ADD COLUMN "drillBlocksLeases" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "drillEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "drillIntervalHours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN "drillLastOk" BOOLEAN,
ADD COLUMN "drillLastRunAt" TIMESTAMP(3),
ADD COLUMN "drillRunningSince" TIMESTAMP(3);

CREATE TABLE "RevocationDrill" (
    "id" TEXT NOT NULL,
    "databaseTargetId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "ok" BOOLEAN,
    "failedStep" TEXT,
    "error" TEXT,
    "leaseId" TEXT,
    "receiptId" TEXT,
    "sessionsEnded" INTEGER,
    "durationMs" INTEGER,
    CONSTRAINT "RevocationDrill_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RevocationDrill_databaseTargetId_startedAt_idx" ON "RevocationDrill"("databaseTargetId", "startedAt");

ALTER TABLE "RevocationDrill" ADD CONSTRAINT "RevocationDrill_databaseTargetId_fkey" FOREIGN KEY ("databaseTargetId") REFERENCES "DatabaseTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;
