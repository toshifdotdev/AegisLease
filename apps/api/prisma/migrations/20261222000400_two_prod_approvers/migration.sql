-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'ACCESS_REQUEST_FIRST_APPROVAL';
ALTER TYPE "AuditAction" ADD VALUE 'PROD_APPROVAL_POLICY_UPDATED';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "prodRequiresTwoApprovals" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "AccessRequest" ADD COLUMN "firstApprovedAt" TIMESTAMP(3),
ADD COLUMN "firstApprovedByUserId" TEXT,
ADD COLUMN "firstApprovedTtlSeconds" INTEGER;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_firstApprovedByUserId_fkey"
FOREIGN KEY ("firstApprovedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
