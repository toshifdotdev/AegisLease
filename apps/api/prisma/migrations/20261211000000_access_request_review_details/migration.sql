-- Reviewers can approve for less time than requested; requesters' one-time claims are recorded.
ALTER TABLE "AccessRequest" ADD COLUMN     "approvedTtlSeconds" INTEGER,
ADD COLUMN     "claimedAt" TIMESTAMP(3);
