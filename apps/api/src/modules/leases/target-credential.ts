import type { DatabaseTarget } from "@prisma/client";
import { decryptSecret } from "../crypto/envelope";
import { resolveEnvelopeKek } from "../crypto/org-kek";

export async function databaseTargetUrl(target: DatabaseTarget, organizationId: string) {
  const { keyType: _keyType, ...envelope } = target;
  return decryptSecret(envelope, await resolveEnvelopeKek(target, organizationId));
}
