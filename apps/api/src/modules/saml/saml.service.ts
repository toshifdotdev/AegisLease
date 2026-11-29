import crypto from "node:crypto";
import zlib from "node:zlib";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  assertOrgRole,
  type AuthenticatedPrincipal,
} from "../auth/auth.middleware";
import { linkOrCreateUser, issueSessionTokens } from "../auth/oidc.service";
import {
  exclusiveC14n,
  findFirst,
  parseXml,
  textOf,
  verifySignedAssertionSafe,
} from "./xml";

/**
 * SAML 2.0 SP — per-organization IdP configuration, SP metadata, signed
 * login initiation (HTTP-Redirect binding) and the ACS endpoint that validates
 * signed assertions (XML-DSig over exc-c14n, conditions + subject confirmation).
 *
 * The response verifier implements the mainstream IdP shapes (Okta/Entra/
 * OneLogin); provider-compat testing before production is flagged in
 * docs/FEATURES.md. The AuthnRequest is sent unsigned over the Redirect
 * binding — standard quickstart configuration; trust comes from the signed
 * assertion, TLS, and the InResponseTo + audience checks.
 */

const PENDING_PREFIX = "aegis:saml:pending:";
const PENDING_TTL_SECONDS = 600;

function spEntityId(orgId: string): string {
  return `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`;
}

function acsUrl(orgId: string): string {
  return `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`;
}

export async function configureSaml(
  principal: AuthenticatedPrincipal,
  organizationId: string,
  input: { idpEntityId: string; ssoUrl: string; certificate: string }
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot configure SAML", "FORBIDDEN");
  }
  await assertOrgRole(principal, organizationId, "ADMIN");

  // Normalize the certificate into a PEM body without BEGIN/END lines.
  const certBody = input.certificate
    .replace(/-----BEGIN CERTIFICATE-----/, "")
    .replace(/-----END CERTIFICATE-----/, "")
    .replace(/\s+/g, "")
    .trim();

  const updated = await prisma.organization.update({
    where: { id: organizationId },
    data: {
      samlIdpEntityId: input.idpEntityId,
      samlSsoUrl: input.ssoUrl,
      samlIdpCertificate: certBody,
    },
    select: {
      id: true,
      samlIdpEntityId: true,
      samlSsoUrl: true,
    },
  });

  await recordAuditEvent({
    organizationId,
    actor: principal.email,
    action: "SAML_CONFIGURED",
    targetId: organizationId,
    metadata: { idpEntityId: input.idpEntityId, ssoUrl: input.ssoUrl },
  });

  return {
    organizationId: updated.id,
    idpEntityId: updated.samlIdpEntityId,
    ssoUrl: updated.samlSsoUrl,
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

  let certificateFingerprint: string | null = null;
  if (org.samlIdpCertificate) {
    try {
      // Fingerprint = SHA-256 over the raw DER bytes of the certificate.
      const der = Buffer.from(org.samlIdpCertificate, "base64");
      certificateFingerprint = crypto
        .createHash("sha256")
        .update(der)
        .digest("hex")
        .toUpperCase()
        .replace(/(.{2})(?=.)/g, "$1:");
    } catch {
      certificateFingerprint = null;
    }
  }

  return {
    configured: Boolean(org.samlIdpEntityId && org.samlSsoUrl && org.samlIdpCertificate),
    idpEntityId: org.samlIdpEntityId,
    ssoUrl: org.samlSsoUrl,
    certificateFingerprint,
    spEntityId: spEntityId(organizationId),
    acsUrl: acsUrl(organizationId),
  };
}

export async function deleteSamlConfig(
  principal: AuthenticatedPrincipal,
  organizationId: string
) {
  if (principal.authType === "SERVICE_TOKEN") {
    throw new HttpError(403, "Service tokens cannot delete SAML config", "FORBIDDEN");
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
  return { deleted: true };
}

export function buildSpMetadata(orgId: string): string {
  const entityId = spEntityId(orgId);
  const acs = acsUrl(orgId);
  return [
    `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}">`,
    `  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">`,
    `    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>`,
    `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${acs}" index="0" isDefault="true"/>`,
    `  </md:SPSSODescriptor>`,
    `</md:EntityDescriptor>`,
  ].join("\n");
}

export async function startSamlLogin(
  organizationId: string
): Promise<{ redirectUrl: string; requestId: string }> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { samlSsoUrl: true, samlIdpEntityId: true },
  });
  if (!org?.samlSsoUrl || !org.samlIdpEntityId) {
    throw new HttpError(
      404,
      "SAML is not configured for this organization",
      "SAML_NOT_CONFIGURED"
    );
  }

  const requestId = `_${crypto.randomBytes(20).toString("hex")}`;
  await redis.sadd(`${PENDING_PREFIX}${organizationId}`, requestId);
  await redis.expire(`${PENDING_PREFIX}${organizationId}`, PENDING_TTL_SECONDS);

  const issueInstant = new Date().toISOString();
  const authnRequest =
    `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ` +
    `ID="${requestId}" Version="2.0" IssueInstant="${issueInstant}" ` +
    `Destination="${org.samlSsoUrl}" ` +
    `AssertionConsumerServiceURL="${acsUrl(organizationId)}">` +
    `<saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">${spEntityId(organizationId)}</saml:Issuer>` +
    `</samlp:AuthnRequest>`;

  const samlRequest = zlib
    .deflateRawSync(Buffer.from(authnRequest, "utf8"))
    .toString("base64");

  const redirectUrl =
    `${org.samlSsoUrl}` +
    `?SAMLRequest=${encodeURIComponent(samlRequest)}`;

  return { redirectUrl, requestId };
}

export async function consumeSamlResponse(params: {
  organizationId: string;
  samlResponseBase64: string;
  relayState?: string;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string };
}> {
  const org = await prisma.organization.findUnique({
    where: { id: params.organizationId },
    select: {
      samlIdpEntityId: true,
      samlSsoUrl: true,
      samlIdpCertificate: true,
      name: true,
    },
  });
  if (!org?.samlSsoUrl || !org.samlIdpEntityId || !org.samlIdpCertificate) {
    throw new HttpError(
      404,
      "SAML is not configured for this organization",
      "SAML_NOT_CONFIGURED"
    );
  }

  let xml: string;
  try {
    xml = Buffer.from(params.samlResponseBase64, "base64").toString("utf8");
  } catch {
    throw new HttpError(400, "SAMLResponse is not valid base64", "SAML_MALFORMED");
  }

  const certificatePem = `-----BEGIN CERTIFICATE-----\n${org.samlIdpCertificate}\n-----END CERTIFICATE-----`;
  // crypto.createPublicKey accepts a certificate PEM and yields its public key.
  const idpPublicKey = crypto.createPublicKey(certificatePem);

  // InResponseTo must reference a login this org actually started (when the
  // IdP echoes it — IdP-initiated flows have none and are rejected for
  // SP-initiated logins).
  const root = parseXml(xml);
  const confirmationData = ((): Record<string, string> => {
    const node = findFirst(root, "saml:SubjectConfirmationData");
    return node?.attrs ?? {};
  })();
  const inResponseTo = confirmationData.InResponseTo ?? "";
  const pendingKey = `${PENDING_PREFIX}${params.organizationId}`;
  if (!inResponseTo || !(await redis.sismember(pendingKey, inResponseTo))) {
    throw new HttpError(
      400,
      "SAML response does not correspond to a login initiated by this organization",
      "IN_RESPONSE_TO_UNKNOWN"
    );
  }
  await redis.srem(pendingKey, inResponseTo);

  const verified = verifySignedAssertionSafe({
    responseXml: xml,
    idpPublicKey,
    expectedInResponseTo: inResponseTo,
    expectedAudience: spEntityId(params.organizationId),
    expectedRecipient: acsUrl(params.organizationId),
  });

  const email =
    (verified.nameId.includes("@") ? verified.nameId : "") ||
    verified.attributes.email ||
    verified.attributes.mail ||
    verified.attributes["urn:oid:0.9.2342.19200300.100.1.3"] ||
    "";
  if (!email) {
    throw new HttpError(
      400,
      "The SAML assertion carries no email address (NameID or mail attribute)",
      "SAML_NO_EMAIL"
    );
  }

  const user = await linkOrCreateUser({
    sub: verified.nameId,
    email: email.trim().toLowerCase(),
    emailVerified: true,
    name: verified.attributes.displayName || verified.attributes.name || "SAML User",
  });

  const sessionTokens = await issueSessionTokens(user);

  await recordAuditEvent({
    organizationId: params.organizationId,
    actor: user.email,
    action: "SAML_LOGIN",
    targetId: user.id,
    metadata: { email: user.email, nameId: verified.nameId },
  });

  return { ...sessionTokens, user };
}
