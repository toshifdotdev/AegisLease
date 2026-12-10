ALTER TYPE "AuditAction" ADD VALUE 'LEASE_QUERY_EXECUTED';
ALTER TYPE "AuditAction" ADD VALUE 'DB_TARGET_ROLES_UPDATED';

-- Existing target role granted to a lease, when one was requested.
ALTER TABLE "Lease" ADD COLUMN "grantedRole" TEXT;

-- Existing roles an admin has approved for leases on each target.
CREATE TABLE "DatabaseTargetRole" (
    "id" TEXT NOT NULL,
    "databaseTargetId" TEXT NOT NULL,
    "roleName" TEXT NOT NULL,
    "access" "LeaseScope" NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DatabaseTargetRole_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DatabaseTargetRole_databaseTargetId_roleName_key" ON "DatabaseTargetRole"("databaseTargetId", "roleName");

ALTER TABLE "DatabaseTargetRole" ADD CONSTRAINT "DatabaseTargetRole_databaseTargetId_fkey"
    FOREIGN KEY ("databaseTargetId") REFERENCES "DatabaseTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;
