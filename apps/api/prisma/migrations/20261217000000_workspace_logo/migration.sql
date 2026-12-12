-- Workspaces can be renamed and carry a logo, and people can have a profile
-- picture. Both images are stored in S3.
ALTER TYPE "AuditAction" ADD VALUE 'ORG_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'ORG_LOGO_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'ORG_LOGO_REMOVED';

ALTER TABLE "Organization" ADD COLUMN "logoKey" TEXT,
ADD COLUMN "logoContentType" TEXT,
ADD COLUMN "logoUpdatedAt" TIMESTAMP(3);

ALTER TABLE "User" ADD COLUMN "avatarKey" TEXT,
ADD COLUMN "avatarUpdatedAt" TIMESTAMP(3),
ADD COLUMN "avatarSource" TEXT;
