import { requireIsolatedDirectoryTest } from "../auth/enterprise-directory";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { PLAN_QUOTAS } from "@aegislease/shared";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { sha256Hex } from "../auth/crypto-auth";
import { linkOrCreateUser, issueSessionTokens } from "../auth/oidc.service";
import { extractInResponseToSafe, verifySignedAssertionSafe } from "./xml";

/**
 * SAML 2.0 Service Provider — per-organization IdP configuration, SP metadata,
 * SP-initiated login (HTTP-Redirect binding), and Assertion Consumer Service
 * (ACS, HTTP-POST binding) validating RSA-SHA256/512 signed assertions.
 *
 * Security invariants:
 *   1. Strictly SP-initiated: every login issues a 160-bit random requestId
 *      stored in Redis; ACS rejects unknown or replayed InResponseTo IDs.
 *   2. Cryptographic signature, Reference digest, Issuer, AudienceRestriction,
 *      Recipient, Destination, and Conditions windows are all enforced.
 *   3. Assertion IDs are additionally recorded in a Redis NX replay cache so a
 *      signed assertion can never be redeemed twice even under concurrency.
 */

const PENDING_PREFIX = "aegis:saml:pending:";
const CONSUMED_ASSERTION_PREFIX = "aegis:saml:assertion:";
const PENDING_TTL_SECONDS = 600;
const PENDING_MAX_PER_ORG = 5000;
const MAX_SAML_RESPONSE_CHARS = 512 * 1024;

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END [A-Z0-9 ]+-----/;
const ALLOWED_PEM_LABELS = new Set([
  "CERTIFICATE",
  "TRUSTED CERTIFICATE",
  "PUBLIC KEY",
]);

const EMAIL_CLAIMS = [
  "email",
  "mail",
  "emailaddress",
  "email_address",
  "e-mail address",
  "e-mailaddress",
  "user.email",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  "http://schemas.xmlsoap.org/claims/emailaddress",
  "urn:oid:0.9.2342.19200300.100.1.3",
];
const DISPLAY_NAME_CLAIMS = [
  "displayname",
  "name",
  "fullname",
  "full_name",
  "urn:oid:2.5.4.3",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name",
  "http://schemas.xmlsoap.org/claims/name",
];
const GIVEN_NAME_CLAIMS = [
  "givenname",
  "firstname",
  "urn:oid:2.5.4.42",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname",
];
const FAMILY_NAME_CLAIMS = [
  "surname",
  "familyname",
  "lastname",
  "urn:oid:2.5.4.4",
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname",
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function spEntityId(orgId: string): string {
  return `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`;
}

function acsUrl(orgId: string): string {
  return `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`;
}

function normalizeIdpSigningMaterial(input: string): string {
  const block = PEM_BLOCK.exec(input.trim());
  const label = block?.[1]?.trim() ?? "CERTIFICATE";
  if (!block && /-----BEGIN/.test(input.trim())) {
    throw new HttpError(
      400,
      "The SAML signing certificate is not a valid PEM block",
      "INVALID_SAML_CERTIFICATE"
    );
  }
  if (!ALLOWED_PEM_LABELS.has(label)) {
    throw new HttpError(
      400,
      "The SAML signing material must be a CERTIFICATE or PUBLIC KEY PEM block",
      "INVALID_SAML_CERTIFICATE"
    );
  }

  const body = (block?.[2] ?? input).replace(/[^A-Za-z0-9+/=]/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) {
    throw new HttpError(
      400,
      "The SAML signing certificate is not valid base64",
      "INVALID_SAML_CERTIFICATE"
    );
  }

  const pem = [
    `-----BEGIN ${label}-----`,
    ...(body.match(/.{1,64}/g) ?? []),
    `-----END ${label}-----`,
  ].join("\n");

  let publicKey: crypto.KeyObject;
  try {
    publicKey = crypto.createPublicKey(pem);
  } catch {
    throw new HttpError(
      400,
      "The SAML signing certificate could not be parsed as a valid X.509 certificate or RSA public key",
      "INVALID_SAML_CERTIFICATE"
    );
  }

  if (publicKey.asymmetricKeyType !== "rsa") {
    throw new HttpError(
      400,
      "Only RSA SAML signing certificates are supported",
      "INVALID_SAML_CERTIFICATE"
    );
  }
  return pem;
}

function loadSigningKey(pem: string): crypto.KeyObject {
  try {
    return crypto.createPublicKey(pem);
  } catch {
    throw new HttpError(
      500,
      "The stored SAML signing key could not be loaded — reconfigure SAML",
      "SAML_KEY_INVALID"
    );
  }
}

function signingMaterialFingerprint(pem: string): string {
  const block = PEM_BLOCK.exec(pem);
  const der = Buffer.from(
    (block?.[2] ?? "").replace(/[^A-Za-z0-9+/=]/g, ""),
    "base64"
  );
  return crypto
    .createHash("sha256")
    .update(der)
    .digest("hex")
    .toUpperCase()
    .replace(/(.{2})(?=.)/g, "$1:");
}

function assertUsableSsoUrl(ssoUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(ssoUrl);
  } catch {
    throw new HttpError(400, "SSO URL is not a valid URL", "INVALID_SAML_CONFIG");
  }
  const isLoopback =
    parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && isLoopback)
  ) {
    throw new HttpError(
      400,
      "SSO URL must use https (http is allowed only for localhost in development)",
      "INVALID_SAML_CONFIG"
    );
  }
}

export interface SamlConfigInput {
  idpEntityId: string;
  ssoUrl: string;
  certificate: string;
}

export async function configureSaml(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: SamlConfigInput
) {
  requireIsolatedDirectoryTest();
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot configure SAML", "FORBIDDEN");
  }
  const { organization } = await assertOrgRole(
    principal,
    organizationId,
    "ADMIN"
  );
  if (!PLAN_QUOTAS[organization.planTier].allowEnterpriseSso) {
    throw new HttpError(
      403,
      "Enterprise SAML 2.0 SSO requires the Citadel plan.",
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  assertUsableSsoUrl(input.ssoUrl);
  const signingMaterial = normalizeIdpSigningMaterial(input.certificate);

  await prisma.organization.update({
    where: { id: organization.id },
    data: {
      samlIdpEntityId: input.idpEntityId,
      samlSsoUrl: input.ssoUrl,
      samlIdpCertificate: signingMaterial,
    },
  });

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "SAML_CONFIGURED",
    targetId: organizationId,
    metadata: {
      idpEntityId: input.idpEntityId,
      ssoUrl: input.ssoUrl,
      signingKeyThumbprint: signingMaterialFingerprint(signingMaterial),
    },
  });

  return {
    organizationId,
    idpEntityId: input.idpEntityId,
    ssoUrl: input.ssoUrl,
    certificateFingerprint: signingMaterialFingerprint(signingMaterial),
    spEntityId: spEntityId(organizationId),
    acsUrl: acsUrl(organizationId),
  };
}

export async function getSamlConfig(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  await assertOrgRole(principal, organizationId, "READER");
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      samlIdpEntityId: true,
      samlSsoUrl: true,
      samlIdpCertificate: true,
    },
  });
  if (!org) throw new HttpError(404, "Organization not found", "NOT_FOUND");

  const configured = Boolean(
    org.samlIdpEntityId && org.samlSsoUrl && org.samlIdpCertificate
  );
  return {
    configured,
    idpEntityId: org.samlIdpEntityId,
    ssoUrl: org.samlSsoUrl,
    certificateFingerprint: configured
      ? signingMaterialFingerprint(org.samlIdpCertificate!)
      : null,
    spEntityId: spEntityId(organizationId),
    acsUrl: acsUrl(organizationId),
  };
}

export async function deleteSamlConfig(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(
      403,
      "Service tokens cannot delete SAML config",
      "FORBIDDEN"
    );
  }
  await assertOrgRole(principal, organizationId, "ADMIN");
  await prisma.organization.update({
    where: { id: organizationId },
    data: {
      samlIdpEntityId: null,
      samlSsoUrl: null,
      samlIdpCertificate: null,
    },
  });
  await redis.del(`${PENDING_PREFIX}${organizationId}`);
  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "SAML_CONFIGURED",
    targetId: organizationId,
    metadata: { removed: true },
  });
  return { deleted: true };
}

export function buildSpMetadata(orgId: string): string {
  return [
    `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${xmlEscape(
      spEntityId(orgId)
    )}">`,
    `  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">`,
    `    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>`,
    `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${xmlEscape(
      acsUrl(orgId)
    )}" index="0" isDefault="true"/>`,
    `  </md:SPSSODescriptor>`,
    `</md:EntityDescriptor>`,
  ].join("\n");
}

export async function startSamlLogin(
  orgIdOrSlug: string
): Promise<{ redirectUrl: string; requestId: string }> {
  requireIsolatedDirectoryTest();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    orgIdOrSlug
  );
  const org = await prisma.organization.findUnique({
    where: isUuid ? { id: orgIdOrSlug } : { slug: orgIdOrSlug.toLowerCase() },
    select: {
      id: true,
      planTier: true,
      samlSsoUrl: true,
      samlIdpEntityId: true,
      samlIdpCertificate: true,
    },
  });
  if (!org) {
    throw new HttpError(
      404,
      "Workspace not found or SAML is not configured",
      "SAML_NOT_CONFIGURED"
    );
  }
  if (!PLAN_QUOTAS[org.planTier].allowEnterpriseSso) {
    throw new HttpError(
      403,
      "Enterprise SAML 2.0 SSO requires the Citadel plan",
      "PLAN_QUOTA_EXCEEDED"
    );
  }
  if (!org.samlSsoUrl || !org.samlIdpEntityId || !org.samlIdpCertificate) {
    throw new HttpError(
      404,
      "SAML is not configured for this organization",
      "SAML_NOT_CONFIGURED"
    );
  }
  const organizationId = org.id;

  const pendingKey = `${PENDING_PREFIX}${organizationId}`;
  if ((await redis.scard(pendingKey)) >= PENDING_MAX_PER_ORG) {
    throw new HttpError(
      429,
      "Too many pending SAML logins for this organization — try again shortly",
      "RATE_LIMITED"
    );
  }

  const requestId = `_${crypto.randomBytes(20).toString("hex")}`;
  await redis
    .multi()
    .sadd(pendingKey, requestId)
    .expire(pendingKey, PENDING_TTL_SECONDS)
    .exec();

  const issueInstant = new Date().toISOString();
  const authnRequest =
    `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ` +
    `ID="${requestId}" Version="2.0" IssueInstant="${issueInstant}" ` +
    `Destination="${xmlEscape(org.samlSsoUrl)}" ` +
    `AssertionConsumerServiceURL="${xmlEscape(acsUrl(organizationId))}">` +
    `<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${xmlEscape(
      spEntityId(organizationId)
    )}</saml:Issuer>` +
    `<samlp:NameIDPolicy AllowCreate="1" Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"/>` +
    `</samlp:AuthnRequest>`;

  const samlRequest = zlib
    .deflateRawSync(Buffer.from(authnRequest, "utf8"))
    .toString("base64");

  const target = new URL(org.samlSsoUrl);
  target.searchParams.set("SAMLRequest", samlRequest);

  return { redirectUrl: target.toString(), requestId };
}

function firstClaim(
  attributes: Record<string, string>,
  claims: string[]
): string | null {
  for (const claim of claims) {
    const value = attributes[claim];
    if (value && value.trim()) return value.trim();
  }
  return null;
}

function resolveEmail(
  nameId: string,
  attributes: Record<string, string>
): string | null {
  const candidates = [
    nameId,
    ...EMAIL_CLAIMS.map((claim) => attributes[claim] ?? ""),
  ];
  for (const candidate of candidates) {
    const email = candidate.trim().toLowerCase();
    if (EMAIL_REGEX.test(email) && email.length <= 254) return email;
  }
  return null;
}

function resolveDisplayName(
  email: string,
  nameId: string,
  attributes: Record<string, string>
): string {
  const displayName =
    firstClaim(attributes, DISPLAY_NAME_CLAIMS) ??
    [
      firstClaim(attributes, GIVEN_NAME_CLAIMS),
      firstClaim(attributes, FAMILY_NAME_CLAIMS),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();
  if (displayName) return displayName.slice(0, 80);
  if (nameId && !nameId.includes("@") && nameId.trim())
    return nameId.trim().slice(0, 80);
  return email.split("@")[0] ?? email;
}

async function ensureOrganizationMembership(params: {
  organizationId: string;
  userId: string;
  email: string;
}): Promise<"joined" | "already-member"> {
  const existing = await prisma.orgMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId: params.organizationId,
        userId: params.userId,
      },
    },
    select: { id: true },
  });
  if (existing) return "already-member";

  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
    select: { planTier: true },
  });
  const seatCount = await prisma.orgMember.count({
    where: { organizationId: params.organizationId },
  });
  const quota = PLAN_QUOTAS[organization.planTier];
  if (seatCount >= quota.maxSeats) {
    throw new HttpError(
      403,
      `Seat limit reached for ${organization.planTier} tier (${quota.maxSeats} seats max) — free a seat before this user can sign in with SAML`,
      "PLAN_QUOTA_EXCEEDED"
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.orgMember.create({
      data: {
        organizationId: params.organizationId,
        userId: params.userId,
        role: "DEVELOPER",
      },
    });
    await recordAuditEvent(
      {
        organizationId: params.organizationId,
        actor: params.email,
        action: "MEMBER_ADDED",
        targetId: params.userId,
        metadata: {
          memberEmail: params.email,
          role: "DEVELOPER",
          viaSaml: true,
        },
      },
      tx
    );
  });
  return "joined";
}

function decodeSamlResponse(samlResponseBase64: string): string {
  if (
    typeof samlResponseBase64 !== "string" ||
    samlResponseBase64.length === 0 ||
    samlResponseBase64.length > MAX_SAML_RESPONSE_CHARS ||
    !/^[A-Za-z0-9+/=\s]+$/.test(samlResponseBase64)
  ) {
    throw new HttpError(
      400,
      "SAMLResponse is not valid base64",
      "SAML_MALFORMED"
    );
  }
  const xml = Buffer.from(samlResponseBase64, "base64").toString("utf8");
  if (!xml.includes("<")) {
    throw new HttpError(
      400,
      "SAMLResponse is not valid base64",
      "SAML_MALFORMED"
    );
  }
  return xml;
}

export async function consumeSamlResponse(params: {
  organizationId: string;
  samlResponseBase64: string;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string };
}> {
  requireIsolatedDirectoryTest();
  const org = await prisma.organization.findUnique({
    where: { id: params.organizationId },
    select: {
      samlIdpEntityId: true,
      samlSsoUrl: true,
      samlIdpCertificate: true,
    },
  });
  if (!org?.samlSsoUrl || !org.samlIdpEntityId || !org.samlIdpCertificate) {
    throw new HttpError(
      404,
      "SAML is not configured for this organization",
      "SAML_NOT_CONFIGURED"
    );
  }

  const xml = decodeSamlResponse(params.samlResponseBase64);

  // 1. O(1) check that InResponseTo matches an initiated pending request
  const inResponseTo = extractInResponseToSafe(xml);
  const pendingKey = `${PENDING_PREFIX}${params.organizationId}`;
  if (!inResponseTo || !(await redis.sismember(pendingKey, inResponseTo))) {
    throw new HttpError(
      400,
      "SAML response does not answer a login initiated by this organization (unknown, expired, or already used)",
      "IN_RESPONSE_TO_UNKNOWN"
    );
  }

  // 2. Cryptographic RSA-SHA256/512 + digest + Issuer + Audience + Conditions verification
  const verified = verifySignedAssertionSafe({
    responseXml: xml,
    idpPublicKey: loadSigningKey(org.samlIdpCertificate),
    expectedIssuer: org.samlIdpEntityId,
    expectedInResponseTo: inResponseTo,
    expectedAudience: spEntityId(params.organizationId),
    expectedRecipient: acsUrl(params.organizationId),
  });

  // 3. Atomic single-use redemption of both requestId and assertionId (prevents concurrent replay)
  const removedPending = await redis.srem(pendingKey, inResponseTo);
  if (removedPending === 0) {
    throw new HttpError(
      400,
      "SAML login request has already been consumed",
      "IN_RESPONSE_TO_UNKNOWN"
    );
  }

  const assertionReplayKey = `${CONSUMED_ASSERTION_PREFIX}${sha256Hex(
    `${params.organizationId}:${verified.assertionId}`
  )}`;
  const claimedAssertion = await redis.set(
    assertionReplayKey,
    "1",
    "EX",
    PENDING_TTL_SECONDS,
    "NX"
  );
  if (claimedAssertion !== "OK") {
    throw new HttpError(
      400,
      "SAML assertion has already been replayed",
      "ASSERTION_REPLAYED"
    );
  }

  const email = resolveEmail(verified.nameId, verified.attributes);
  if (!email) {
    throw new HttpError(
      400,
      "The SAML assertion carries no usable email address (NameID or an email claim)",
      "SAML_NO_EMAIL"
    );
  }

  const user = await linkOrCreateUser({
    sub: verified.nameId,
    email,
    emailVerified: true,
    name: resolveDisplayName(email, verified.nameId, verified.attributes),
  });

  const membership = await ensureOrganizationMembership({
    organizationId: params.organizationId,
    userId: user.id,
    email: user.email,
  });

  const sessionTokens = await issueSessionTokens(user);

  await recordAuditEvent({
    organizationId: params.organizationId,
    actor: user.email,
    action: "SAML_LOGIN",
    targetId: user.id,
    metadata: {
      email: user.email,
      idpEntityId: org.samlIdpEntityId,
      assertionId: verified.assertionId,
      membership,
    },
  });

  return { ...sessionTokens, user };
}
