-- Older leases have no attributable machine owner. They still expire normally.
ALTER TABLE "Lease" ADD COLUMN "issuedByServiceTokenId" TEXT;
