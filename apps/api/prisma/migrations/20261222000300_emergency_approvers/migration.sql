-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'EMERGENCY_APPROVERS_UPDATED';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "emergencyApproverIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "AccessRequest" ADD COLUMN "approvedByNamedApprover" BOOLEAN NOT NULL DEFAULT false;
