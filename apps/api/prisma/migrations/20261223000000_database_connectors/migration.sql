-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'CONNECTOR_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'CONNECTOR_ENROLLED';
ALTER TYPE "AuditAction" ADD VALUE 'CONNECTOR_REVOKED';

-- AlterTable
ALTER TABLE "DatabaseTarget" ADD COLUMN     "connectorDatabase" TEXT,
ADD COLUMN     "connectorId" TEXT;

-- CreateTable
CREATE TABLE "DatabaseConnector" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enrollmentTokenHash" TEXT,
    "enrollmentExpiresAt" TIMESTAMP(3),
    "publicKey" TEXT,
    "enrolledAt" TIMESTAMP(3),
    "keyRotatedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "version" TEXT,
    "databases" JSONB NOT NULL DEFAULT '[]',
    "createdByUserId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatabaseConnector_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DatabaseConnector_enrollmentTokenHash_key" ON "DatabaseConnector"("enrollmentTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "DatabaseConnector_projectId_name_key" ON "DatabaseConnector"("projectId", "name");

-- AddForeignKey
ALTER TABLE "DatabaseTarget" ADD CONSTRAINT "DatabaseTarget_connectorId_fkey" FOREIGN KEY ("connectorId") REFERENCES "DatabaseConnector"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatabaseConnector" ADD CONSTRAINT "DatabaseConnector_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatabaseConnector" ADD CONSTRAINT "DatabaseConnector_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

