import crypto from "node:crypto";
import zlib from "node:zlib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import {
  NS_SAML_ASSERTION,
  canonicalizeXml,
  childElements,
  parseXml,
} from "../src/modules/saml/xml";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  if (len < 0x100) return Buffer.from([0x81, len]);
  return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
}

function derWrap(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
}

/**
 * Generates a real 2048-bit RSA keypair and an RFC 5280 self-signed X.509v3
 * DER/PEM certificate (`sha256WithRSAEncryption`) parseable by both
 * `crypto.createPublicKey` and `new crypto.X509Certificate`.
 */
function generateIdpIdentity(commonName = "idp.example.com"): {
  privateKey: crypto.KeyObject;
  publicKeyPem: string;
  certificatePem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const sha256WithRsaAlg = derWrap(
    0x30,
    Buffer.from("06092a864886f70d01010b0500", "hex")
  );
  const nameSeq = derWrap(
    0x30,
    derWrap(
      0x31,
      derWrap(
        0x30,
        Buffer.concat([
          Buffer.from("0603550403", "hex"),
          derWrap(0x0c, Buffer.from(commonName, "utf8")),
        ])
      )
    )
  );
  const validitySeq = derWrap(
    0x30,
    Buffer.concat([
      derWrap(0x17, Buffer.from("250101000000Z", "ascii")),
      derWrap(0x17, Buffer.from("350101000000Z", "ascii")),
    ])
  );
  const spkiDer = publicKey.export({ type: "spki", format: "der" });

  const tbsCert = derWrap(
    0x30,
    Buffer.concat([
      Buffer.from("a003020102020101", "hex"),
      sha256WithRsaAlg,
      nameSeq,
      validitySeq,
      nameSeq,
      spkiDer,
    ])
  );

  const signature = crypto.sign("sha256", tbsCert, privateKey);
  const certDer = derWrap(
    0x30,
    Buffer.concat([
      tbsCert,
      sha256WithRsaAlg,
      derWrap(0x03, Buffer.concat([Buffer.from([0x00]), signature])),
    ])
  );

  const b64Lines = certDer.toString("base64").match(/.{1,64}/g) ?? [];
  const certificatePem = [
    "-----BEGIN CERTIFICATE-----",
    ...b64Lines,
    "-----END CERTIFICATE-----",
  ].join("\n");

  // Sanity check that Node's X509Certificate parser accepts our DER certificate
  const parsedX509 = new crypto.X509Certificate(certificatePem);
  expect(parsedX509.subject).toContain(commonName);

  return {
    privateKey,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    certificatePem,
  };
}

interface BuildSignedResponseOptions {
  assertionId?: string;
  issuer?: string;
  audience: string;
  inResponseTo: string;
  recipient: string;
  destination?: string;
  email: string;
  displayName?: string;
  notOnOrAfter?: string;
  defaultNamespaceStyle?: boolean;
  privateKey: crypto.KeyObject;
}

/**
 * Builds realistic SAML 2.0 XML (either `saml:`-prefixed Okta/Entra style with
 * `xsi:type="xs:string"` attributes OR AD FS unprefixed default-namespace style),
 * canonicalizes with W3C exc-c14n, computes the SHA-256 Reference digest, and
 * signs `<ds:SignedInfo>` with RSA-SHA256.
 */
function buildSignedSamlResponseXml(opts: BuildSignedResponseOptions): string {
  const nowIso = new Date().toISOString();
  const expiresIso =
    opts.notOnOrAfter ?? new Date(Date.now() + 300_000).toISOString();
  const assertionId =
    opts.assertionId ?? `_${crypto.randomBytes(14).toString("hex")}`;
  const responseId = `_${crypto.randomBytes(14).toString("hex")}`;
  const issuer = opts.issuer ?? "https://idp.example.com/metadata";
  const destination = opts.destination ?? opts.recipient;
  const displayName = opts.displayName ?? "Ada Lovelace";

  const unsignedResponseXml = opts.defaultNamespaceStyle
    ? `<Response xmlns="urn:oasis:names:tc:SAML:2.0:protocol" ID="${responseId}" Version="2.0" IssueInstant="${nowIso}" Destination="${destination}" InResponseTo="${opts.inResponseTo}">` +
      `<Status><StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></Status>` +
      `<Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="${nowIso}">` +
      `<Issuer>${issuer}</Issuer>` +
      `<Subject>` +
      `<NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${opts.email}</NameID>` +
      `<SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
      `<SubjectConfirmationData InResponseTo="${opts.inResponseTo}" Recipient="${opts.recipient}" NotOnOrAfter="${expiresIso}"/>` +
      `</SubjectConfirmation>` +
      `</Subject>` +
      `<Conditions NotBefore="${nowIso}" NotOnOrAfter="${expiresIso}">` +
      `<AudienceRestriction><Audience>${opts.audience}</Audience></AudienceRestriction>` +
      `</Conditions>` +
      `<AttributeStatement>` +
      `<Attribute Name="displayName"><AttributeValue>${displayName}</AttributeValue></Attribute>` +
      `</AttributeStatement>` +
      `</Assertion>` +
      `</Response>`
    : `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema" ID="${responseId}" Version="2.0" IssueInstant="${nowIso}" Destination="${destination}" InResponseTo="${opts.inResponseTo}">` +
      `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
      `<saml:Assertion ID="${assertionId}" Version="2.0" IssueInstant="${nowIso}">` +
      `<saml:Issuer>${issuer}</saml:Issuer>` +
      `<saml:Subject>` +
      `<saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${opts.email}</saml:NameID>` +
      `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
      `<saml:SubjectConfirmationData InResponseTo="${opts.inResponseTo}" Recipient="${opts.recipient}" NotOnOrAfter="${expiresIso}"/>` +
      `</saml:SubjectConfirmation>` +
      `</saml:Subject>` +
      `<saml:Conditions NotBefore="${nowIso}" NotOnOrAfter="${expiresIso}">` +
      `<saml:AudienceRestriction><saml:Audience>${opts.audience}</saml:Audience></saml:AudienceRestriction>` +
      `</saml:Conditions>` +
      `<saml:AuthnStatement AuthnInstant="${nowIso}"/>` +
      `<saml:AttributeStatement>` +
      `<saml:Attribute Name="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name">` +
      `<saml:AttributeValue xsi:type="xs:string">${displayName}</saml:AttributeValue>` +
      `</saml:Attribute>` +
      `</saml:AttributeStatement>` +
      `</saml:Assertion>` +
      `</samlp:Response>`;

  const parsedDoc = parseXml(unsignedResponseXml);
  const assertionNode = childElements(parsedDoc, NS_SAML_ASSERTION, "Assertion")[0]!;
  const canonicalAssertion = canonicalizeXml(assertionNode, "exclusive");
  const digestBase64 = crypto
    .createHash("sha256")
    .update(canonicalAssertion, "utf8")
    .digest("base64");

  const signedInfoXml =
    `<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/>` +
    `<ds:Reference URI="#${assertionId}">` +
    `<ds:Transforms>` +
    `<ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>` +
    `<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>` +
    `</ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>` +
    `<ds:DigestValue>${digestBase64}</ds:DigestValue>` +
    `</ds:Reference>` +
    `</ds:SignedInfo>`;

  const canonicalSignedInfo = canonicalizeXml(parseXml(signedInfoXml), "exclusive");
  const signatureValue = crypto
    .sign("sha256", Buffer.from(canonicalSignedInfo, "utf8"), opts.privateKey)
    .toString("base64");

  const signatureXml =
    `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    signedInfoXml.replace(` xmlns:ds="http://www.w3.org/2000/09/xmldsig#"`, "") +
    `<ds:SignatureValue>${signatureValue}</ds:SignatureValue>` +
    `</ds:Signature>`;

  const closeTag = opts.defaultNamespaceStyle ? "</Assertion>" : "</saml:Assertion>";
  return unsignedResponseXml.replace(closeTag, `${signatureXml}${closeTag}`);
}

describe("SAML 2.0 SP — X.509 config, SP metadata, redirect login & XML-DSig ACS verification", () => {
  const runSuffix = Date.now().toString(36);
  const idp = generateIdpIdentity();
  const rogueIdp = generateIdpIdentity("rogue.idp.invalid");

  let ownerToken = "";
  let orgId = "";

  beforeAll(async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .send({
        email: `saml-owner-${runSuffix}@aegislease.dev`,
        password: "UniqueSamlPass33!",
        name: "SAML Owner",
        organizationName: `SamlOrg-${runSuffix}`,
      })
      .expect(201);
    ownerToken = reg.body.accessToken;
    orgId = reg.body.organization.id;

    // SAML sign-in is included from Shield up.
    await prisma.organization.update({
      where: { id: orgId },
      data: { planTier: "SHIELD" },
    });
  });

  afterAll(async () => {
    await leaseReaperQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("stores real X.509 CERTIFICATE PEM IdP config, computes SHA-256 thumbprint, and serves SP metadata", async () => {
    // Rejects plain http:// non-localhost SSO URL
    await request(app)
      .post(`/api/orgs/${orgId}/saml/config`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        idpEntityId: "https://idp.example.com/metadata",
        ssoUrl: "http://idp.example.com/sso",
        certificate: idp.certificatePem,
      })
      .expect(400);

    await request(app)
      .post(`/api/orgs/${orgId}/saml/config`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        idpEntityId: "https://idp.example.com/metadata",
        ssoUrl: "https://idp.example.com/sso",
        certificate: idp.certificatePem,
      })
      .expect(200);

    const config = await request(app)
      .get(`/api/orgs/${orgId}/saml/config`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .expect(200);

    expect(config.body.configured).toBe(true);
    expect(config.body.certificateFingerprint).toMatch(
      /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/
    );

    const metadata = await request(app)
      .get(`/api/auth/saml/${orgId}/metadata`)
      .expect(200);
    expect(metadata.headers["content-type"]).toContain(
      "application/samlmetadata+xml"
    );
    expect(metadata.text).toContain(`entityID="${env.APP_BASE_URL}`);
    expect(metadata.text).toContain("WantAssertionsSigned=\"true\"");
  });

  it("initiates SP-initiated login with deflate+base64 AuthnRequest and consumes signed ACS response (prefixed + default-ns)", async () => {
    // 1. Start real SP-initiated login -> extract actual request ID from deflated AuthnRequest
    const login = await request(app)
      .get(`/api/auth/saml/${orgId}/login`)
      .expect(302);

    const location = login.headers.location as string;
    expect(location).toContain("https://idp.example.com/sso?SAMLRequest=");
    const samlRequestParam = new URL(location).searchParams.get("SAMLRequest")!;
    const authnXml = zlib
      .inflateRawSync(Buffer.from(samlRequestParam, "base64"))
      .toString("utf8");

    expect(authnXml).toContain("<samlp:AuthnRequest");
    const idMatch = /ID="(_[0-9a-f]+)"/.exec(authnXml);
    expect(idMatch).not.toBeNull();
    const requestId = idMatch![1]!;

    // 2. Submit signed Okta/Entra-style form-encoded SAMLResponse
    const responseXml = buildSignedSamlResponseXml({
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: requestId,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-user-${runSuffix}@example.com`,
      displayName: "Grace Hopper",
      privateKey: idp.privateKey,
    });

    const acs = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(responseXml, "utf8").toString("base64") })
      .expect(302);

    expect(acs.headers.location).toContain("#access_token=");

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: `saml-user-${runSuffix}@example.com` },
    });
    expect(user.emailVerified).toBe(true);
    expect(user.name).toBe("Grace Hopper");

    const membership = await prisma.orgMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId: user.id } },
    });
    expect(membership?.role).toBe("DEVELOPER");

    const auditEntry = await prisma.auditLog.findFirst({
      where: { organizationId: orgId, action: "SAML_LOGIN", actor: user.email },
    });
    expect(auditEntry).not.toBeNull();

    // 3. Replaying the exact same SAMLResponse fails immediately
    const replay = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(responseXml, "utf8").toString("base64") })
      .expect(400);
    expect(replay.body.error).toBe("IN_RESPONSE_TO_UNKNOWN");

    // 4. Also accepts AD FS default-namespace unprefixed signed assertions
    const login2 = await request(app).get(`/api/auth/saml/${orgId}/login`).expect(302);
    const req2Xml = zlib
      .inflateRawSync(
        Buffer.from(new URL(login2.headers.location!).searchParams.get("SAMLRequest")!, "base64")
      )
      .toString("utf8");
    const reqId2 = /ID="(_[0-9a-f]+)"/.exec(req2Xml)![1]!;

    const adfsXml = buildSignedSamlResponseXml({
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: reqId2,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-adfs-${runSuffix}@example.com`,
      defaultNamespaceStyle: true,
      privateKey: idp.privateKey,
    });

    await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(adfsXml, "utf8").toString("base64") })
      .expect(302);
  });

  it("rejects tampered NameID (DIGEST_MISMATCH) and wrong IdP key (SIGNATURE_INVALID)", async () => {
    const requestId1 = `_${crypto.randomBytes(20).toString("hex")}`;
    const requestId2 = `_${crypto.randomBytes(20).toString("hex")}`;
    await redis.sadd(`aegis:saml:pending:${orgId}`, requestId1, requestId2);

    const validXml = buildSignedSamlResponseXml({
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: requestId1,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `victim-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });

    const tamperedXml = validXml.replace(
      `victim-${runSuffix}@example.com`,
      `attacker-${runSuffix}@evil.com`
    );

    const tamperRes = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(tamperedXml, "utf8").toString("base64") })
      .expect(400);
    expect(tamperRes.body.error).toBe("DIGEST_MISMATCH");

    const rogueSignedXml = buildSignedSamlResponseXml({
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: requestId2,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `rogue-${runSuffix}@example.com`,
      privateKey: rogueIdp.privateKey,
    });

    const sigRes = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(rogueSignedXml, "utf8").toString("base64") })
      .expect(400);
    expect(sigRes.body.error).toBe("SIGNATURE_INVALID");
  });

  it("rejects expired assertions, wrong audience, wrong issuer, and deactivated users", async () => {
    const [r1, r2, r3, r4] = Array.from({ length: 4 }, () =>
      `_${crypto.randomBytes(20).toString("hex")}`
    );
    await redis.sadd(`aegis:saml:pending:${orgId}`, r1!, r2!, r3!, r4!);

    // 1. Expired
    const expiredXml = buildSignedSamlResponseXml({
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: r1!,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `exp-${runSuffix}@example.com`,
      notOnOrAfter: new Date(Date.now() - 600_000).toISOString(),
      privateKey: idp.privateKey,
    });
    const expRes = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(expiredXml, "utf8").toString("base64") })
      .expect(400);
    expect(expRes.body.error).toBe("ASSERTION_EXPIRED");

    // 2. Wrong Audience
    const wrongAudXml = buildSignedSamlResponseXml({
      audience: "https://other-sp.example.com/metadata",
      inResponseTo: r2!,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `aud-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });
    const audRes = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(wrongAudXml, "utf8").toString("base64") })
      .expect(400);
    expect(audRes.body.error).toBe("AUDIENCE_MISMATCH");

    // 3. Wrong Issuer
    const wrongIssXml = buildSignedSamlResponseXml({
      issuer: "https://untrusted-idp.example.com/metadata",
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: r3!,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `iss-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });
    const issRes = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(wrongIssXml, "utf8").toString("base64") })
      .expect(400);
    expect(issRes.body.error).toBe("ISSUER_MISMATCH");

    // 4. Deactivated user cannot bypass SCIM offboarding via SAML SSO
    await prisma.user.update({
      where: { email: `saml-user-${runSuffix}@example.com` },
      data: { deactivatedAt: new Date() },
    });
    const deactivatedXml = buildSignedSamlResponseXml({
      audience: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: r4!,
      recipient: `${env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-user-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });
    const deactRes = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .type("form")
      .send({ SAMLResponse: Buffer.from(deactivatedXml, "utf8").toString("base64") })
      .expect(403);
    expect(deactRes.body.error).toBe("ACCOUNT_DEACTIVATED");
  });
});
