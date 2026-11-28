// The typed API client now lives in @aegislease/sdk so Node services, CI
// scripts, and the CLI all share one implementation. Re-exported here so the
// CLI's internal imports stay stable.
export {
  AegisApiClient,
  type WhoamiResponse,
  type EnvBundleLeaseResponse,
  type DynamicPgLeaseResponse,
  type BurnLinkResponse,
} from "@aegislease/sdk";
