-- AlterTable
ALTER TABLE "Lease" ADD COLUMN "labels" TEXT[] DEFAULT ARRAY[]::TEXT[];
