ALTER TYPE "AuditAction" ADD VALUE 'PROJECT_RENAMED';
ALTER TYPE "AuditAction" ADD VALUE 'PROJECT_DELETED';

-- projectId is a signed historical identifier. SET NULL would invalidate the chain.
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_projectId_fkey";
