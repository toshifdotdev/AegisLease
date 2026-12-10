-- Exporting an environment decrypts every secret in it, so it is audited like a reveal.
ALTER TYPE "AuditAction" ADD VALUE 'SECRETS_EXPORTED';
