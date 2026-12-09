ALTER TYPE "AuditAction" ADD VALUE 'DB_TARGET_ENVIRONMENT_ASSIGNED';

-- Legacy targets remain unassigned until a workspace admin identifies their environment.
ALTER TABLE "DatabaseTarget" ADD COLUMN "environmentName" "EnvironmentName";
CREATE INDEX "DatabaseTarget_projectId_environmentName_idx" ON "DatabaseTarget"("projectId", "environmentName");
ALTER TABLE "DatabaseTarget" ADD CONSTRAINT "DatabaseTarget_projectId_environmentName_fkey"
    FOREIGN KEY ("projectId", "environmentName") REFERENCES "Environment"("projectId", "name")
    ON DELETE NO ACTION ON UPDATE NO ACTION;
