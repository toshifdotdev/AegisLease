import crypto from "node:crypto";
import { HttpError } from "../../utils/http-error";

/**
 * Minimal XML tooling for SAML response validation: a recursive element
 * parser, an Exclusive XML Canonicalization (exc-c14n) serializer, and an
 * XML-DSig signature verifier (RSA-SHA256, sha256/sha1 digests).
 *
 * Scope note: this implements the shapes produced by mainstream IdPs (Okta,
 * Entra ID, OneLogin, Google) — provider-compat testing before production is
 * required and flagged in docs/FEATURES.md.
 */

export interface XmlNode {
  /** Tag with namespace prefix as written, e.g. "samlp:Response". */
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Raw text segments directly under this element (whitespace preserved). */
  texts: string[];
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

function stripPrologue(xml: string): string {
  return xml
    .replace(/<\?xml[^>]*\?>/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!DOCTYPE[^>]*>/, "")
    .trim();
}

export function parseXml(xml: string): XmlNode {
  const clean = stripPrologue(xml);
  let pos = 0;

  function skipWs() {
    while (pos < clean.length && /\s/.test(clean[pos]!)) pos++;
  }

  function parseNode(): XmlNode | null {
    skipWs();
    if (clean[pos] !== "<") return null;
    pos++; // consume '<'
    if (clean.startsWith("?", pos) || clean.startsWith("!", pos)) {
      // declaration / PI / comment residue — skip to '>'
      const end = clean.indexOf(">", pos);
      pos = end + 1;
      return null;
    }
    let tag = "";
    while (pos < clean.length && !/[\s/>]/.test(clean[pos]!)) {
      tag += clean[pos]!;
      pos++;
    }
    const attrs: Record<string, string> = {};
    for (;;) {
      skipWs();
      if (clean.startsWith("/>", pos)) {
        pos += 2;
        return { tag, attrs, children: [], texts: [] };
      }
      if (clean[pos] === ">") {
        pos++;
        break;
      }
      let name = "";
      while (pos < clean.length && clean[pos] !== "=") {
        name += clean[pos]!;
        pos++;
      }
      pos++; // '='
      skipWs();
      const quote = clean[pos]!;
      pos++; // quote
      let value = "";
      while (pos < clean.length && clean[pos] !== quote) {
        value += clean[pos]!;
        pos++;
      }
      pos++; // quote
      attrs[name.trim()] = decodeEntities(value);
    }

    const node: XmlNode = { tag, attrs, children: [], texts: [] };
    let text = "";
    for (;;) {
      if (clean.startsWith("</", pos)) {
        const end = clean.indexOf(">", pos);
        pos = end + 1;
        if (text.length > 0) node.texts.push(text);
        return node;
      }
      if (clean.startsWith("<", pos)) {
        if (text.length > 0) {
          node.texts.push(text);
          text = "";
        }
        const child = parseNode();
        if (child) node.children.push(child);
      } else {
        text += clean[pos]!;
        pos++;
      }
    }
  }

  const root = parseNode();
  if (!root) {
    throw new Error("Invalid XML: no root element");
  }
  return root;
}

/** Finds the first descendant (depth-first) matching a local or full tag. */
export function findFirst(node: XmlNode, tag: string): XmlNode | null {
  if (node.tag === tag) return node;
  for (const child of node.children) {
    const hit = findFirst(child, tag);
    if (hit) return hit;
  }
  return null;
}

/** Finds every descendant matching a tag (depth-first). */
export function findAll(node: XmlNode, tag: string): XmlNode[] {
  const out: XmlNode[] = [];
  if (node.tag === tag) out.push(node);
  for (const child of node.children) out.push(...findAll(child, tag));
  return out;
}

export function textOf(node: XmlNode): string {
  return node.texts.join("");
}

function escapeText(value: string): string {
  return value
    .replace(/\r/g, "&#xD;")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;").replace(/\t/g, "&#x9;").replace(/\n/g, "&#xA;");
}

/**
 * Exclusive XML Canonicalization over a subtree.
 * - namespaces visibly used within the subtree are declared on the apex
 *   element (inherited ones included), sorted by prefix;
 * - attributes are sorted by name; xmlns declarations live with the element
 *   that introduces them;
 * - text is escaped and preserved verbatim (IdP pretty-printing is safe).
 */
export function exclusiveC14n(
  node: XmlNode,
  inheritedNs: Record<string, string> = {},
  isApex = true
): string {
  // collect namespaces visibly used in the subtree
  const usedPrefixes = new Set<string>();
  let usesDefaultNs = false;
  const ownNs: Record<string, string> = {};

  function scan(element: XmlNode): void {
    const [prefix, local] = element.tag.includes(":")
      ? (element.tag.split(":") as [string, string])
      : ["", element.tag];
    if (prefix) usedPrefixes.add(prefix);
    else usesDefaultNs = true;
    for (const [name] of Object.entries(element.attrs)) {
      if (name === "xmlns") continue;
      if (name.startsWith("xmlns:")) {
        ownNs[name.slice("xmlns:".length)] = element.attrs[name]!;
        continue;
      }
      if (name.startsWith("xml:")) continue; // xml: prefix is implicit
      const [attrPrefix] = name.includes(":")
        ? (name.split(":") as [string, string])
        : ["", name];
      if (attrPrefix) usedPrefixes.add(attrPrefix);
    }
    for (const child of element.children) scan(child);
  }
  scan(node);

  const declared = { ...inheritedNs, ...ownNs };
  const visible: string[] = [];
  for (const prefix of usedPrefixes) {
    if (declared[prefix] !== undefined) visible.push(prefix);
  }
  if (usesDefaultNs && inheritedNs[""] !== undefined) {
    visible.push("");
  }
  visible.sort();

  const apexTag = node.tag;
  let open = `<${apexTag}`;
  for (const prefix of visible) {
    open += ` xmlns${prefix ? ":" + prefix : ""}="${declared[prefix]!}"`;
  }
  const attrNames = Object.keys(node.attrs)
    .filter((name) => name !== "xmlns" && !name.startsWith("xmlns:"))
    .sort();
  for (const name of attrNames) {
    open += ` ${name}="${escapeAttr(node.attrs[name]!)}"`;
  }
  open += ">";

  let inner = "";
  for (const child of node.children) {
    inner += exclusiveC14n(child, { ...declared }, false);
  }
  for (const text of node.texts) {
    inner += escapeText(text);
  }

  return `${open}${inner}</${apexTag}>`;
}

// ── XML-DSig verification ────────────────────────────────────────────────────

const DIGEST_BY_URI: Record<string, string> = {
  "http://www.w3.org/2001/04/xmlenc#sha256": "sha256",
  "http://www.w3.org/2000/09/xmldsig#sha1": "sha1",
};

const SIGN_BY_URI: Record<string, string> = {
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256": "sha256",
  "http://www.w3.org/2000/09/xmldsig#rsa-sha1": "sha1",
};

export interface VerifiedAssertion {
  assertion: XmlNode;
  nameId: string;
  attributes: Record<string, string>;
}

/**
 * Verifies a signed assertion against the IdP certificate:
 * 1) the Signature's Reference digest must match the canonical assertion;
 * 2) SignedInfo's signature must verify with the IdP certificate;
 * 3) assertion conditions (window + audience) and InResponseTo are checked.
 */
export function verifySignedAssertion(params: {
  responseXml: string;
  idpCertificatePem: string;
  expectedInResponseTo: string;
  expectedAudience: string;
  expectedRecipient: string;
}): VerifiedAssertion {
  const root = parseXml(params.responseXml);
  const response = findAll(root, "samlp:Response")[0] ?? root;

  const statusCode = findFirst(response, "samlp:StatusCode");
  if (!statusCode || !statusCode.attrs.Value?.endsWith(":Success")) {
    throw new HttpErrorSaml("IdP reported a non-success status", "STATUS_NOT_SUCCESS");
  }

  const assertionNode = findFirst(response, "saml:Assertion");
  if (!assertionNode) {
    throw new HttpErrorSaml("SAML response carries no assertion", "ASSERTION_MISSING");
  }

  const signature = findFirst(assertionNode, "ds:Signature");
  if (!signature) {
    throw new HttpErrorSaml(
      "Assertion is not signed (require signed assertions)",
      "ASSERTION_UNSIGNED"
    );
  }

  const cert = new crypto.X509Certificate(params.idpCertificatePem);
  const publicKey = cert.publicKey;

  // 1. digest over the canonical assertion WITHOUT its signature element
  const assertionWithoutSig: XmlNode = {
    ...assertionNode,
    children: assertionNode.children.filter(
      (child) => child !== signature && child.tag !== "ds:Signature"
    ),
  };

  const signedInfo = findFirst(signature, "ds:SignedInfo");
  if (!signedInfo) throw new HttpErrorSaml("SignedInfo missing", "ASSERTION_UNSIGNED");

  const reference = findFirst(signedInfo, "ds:Reference");
  if (!reference) throw new HttpErrorSaml("Reference missing", "ASSERTION_UNSIGNED");
  const referenceUri = reference.attrs.URI ?? "";
  const assertionId = assertionNode.attrs.ID ?? "";
  if (referenceUri !== `#${assertionId}`) {
    throw new HttpErrorSaml(
      `Reference URI does not point at the assertion`,
      "REFERENCE_MISMATCH"
    );
  }

  const digestMethod = findFirst(reference, "ds:DigestMethod")?.attrs
    .Algorithm as string | undefined;
  const digestHash = digestMethod ? DIGEST_BY_URI[digestMethod] : undefined;
  if (!digestHash) {
    throw new HttpErrorSaml(
      `Unsupported digest method: ${digestMethod ?? "missing"}`,
      "UNSUPPORTED_DIGEST"
    );
  }

  const assertionCanonical = exclusiveC14n(assertionWithoutSig);
  const actualDigest = crypto.createHash(digestHash).update(assertionCanonical, "utf8").digest("base64");
  const expectedDigest = findFirst(reference, "ds:DigestValue")?.texts.join("") ?? "";
  if (actualDigest !== expectedDigest.trim()) {
    throw new HttpErrorSaml(
      "Assertion digest mismatch — content tampering",
      "DIGEST_MISMATCH"
    );
  }

  // 2. signature over the canonical SignedInfo, verified with the IdP key
  const signatureMethod = findFirst(signedInfo, "ds:SignatureMethod")?.attrs
    .Algorithm as string | undefined;
  const sigHash = signatureMethod ? SIGN_BY_URI[signatureMethod] : undefined;
  if (!sigHash) {
    throw new HttpErrorSaml(
      `Unsupported signature method: ${signatureMethod ?? "missing"}`,
      "UNSUPPORTED_SIGNATURE"
    );
  }
  const signedInfoCanonical = exclusiveC14n(signedInfo, {
    ds: "http://www.w3.org/2000/09/xmldsig#",
  });
  const signatureValue = textOf(
    findFirst(signature, "ds:SignatureValue") ?? {
      tag: "x",
      attrs: {},
      children: [],
      texts: [],
    }
  ).replace(/\s+/g, "");
  const signatureValid = crypto.verify(
    sigHash,
    Buffer.from(signedInfoCanonical, "utf8"),
    publicKey,
    Buffer.from(signatureValue, "base64")
  );
  if (!signatureValid) {
    throw new HttpErrorSaml(
      "Assertion signature did not verify with the IdP certificate",
      "SIGNATURE_INVALID"
    );
  }

  // 3. conditions + subject confirmation
  const conditions = findFirst(assertionNode, "saml:Conditions");
  if (conditions) {
    const skewMs = 90_000;
    const now = Date.now();
    if (conditions.attrs.NotBefore) {
      if (new Date(conditions.attrs.NotBefore).getTime() - skewMs > now) {
        throw new HttpErrorSaml("Assertion not yet valid", "NOT_YET_VALID");
      }
    }
    if (conditions.attrs.NotOnOrAfter) {
      if (now >= new Date(conditions.attrs.NotOnOrAfter).getTime() + skewMs) {
        throw new HttpErrorSaml("Assertion expired", "ASSERTION_EXPIRED");
      }
    }
    const audience = findFirst(conditions, "saml:Audience");
    if (
      audience &&
      textOf(audience).trim() !== params.expectedAudience
    ) {
      throw new HttpErrorSaml(
        "Assertion audience does not match this service provider",
        "AUDIENCE_MISMATCH"
      );
    }
  }

  const subjectConfirmationData = findFirst(
    assertionNode,
    "saml:SubjectConfirmationData"
  );
  if (subjectConfirmationData) {
    if (
      subjectConfirmationData.attrs.InResponseTo &&
      subjectConfirmationData.attrs.InResponseTo !==
        params.expectedInResponseTo
    ) {
      throw new HttpErrorSaml(
        "Assertion InResponseTo does not match this login attempt",
        "IN_RESPONSE_TO_MISMATCH"
      );
    }
    if (
      subjectConfirmationData.attrs.Recipient &&
      subjectConfirmationData.attrs.Recipient !== params.expectedRecipient
    ) {
      throw new HttpErrorSaml(
        "Assertion recipient does not match the ACS endpoint",
        "RECIPIENT_MISMATCH"
      );
    }
    if (subjectConfirmationData.attrs.NotOnOrAfter) {
      const notOnOrAfter = new Date(subjectConfirmationData.attrs.NotOnOrAfter).getTime();
      if (Date.now() >= notOnOrAfter + 90_000) {
        throw new HttpErrorSaml("Subject confirmation expired", "ASSERTION_EXPIRED");
      }
    }
  }

  const nameIdNode = findFirst(assertionNode, "saml:NameID");
  const attributes: Record<string, string> = {};
  const attributeStatement = findFirst(assertionNode, "saml:AttributeStatement");
  if (attributeStatement) {
    for (const attr of findAll(attributeStatement, "saml:Attribute")) {
      const value = findFirst(attr, "saml:AttributeValue");
      if (value) attributes[attr.attrs.Name ?? ""] = textOf(value).trim();
    }
  }
  const nameId = nameIdNode ? textOf(nameIdNode).trim() : "";

  return { assertion: assertionNode, nameId, attributes };
}


export class HttpErrorSaml extends Error {
  constructor(
    message: string,
    public readonly code: string
  ) {
    super(message);
  }
}

/** Wraps verifier rejections as 400 responses with machine-readable codes. */
export function assertSamlValid(fn: () => VerifiedAssertion): VerifiedAssertion {
  try {
    return fn();
  } catch (err) {
    if (err instanceof HttpErrorSaml) {
      throw new HttpError(400, err.message, err.code);
    }
    throw err;
  }
}

export function verifySignedAssertionSafe(params: {
  responseXml: string;
  idpCertificatePem: string;
  expectedInResponseTo: string;
  expectedAudience: string;
  expectedRecipient: string;
}): VerifiedAssertion {
  return assertSamlValid(() => verifySignedAssertion(params));
}
