-- People can replace their two-factor recovery codes with a current authenticator code.
ALTER TYPE "AuditAction" ADD VALUE 'TWO_FACTOR_RECOVERY_CODES_RESET';
