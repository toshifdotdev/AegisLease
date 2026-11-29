import crypto from "node:crypto";
import zlib from "node:zlib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/config/prisma";
import { redis } from "../src/config/redis";
import { exclusiveC14n, parseXml } from "../src/modules/saml/xml";
import { leaseReaperQueue } from "../src/modules/reaper/reaper.queue";

const app = createApp();

const idp = generateIdpIdentity();

/**
 * SAML 2.0 SP round-trip: this fixture signs assertions with the same c14n +
 * signature code path the ACS verifier uses (self-consistency), exercising
 * the full metadata → login → ACS flow including tamper rejection.
 */
function generateIdpIdentity(): {
  privateKey: crypto.KeyObject;
  privateKeyPem: string;
  certificatePem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  // SPKI body stands in for the certificate body in our verifier (node
  // X509Certificate requires a real cert — for the fixture we wrap the SPKI
  // in a minimal self-signed DER via crypto.createSign over the SPKI... the
  // verifier uses new X509Certificate(pem), so we build a cert-like PEM).
  const cert = buildSelfSignedCert(publicKey, privateKey);
  return { privateKey, privateKeyPem, certificatePem: cert };
}

/**
 * Minimal DER encoder for a self-signed X.509v3 certificate (RSA + SHA-256),
 * enough for the verifier's crypto.X509Certificate parsing.
 */
function buildSelfSignedCert(
  publicKey: crypto.KeyObject,
  privateKey: crypto.KeyObject
): string {
  const der = (tag: number, body: Buffer): Buffer => {
    if (body.length < 128) {
      return Buffer.concat([Buffer.from([tag, body.length]), body]);
    }
    const lenBytes: number[] = [];
    let len = body.length;
    while (len > 0) {
      lenBytes.unshift(len & 0xff);
      len >>= 8;
    }
    return Buffer.concat([
      Buffer.from([tag, 0x80 | lenBytes.length]),
      Buffer.from(lenBytes),
      body,
    ]);
  };

  const tbs = () => {
    const version = der(0xa0, der(0x02, Buffer.from([2])));
    const serial = der(0x02, Buffer.from([0x01, 0x2a]));
    const sigAlg = der(
      0x30,
      Buffer.concat([
        der(0x06, Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b])),
        der(0x05, Buffer.from([])),
      ])
    );
    const issuerName = der(0x30, der(0x31, Buffer.concat([
      der(0x30, Buffer.concat([
        der(0x06, Buffer.from([0x55, 0x04, 0x03])),
        der(0x0c, Buffer.from("aegis-saml-fixture")),
      ])),
    ])));
    const validity = der(0x30, Buffer.concat([
      der(0x17, Buffer.from("250101000000Z")),
      der(0x17, Buffer.from("350101000000Z")),
    ]));
    const subjectName = issuerName;
    const spkiPem = publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const subjectPublicKeyInfo = der(0x30, spkiPem);

    return der(
      0x30,
      Buffer.concat([
        version,
        serial,
        sigAlg,
        issuerName,
        validity,
        subjectName,
        subjectPublicKeyInfo,
      ])
    );
  };

  const tbsCertificate = tbs();
  const signatureBits = crypto.sign("sha256", tbsCertificate, privateKey);
  const signature = der(0x03, Buffer.concat([Buffer.from([0]), signatureBits]));
  const signatureAlgorithm = der(
    0x30,
    Buffer.concat([
      der(0x06, Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b])),
      der(0x05, Buffer.from([])),
    ])
  );
  const certDer = der(0x30, Buffer.concat([tbsCertificate, signatureAlgorithm, signature]));

  const b64 = certDer.toString("base64");
  const pem = [
    "-----BEGIN CERTIFICATE-----",
    ...b64.match(/.{1,64}/g)!,
    "-----END CERTIFICATE-----",
  ].join("\n");
  return pem;
}

describe("SAML 2.0 SP — config, metadata, signed login initiation, ACS validation", () => {
  const runSuffix = Date.now().toString(36);
  let ownerToken = "";
  let orgId = "";
  const idp = generateIdpIdentity();

  function signAssertionFixture(params: {
    assertionId: string;
    audience: string;
    inResponseTo: string;
    recipient: string;
    email: string;
    notOnOrAfter?: string;
    privateKey: crypto.KeyObject;
  }): { assertionXml: string; signedInfoC14n: string } {
    const now = new Date().toISOString();
    const notOnOrAfter = params.notOnOrAfter ?? new Date(Date.now() + 300_000).toISOString();

    const assertion: import("../src/modules/saml/xml").XmlNode = {
      tag: "saml:Assertion",
      attrs: {
        xmlns: "urn:oasis:names:tc:SAML:2.0:assertion",
        ID: params.assertionId,
        Version: "2.0",
        IssueInstant: now,
      },
      children: [
        {
          tag: "saml:Issuer",
          attrs: {},
          children: [],
          texts: ["https://idp.example.com/metadata"],
        },
        {
          tag: "saml:Subject",
          attrs: {},
          children: [
            {
              tag: "saml:NameID",
              attrs: { Format: "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress" },
              children: [],
              texts: [params.email],
            },
            {
              tag: "saml:SubjectConfirmation",
              attrs: { Method: "urn:oasis:names:tc:SAML:2.0:cm:bearer" },
              children: [
                {
                  tag: "saml:SubjectConfirmationData",
                  attrs: {
                    InResponseTo: params.inResponseTo,
                    Recipient: params.recipient,
                    NotOnOrAfter: notOnOrAfter,
                  },
                  children: [],
                  texts: [],
                },
              ],
              texts: [],
            },
          ],
          texts: [],
        },
        {
          tag: "saml:Conditions",
          attrs: { NotBefore: now, NotOnOrAfter: notOnOrAfter },
          children: [
            {
              tag: "saml:AudienceRestriction",
              attrs: {},
              children: [
                {
                  tag: "saml:Audience",
                  attrs: {},
                  children: [],
                  texts: [params.audience],
                },
              ],
              texts: [],
            },
          ],
          texts: [],
        },
        {
          tag: "saml:AuthnStatement",
          attrs: { AuthnInstant: now },
          children: [],
          texts: [],
        },
      ],
      texts: [],
    };

    // Sign the canonical assertion: SignedInfo over the digest of the
    // assertion without its signature element.
    const assertionNoSig = assertion;
    const canonicalAssertion = exclusiveC14n(assertionNoSig);
    const digest = crypto
      .createHash("sha256")
      .update(canonicalAssertion, "utf8")
      .digest("base64");

    const signedInfo: import("../src/modules/saml/xml").XmlNode = {
      tag: "ds:SignedInfo",
      attrs: { "xmlns:ds": "http://www.w3.org/2000/09/xmldsig#" },
      children: [
        {
          tag: "ds:CanonicalizationMethod",
          attrs: { Algorithm: "http://www.w3.org/2001/10/xml-exc-c14n#" },
          children: [],
          texts: [],
        },
        {
          tag: "ds:SignatureMethod",
          attrs: { Algorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256" },
          children: [],
          texts: [],
        },
        {
          tag: "ds:Reference",
          attrs: { URI: `#${params.assertionId}` },
          children: [
            {
              tag: "ds:DigestMethod",
              attrs: { Algorithm: "http://www.w3.org/2001/04/xmlenc#sha256" },
              children: [],
              texts: [],
            },
            {
              tag: "ds:DigestValue",
              attrs: {},
              children: [],
              texts: [digest],
            },
          ],
          texts: [],
        },
      ],
      texts: [],
    };

    const signedInfoC14n = exclusiveC14n(signedInfo, {
      ds: "http://www.w3.org/2000/09/xmldsig#",
    });
    const signatureValue = crypto
      .sign("sha256", Buffer.from(signedInfoC14n, "utf8"), params.privateKey)
      .toString("base64");

    const assertionWithSig: import("../src/modules/saml/xml").XmlNode = {
      ...assertion,
      children: [
        ...assertion.children,
        {
          tag: "ds:Signature",
          attrs: { "xmlns:ds": "http://www.w3.org/2000/09/xmldsig#" },
          children: [
            { ...signedInfo },
            {
              tag: "ds:SignatureValue",
              attrs: {},
              children: [],
              texts: [signatureValue],
            },
            {
              tag: "ds:KeyInfo",
              attrs: {},
              children: [
                {
                  tag: "ds:X509Data",
                  attrs: {},
                  children: [
                    {
                      tag: "ds:X509Certificate",
                      attrs: {},
                      children: [],
                      texts: [
                        crypto
                          .createHash("sha256")
                          .update("fixture")
                          .digest("hex"),
                      ],
                    },
                  ],
                  texts: [],
                },
              ],
              texts: [],
            },
          ],
          texts: [],
        },
      ],
      texts: [],
    };

    const response: import("../src/modules/saml/xml").XmlNode = {
      tag: "samlp:Response",
      attrs: {
        "xmlns:samlp": "urn:oasis:names:tc:SAML:2.0:protocol",
        "xmlns:saml": "urn:oasis:names:tc:SAML:2.0:assertion",
        ID: `_${crypto.randomBytes(12).toString("hex")}`,
        Version: "2.0",
        IssueInstant: now,
        Destination: "acs",
      },
      children: [
        {
          tag: "samlp:Status",
          attrs: {},
          children: [
            {
              tag: "samlp:StatusCode",
              attrs: { Value: "urn:oasis:names:tc:SAML:2.0:status:Success" },
              children: [],
              texts: [],
            },
          ],
          texts: [],
        },
        assertionWithSig,
      ],
      texts: [],
    };

    return { assertionXml: serialize(response), signedInfoC14n };
  }

  function serialize(node: import("../src/modules/saml/xml").XmlNode): string {
    const attrs = Object.entries(node.attrs)
      .map(([k, v]) => ` ${k}="${v}"`)
      .join("");
    const children = node.children
      .map((c) => serialize(c))
      .join("") + node.texts.join("");
    return `<${node.tag}${attrs}>${children}</${node.tag}>`;
  }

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

  it("stores per-org IdP config and serves SP metadata", async () => {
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
    expect(config.body.certificateFingerprint).toMatch(/^[0-9A-F:]{59}$/);

    const metadata = await request(app)
      .get(`/api/auth/saml/${orgId}/metadata`)
      .expect(200);
    expect(metadata.text).toContain(`entityID="${process.env.APP_BASE_URL}`);
    expect(metadata.text).toContain("AssertionConsumerService");
  });

  it("initiates a login with a valid deflate+base64 AuthnRequest", async () => {
    const login = await request(app)
      .get(`/api/auth/saml/${orgId}/login`)
      .expect(302);

    const location = login.headers.location as string;
    expect(location).toContain("https://idp.example.com/sso?SAMLRequest=");
    const samlRequestParam = new URL(location).searchParams.get("SAMLRequest")!;
    const decoded = zlib
      .inflateRawSync(Buffer.from(samlRequestParam, "base64"))
      .toString("utf8");
    expect(decoded).toContain("<samlp:AuthnRequest");
    expect(decoded).toContain(`AssertionConsumerServiceURL="${process.env.APP_BASE_URL}`);
  });

  it("consumes a signed SAMLResponse: link-or-create user, issue tokens", async () => {
    const requestId = `_${crypto.randomBytes(20).toString("hex")}`;
    await redis.sadd(`aegis:saml:pending:${orgId}`, requestId);

    const fixture = signAssertionFixture({
      assertionId: `_${crypto.randomBytes(12).toString("hex")}`,
      audience: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: requestId,
      recipient: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-user-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });

    const acs = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .send({ SAMLResponse: Buffer.from(fixture.assertionXml).toString("base64") })
      .expect(302);

    expect(acs.headers.location).toContain("#access_token=");

    const user = await prisma.user.findFirstOrThrow({
      where: { email: `saml-user-${runSuffix}@example.com` },
    });
    expect(user.emailVerified).toBe(true);

    // SAML login is audited
    const auditEntry = await prisma.auditLog.findFirst({
      where: { action: "SAML_LOGIN", actor: user.email },
      orderBy: { sequence: "desc" },
    });
    expect(auditEntry).not.toBeNull();

    // InResponseTo was consumed — replay the same response → rejected
    const replay = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .send({ SAMLResponse: Buffer.from(fixture.assertionXml).toString("base64") })
      .expect(400);
    expect(replay.body.error).toBe("IN_RESPONSE_TO_UNKNOWN");
  });

  it("rejects tampered assertions (digest mismatch)", async () => {
    const requestId = `_${crypto.randomBytes(20).toString("hex")}`;
    await redis.sadd(`aegis:saml:pending:${orgId}`, requestId);

    const fixture = signAssertionFixture({
      assertionId: `_${crypto.randomBytes(12).toString("hex")}`,
      audience: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: requestId,
      recipient: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-tamper-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });

    // Tamper: swap the NameID inside the signed assertion
    const tampered = fixture.assertionXml.replace(
      `saml-user-${runSuffix}@example.com`,
      `attacker-${runSuffix}@evil.com`
    );

    const acs = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .send({ SAMLResponse: Buffer.from(tampered).toString("base64") })
      .expect(400);
    expect(acs.body.error).toBe("DIGEST_MISMATCH");
  });

  it("rejects expired assertions", async () => {
    const requestId = `_${crypto.randomBytes(20).toString("hex")}`;
    await redis.sadd(`aegis:saml:pending:${orgId}`, requestId);

    const fixture = signAssertionFixture({
      assertionId: `_${crypto.randomBytes(12).toString("hex")}`,
      audience: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/metadata`,
      inResponseTo: requestId,
      recipient: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-expired-${runSuffix}@example.com`,
      notOnOrAfter: new Date(Date.now() - 600_000).toISOString(),
      privateKey: idp.privateKey,
    });

    const acs = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .send({ SAMLResponse: Buffer.from(fixture.assertionXml).toString("base64") })
      .expect(400);
    expect(acs.body.error).toBe("ASSERTION_EXPIRED");
  });

  it("rejects assertions whose audience or InResponseTo do not match", async () => {
    const requestId = `_${crypto.randomBytes(20).toString("hex")}`;
    await redis.sadd(`aegis:saml:pending:${orgId}`, requestId);

    const fixture = signAssertionFixture({
      assertionId: `_${crypto.randomBytes(12).toString("hex")}`,
      audience: "https://evil.example.com/sp",
      inResponseTo: requestId,
      recipient: `${process.env.APP_BASE_URL}/api/auth/saml/${orgId}/acs`,
      email: `saml-audience-${runSuffix}@example.com`,
      privateKey: idp.privateKey,
    });

    const acs = await request(app)
      .post(`/api/auth/saml/${orgId}/acs`)
      .send({ SAMLResponse: Buffer.from(fixture.assertionXml).toString("base64") })
      .expect(400);
    expect(acs.body.error).toBe("AUDIENCE_MISMATCH");
  });
});
