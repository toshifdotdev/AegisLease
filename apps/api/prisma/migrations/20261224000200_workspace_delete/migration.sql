ALTER TYPE "AuditAction" ADD VALUE 'ORG_DELETED';

-- Never detach a workspace chain into the platform chain.
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_organizationId_fkey",
  ADD CONSTRAINT "AuditLog_organizationId_fkey" FOREIGN KEY ("organizationId")
  REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
