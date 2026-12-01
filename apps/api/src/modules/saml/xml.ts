import crypto from "node:crypto";
import { HttpError } from "../../utils/http-error";

/**
 * Dependency-free XML parser, W3C Canonicalizer (exc-c14n & c14n-20010315),
 * and XML-DSig RSA-SHA256/512 verifier for SAML 2.0 Service Provider ACS.
 *
 * Elements are located strictly by (namespace URI, local name) so responses
 * written with any prefixes (`saml:`, `saml2:`, `ds:`, `dsig:`, or AD FS
 * default-namespace unprefixed elements) are handled uniformly.
 *
 * Explicit scope & caveat:
 *   - Supports enveloped RSA-SHA256 and RSA-SHA512 signatures (SHA-1 rejected).
 *   - Does NOT support encrypted assertions or arbitrary XPath transforms.
 *   - Provider-compatibility testing against the target IdP (Okta, Entra ID,
 *     Google Workspace, Ping, OneLogin) is required before production rollout.
 */

export const NS_SAML_ASSERTION = "urn:oasis:names:tc:SAML:2.0:assertion";
export const NS_SAML_PROTOCOL = "urn:oasis:names:tc:SAML:2.0:protocol";
export const NS_XMLDSIG = "http://www.w3.org/2000/09/xmldsig#";
export const NS_EXC_C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";

const URI_EXC_C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
const URI_INC_C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const URI_ENVELOPED_SIGNATURE =
  "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

const DIGEST_ALGORITHMS: Record<string, string> = {
  "http://www.w3.org/2001/04/xmlenc#sha256": "sha256",
  "http://www.w3.org/2001/04/xmlenc#sha512": "sha512",
};

const SIGNATURE_ALGORITHMS: Record<string, string> = {
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256": "sha256",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512": "sha512",
};

const STATUS_SUCCESS = "urn:oasis:names:tc:SAML:2.0:status:Success";
const SUBJECT_CONFIRMATION_BEARER = "urn:oasis:names:tc:SAML:2.0:cm:bearer";
const MAX_XML_DEPTH = 64;
const ALLOWED_CLOCK_SKEW_MS = 90_000;

export type C14nMode = "exclusive" | "inclusive";

export type XmlContent =
  | { kind: "text"; value: string }
  | { kind: "node"; node: XmlNode };

export interface XmlNode {
  tag: string;
  ns: string | null;
  local: string;
  attrs: Record<string, string>;
  ownNs: Record<string, string>;
  inScopeNs: Record<string, string>;
  content: XmlContent[];
}

export class XmlError extends Error {
  public readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "XmlError";
    this.code = code;
  }
}

function malformed(message: string): never {
  throw new XmlError(message, "XML_MALFORMED");
}

function reject(message: string, code: string): never {
  throw new XmlError(message, code);
}

function decodeEntities(value: string): string {
  if (!value.includes("&")) {
    return value;
  }
  const decoded = value.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g,
    (_whole: string, entity: string) => {
      if (entity.startsWith("#")) {
        const isHex = entity[1] === "x" || entity[1] === "X";
        const codePoint = isHex
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        const isXmlChar =
          Number.isFinite(codePoint) &&
          (codePoint >= 0x20 ||
            codePoint === 0x9 ||
            codePoint === 0xa ||
            codePoint === 0xd) &&
          codePoint <= 0x10ffff &&
          !(codePoint >= 0xd800 && codePoint <= 0xdfff);
        if (!isXmlChar) {
          malformed("Invalid character reference in XML");
        }
        return String.fromCodePoint(codePoint);
      }
      switch (entity) {
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "amp":
          return "&";
        case "quot":
          return '"';
        default:
          return "'";
      }
    }
  );
  if (/&[A-Za-z][A-Za-z0-9]*;/.test(decoded)) {
    malformed("Undeclared entity in XML");
  }
  return decoded;
}

export function parseXml(xml: string): XmlNode {
  if (typeof xml !== "string" || xml.length === 0) {
    malformed("Empty XML document");
  }
  const src = xml.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const len = src.length;
  let pos = 0;

  const skipWhitespace = (): void => {
    while (pos < len && (src[pos] === " " || src[pos] === "\n" || src[pos] === "\t")) {
      pos++;
    }
  };

  const skipMisc = (): void => {
    for (;;) {
      skipWhitespace();
      if (src.startsWith("<!--", pos)) {
        const end = src.indexOf("-->", pos + 4);
        if (end === -1) malformed("Unterminated comment");
        pos = end + 3;
      } else if (src.startsWith("<?", pos)) {
        const end = src.indexOf("?>", pos + 2);
        if (end === -1) malformed("Unterminated processing instruction");
        pos = end + 2;
      } else if (src.startsWith("<!DOCTYPE", pos)) {
        // Reject DOCTYPE with internal subset entities to eliminate XXE/Billion Laughs
        let depth = 0;
        let closed = false;
        pos += 9;
        for (; pos < len; pos++) {
          const ch = src[pos];
          if (ch === "[") malformed("DOCTYPE internal subsets are forbidden");
          else if (ch === "]") depth--;
          else if (ch === ">" && depth === 0) {
            pos++;
            closed = true;
            break;
          }
        }
        if (!closed) malformed("Unterminated DOCTYPE");
      } else {
        return;
      }
    }
  };

  const parseElement = (
    inherited: Record<string, string>,
    depth: number
  ): XmlNode => {
    if (depth > MAX_XML_DEPTH) malformed("XML document is nested too deeply");
    if (pos >= len || src[pos] !== "<") malformed("Expected an element");
    pos++;

    const nameStart = pos;
    while (pos < len && !/[\s/>]/.test(src[pos]!)) pos++;
    const tag = src.slice(nameStart, pos);
    if (!/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(tag)) malformed("Invalid element name");

    const rawAttrs: Record<string, string> = {};
    let selfClosing = false;
    for (;;) {
      skipWhitespace();
      if (pos >= len) malformed(`Unexpected end of document inside <${tag}>`);
      if (src.startsWith("/>", pos)) {
        pos += 2;
        selfClosing = true;
        break;
      }
      const ch = src[pos]!;
      if (ch === ">") {
        pos++;
        break;
      }
      const attrStart = pos;
      while (pos < len && !/[\s=/>]/.test(src[pos]!)) pos++;
      const attrName = src.slice(attrStart, pos);
      if (attrName.length === 0) malformed(`Unexpected character inside <${tag}>`);
      skipWhitespace();
      if (src[pos] !== "=") malformed(`Attribute "${attrName}" has no value`);
      pos++;
      skipWhitespace();
      const quote = src[pos]!;
      if (quote !== '"' && quote !== "'") malformed("Attribute value must be quoted");
      pos++;
      const valueStart = pos;
      while (pos < len && src[pos] !== quote) pos++;
      if (pos >= len) malformed("Unterminated attribute value");
      const rawValue = src.slice(valueStart, pos);
      pos++;
      if (Object.prototype.hasOwnProperty.call(rawAttrs, attrName)) {
        malformed(`Duplicate attribute "${attrName}"`);
      }
      rawAttrs[attrName] = decodeEntities(rawValue);
    }

    const ownNs: Record<string, string> = {};
    const attrs: Record<string, string> = {};
    for (const [name, value] of Object.entries(rawAttrs)) {
      if (name === "xmlns") ownNs[""] = value;
      else if (name.startsWith("xmlns:")) ownNs[name.slice("xmlns:".length)] = value;
      else attrs[name] = value;
    }
    const inScopeNs: Record<string, string> = { ...inherited, ...ownNs };
    const colonIndex = tag.indexOf(":");
    const prefix = colonIndex === -1 ? "" : tag.slice(0, colonIndex);
    if (prefix !== "" && prefix !== "xml" && inScopeNs[prefix] === undefined) {
      malformed(`Unbound namespace prefix "${prefix}" on <${tag}>`);
    }

    const node: XmlNode = {
      tag,
      ns: prefix === "xml" ? "http://www.w3.org/XML/1998/namespace" : (inScopeNs[prefix] ?? null),
      local: colonIndex === -1 ? tag : tag.slice(colonIndex + 1),
      attrs,
      ownNs,
      inScopeNs,
      content: [],
    };
    if (selfClosing) return node;

    for (;;) {
      if (pos >= len) malformed(`Unexpected end of document: <${tag}> is never closed`);
      if (src.startsWith("</", pos)) {
        pos += 2;
        const closeStart = pos;
        while (pos < len && src[pos] !== ">") pos++;
        if (pos >= len) malformed("Unterminated closing tag");
        const closingName = src.slice(closeStart, pos).trim();
        pos++;
        if (closingName !== tag) {
          malformed(
            `Mismatched closing tag: expected </${tag}>, found </${closingName}>`
          );
        }
        return node;
      }
      if (src.startsWith("<!--", pos)) {
        const end = src.indexOf("-->", pos + 4);
        if (end === -1) malformed("Unterminated comment");
        pos = end + 3;
      } else if (src.startsWith("<![CDATA[", pos)) {
        const end = src.indexOf("]]>", pos + 9);
        if (end === -1) malformed("Unterminated CDATA section");
        node.content.push({ kind: "text", value: src.slice(pos + 9, end) });
        pos = end + 3;
      } else if (src.startsWith("<?", pos)) {
        const end = src.indexOf("?>", pos + 2);
        if (end === -1) malformed("Unterminated processing instruction");
        pos = end + 2;
      } else if (src[pos] === "<") {
        node.content.push({
          kind: "node",
          node: parseElement(inScopeNs, depth + 1),
        });
      } else {
        const textStart = pos;
        while (pos < len && src[pos] !== "<") pos++;
        node.content.push({
          kind: "text",
          value: decodeEntities(src.slice(textStart, pos)),
        });
      }
    }
  };

  skipMisc();
  if (pos >= len || src[pos] !== "<") malformed("XML document has no root element");
  const root = parseElement({}, 0);
  skipMisc();
  if (pos < len) malformed("Unexpected content after the root element");
  return root;
}

function isElement(node: XmlNode, ns: string | null, local: string): boolean {
  return node.ns === ns && node.local === local;
}

export function childElements(
  node: XmlNode,
  ns: string | null,
  local: string
): XmlNode[] {
  const found: XmlNode[] = [];
  for (const item of node.content) {
    if (item.kind === "node" && isElement(item.node, ns, local)) found.push(item.node);
  }
  return found;
}

export function firstChild(
  node: XmlNode,
  ns: string | null,
  local: string
): XmlNode | null {
  return childElements(node, ns, local)[0] ?? null;
}

export function textOf(node: XmlNode): string {
  let text = "";
  for (const item of node.content) {
    if (item.kind === "text") text += item.value;
  }
  return text;
}

// ── W3C Canonicalization (exc-c14n + c14n-20010315) ──────────────────────────

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#xD;");
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

function visiblyUtilizedPrefixes(node: XmlNode, inclusivePrefixes: Set<string>): Set<string> {
  const used = new Set<string>();
  const colonIdx = node.tag.indexOf(":");
  const tagPrefix = colonIdx === -1 ? "" : node.tag.slice(0, colonIdx);
  used.add(tagPrefix);

  for (const attrName of Object.keys(node.attrs)) {
    const attrColon = attrName.indexOf(":");
    if (attrColon !== -1) {
      const p = attrName.slice(0, attrColon);
      if (p !== "xml") used.add(p);
    }
  }

  for (const p of inclusivePrefixes) {
    if (p === "#default") used.add("");
    else used.add(p);
  }
  return used;
}

function compareC14nAttributes(
  aName: string,
  bName: string,
  inScopeNs: Record<string, string>
): number {
  const aColon = aName.indexOf(":");
  const bColon = bName.indexOf(":");
  const aNs =
    aColon === -1
      ? ""
      : aName.slice(0, aColon) === "xml"
      ? "http://www.w3.org/XML/1998/namespace"
      : (inScopeNs[aName.slice(0, aColon)] ?? "");
  const bNs =
    bColon === -1
      ? ""
      : bName.slice(0, bColon) === "xml"
      ? "http://www.w3.org/XML/1998/namespace"
      : (inScopeNs[bName.slice(0, bColon)] ?? "");

  if (aNs !== bNs) return aNs < bNs ? -1 : 1;
  const aLocal = aColon === -1 ? aName : aName.slice(aColon + 1);
  const bLocal = bColon === -1 ? bName : bName.slice(bColon + 1);
  return aLocal < bLocal ? -1 : aLocal > bLocal ? 1 : 0;
}

function serializeCanonical(
  node: XmlNode,
  mode: C14nMode,
  inclusivePrefixes: Set<string>,
  renderedNs: Record<string, string>,
  isApex: boolean
): string {
  const nextRenderedNs: Record<string, string> = { ...renderedNs };
  const nsToEmit: Array<[string, string]> = [];

  if (mode === "exclusive") {
    const used = visiblyUtilizedPrefixes(node, inclusivePrefixes);
    for (const prefix of used) {
      const uri = node.inScopeNs[prefix] ?? "";
      const prevUri = renderedNs[prefix] ?? "";
      if (prefix === "") {
        if (uri !== prevUri) {
          nsToEmit.push(["", uri]);
          nextRenderedNs[""] = uri;
        }
      } else if (uri && uri !== prevUri) {
        nsToEmit.push([prefix, uri]);
        nextRenderedNs[prefix] = uri;
      }
    }
  } else {
    const sourceNs = isApex ? node.inScopeNs : node.ownNs;
    for (const [prefix, uri] of Object.entries(sourceNs)) {
      const prevUri = renderedNs[prefix] ?? "";
      if (uri !== prevUri) {
        nsToEmit.push([prefix, uri]);
        nextRenderedNs[prefix] = uri;
      }
    }
  }

  nsToEmit.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  let output = `<${node.tag}`;
  for (const [prefix, uri] of nsToEmit) {
    const decl = prefix ? `xmlns:${prefix}` : "xmlns";
    output += ` ${decl}="${escapeAttribute(uri)}"`;
  }

  const sortedAttrs = Object.keys(node.attrs).sort((a, b) =>
    compareC14nAttributes(a, b, node.inScopeNs)
  );
  for (const name of sortedAttrs) {
    output += ` ${name}="${escapeAttribute(node.attrs[name]!)}"`;
  }
  output += ">";

  for (const item of node.content) {
    output +=
      item.kind === "text"
        ? escapeText(item.value)
        : serializeCanonical(item.node, mode, inclusivePrefixes, nextRenderedNs, false);
  }
  return `${output}</${node.tag}>`;
}

export function canonicalizeXml(
  node: XmlNode,
  mode: C14nMode = "exclusive",
  inclusivePrefixList: string[] = []
): string {
  return serializeCanonical(
    node,
    mode,
    new Set(inclusivePrefixList.filter(Boolean)),
    {},
    true
  );
}

function isCanonicalizationUri(uri: string): boolean {
  return (
    uri.replace(/#WithComments$/, "#") === URI_EXC_C14N ||
    uri.replace(/#WithComments$/, "") === URI_INC_C14N
  );
}

function canonicalizationModeFromUri(uri: string): C14nMode {
  if (uri.replace(/#WithComments$/, "#") === URI_EXC_C14N) return "exclusive";
  return "inclusive";
}

function extractInclusivePrefixes(methodOrTransformNode: XmlNode | null): string[] {
  if (!methodOrTransformNode) return [];
  const incNode = firstChild(
    methodOrTransformNode,
    NS_EXC_C14N,
    "InclusiveNamespaces"
  );
  const rawList = incNode?.attrs.PrefixList?.trim();
  if (!rawList) return [];
  return rawList.split(/\s+/).filter(Boolean);
}

export function parseSamlTime(value: string | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value)) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function base64DigestEquals(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface VerifiedAssertion {
  assertionId: string;
  issuer: string;
  nameId: string;
  attributes: Record<string, string>;
}

function locateAssertion(response: XmlNode): XmlNode {
  const assertions = childElements(response, NS_SAML_ASSERTION, "Assertion");
  if (assertions.length === 0) {
    if (childElements(response, NS_SAML_ASSERTION, "EncryptedAssertion").length > 0) {
      reject(
        "Encrypted SAML assertions are not supported — configure the IdP to sign (not encrypt) assertions",
        "ENCRYPTED_ASSERTION_UNSUPPORTED"
      );
    }
    reject("SAML response carries no assertion", "ASSERTION_MISSING");
  }
  if (assertions.length > 1) {
    reject(
      "SAML response carries more than one assertion",
      "MULTIPLE_ASSERTIONS_UNSUPPORTED"
    );
  }
  return assertions[0]!;
}

/**
 * Extracts the SP-initiated request ID (`InResponseTo`) from either the
 * Assertion's `<SubjectConfirmationData>` or the outer `<Response>` element,
 * ensuring they match when both are present.
 */
export function extractInResponseTo(responseXml: string): string | null {
  const root = parseXml(responseXml);
  if (!isElement(root, NS_SAML_PROTOCOL, "Response")) {
    reject("Root element is not a SAML Response", "NOT_A_SAML_RESPONSE");
  }

  const responseLevel = root.attrs.InResponseTo?.trim() || null;
  const assertions = childElements(root, NS_SAML_ASSERTION, "Assertion");
  let subjectLevel: string | null = null;

  if (assertions.length === 1) {
    const subject = firstChild(assertions[0]!, NS_SAML_ASSERTION, "Subject");
    if (subject) {
      for (const conf of childElements(
        subject,
        NS_SAML_ASSERTION,
        "SubjectConfirmation"
      )) {
        const dataNode = firstChild(
          conf,
          NS_SAML_ASSERTION,
          "SubjectConfirmationData"
        );
        if (dataNode?.attrs.InResponseTo) {
          subjectLevel = dataNode.attrs.InResponseTo.trim();
          break;
        }
      }
    }
  }

  if (responseLevel && subjectLevel && responseLevel !== subjectLevel) {
    reject(
      "Response InResponseTo disagrees with SubjectConfirmationData InResponseTo",
      "IN_RESPONSE_TO_MISMATCH"
    );
  }

  return subjectLevel ?? responseLevel;
}

export function verifySignedAssertion(params: {
  responseXml: string;
  idpPublicKey: crypto.KeyObject;
  expectedIssuer?: string;
  expectedInResponseTo: string;
  expectedAudience: string;
  expectedRecipient: string;
  nowMs?: number;
}): VerifiedAssertion {
  const root = parseXml(params.responseXml);
  if (!isElement(root, NS_SAML_PROTOCOL, "Response")) {
    reject("Root element is not a SAML Response", "NOT_A_SAML_RESPONSE");
  }

  if (
    root.attrs.Destination !== undefined &&
    root.attrs.Destination !== params.expectedRecipient
  ) {
    reject(
      "SAML Response Destination does not match this ACS endpoint",
      "DESTINATION_MISMATCH"
    );
  }

  if (
    root.attrs.InResponseTo !== undefined &&
    root.attrs.InResponseTo !== params.expectedInResponseTo
  ) {
    reject(
      "SAML Response InResponseTo does not match the initiated login request",
      "IN_RESPONSE_TO_MISMATCH"
    );
  }

  const statusCode = firstChild(
    firstChild(root, NS_SAML_PROTOCOL, "Status") ?? root,
    NS_SAML_PROTOCOL,
    "StatusCode"
  );
  if (statusCode?.attrs.Value !== STATUS_SUCCESS) {
    reject("The identity provider reported a non-success status", "STATUS_NOT_SUCCESS");
  }

  const assertion = locateAssertion(root);
  const signature = firstChild(assertion, NS_XMLDSIG, "Signature");
  if (!signature) {
    reject(
      "Assertion is not signed — signed assertions are required",
      "ASSERTION_UNSIGNED"
    );
  }

  const signedInfo = firstChild(signature, NS_XMLDSIG, "SignedInfo");
  if (!signedInfo) reject("Signature has no SignedInfo", "ASSERTION_UNSIGNED");

  if (params.idpPublicKey.asymmetricKeyType !== "rsa") {
    reject("Only RSA signing certificates are supported", "UNSUPPORTED_SIGNATURE");
  }
  const signatureHash =
    SIGNATURE_ALGORITHMS[
      firstChild(signedInfo, NS_XMLDSIG, "SignatureMethod")?.attrs.Algorithm ?? ""
    ];
  if (!signatureHash) {
    reject(
      "Unsupported signature method (only RSA-SHA256 and RSA-SHA512 are accepted)",
      "UNSUPPORTED_SIGNATURE"
    );
  }

  const c14nMethodNode = firstChild(signedInfo, NS_XMLDSIG, "CanonicalizationMethod");
  const canonicalizationUri = c14nMethodNode?.attrs.Algorithm ?? "";
  if (!isCanonicalizationUri(canonicalizationUri)) {
    reject("Unsupported canonicalization algorithm", "UNSUPPORTED_CANONICALIZATION");
  }
  const signedInfoMode = canonicalizationModeFromUri(canonicalizationUri);
  const signedInfoPrefixes = extractInclusivePrefixes(c14nMethodNode);

  // ── 1. Reference & Digest Verification ─────────────────────────────────────
  const references = childElements(signedInfo, NS_XMLDSIG, "Reference");
  if (references.length !== 1) {
    reject("SignedInfo must contain exactly one Reference", "ASSERTION_UNSIGNED");
  }
  const reference = references[0]!;
  const assertionId = assertion.attrs.ID ?? "";
  if (!assertionId) {
    reject("Signed assertion carries no ID attribute", "ASSERTION_MALFORMED");
  }
  if ((reference.attrs.URI ?? "") !== `#${assertionId}`) {
    reject("Signature reference does not point at the assertion", "REFERENCE_MISMATCH");
  }

  const transformsNode = firstChild(reference, NS_XMLDSIG, "Transforms");
  const transformNodes = transformsNode
    ? childElements(transformsNode, NS_XMLDSIG, "Transform")
    : [];
  const transforms = transformNodes.map((t) => t.attrs.Algorithm ?? "");

  if (
    transforms.some(
      (uri) => uri !== URI_ENVELOPED_SIGNATURE && !isCanonicalizationUri(uri)
    )
  ) {
    reject("Unsupported signature transform", "UNSUPPORTED_TRANSFORM");
  }
  const c14nTransformNode =
    transformNodes.find((t) => isCanonicalizationUri(t.attrs.Algorithm ?? "")) ?? null;
  const assertionC14nUri = c14nTransformNode?.attrs.Algorithm;
  const assertionMode = assertionC14nUri
    ? canonicalizationModeFromUri(assertionC14nUri)
    : "exclusive";
  const assertionPrefixes = extractInclusivePrefixes(c14nTransformNode);
  const removesSignature =
    transforms.length === 0 || transforms.includes(URI_ENVELOPED_SIGNATURE);

  const digestHash =
    DIGEST_ALGORITHMS[
      firstChild(reference, NS_XMLDSIG, "DigestMethod")?.attrs.Algorithm ?? ""
    ];
  if (!digestHash) {
    reject(
      "Unsupported digest method (only SHA-256 and SHA-512 are accepted)",
      "UNSUPPORTED_DIGEST"
    );
  }

  const digestValueNode = firstChild(reference, NS_XMLDSIG, "DigestValue");
  const expectedDigest = digestValueNode
    ? textOf(digestValueNode).replace(/\s+/g, "")
    : "";
  if (!expectedDigest) reject("DigestValue is missing", "ASSERTION_UNSIGNED");

  const assertionForDigest: XmlNode = removesSignature
    ? {
        ...assertion,
        content: assertion.content.filter(
          (item) =>
            !(item.kind === "node" && isElement(item.node, NS_XMLDSIG, "Signature"))
        ),
      }
    : assertion;

  const actualDigest = crypto
    .createHash(digestHash)
    .update(
      canonicalizeXml(assertionForDigest, assertionMode, assertionPrefixes),
      "utf8"
    )
    .digest("base64");
  if (!base64DigestEquals(actualDigest, expectedDigest)) {
    reject(
      "Assertion digest mismatch — the signed content was altered",
      "DIGEST_MISMATCH"
    );
  }

  // ── 2. RSA Signature Verification over Canonical SignedInfo ────────────────
  const signatureValueNode = firstChild(signature, NS_XMLDSIG, "SignatureValue");
  const signatureValue = signatureValueNode
    ? textOf(signatureValueNode).replace(/\s+/g, "")
    : "";
  let signatureValid = false;
  try {
    signatureValid = crypto.verify(
      signatureHash,
      Buffer.from(
        canonicalizeXml(signedInfo, signedInfoMode, signedInfoPrefixes),
        "utf8"
      ),
      { key: params.idpPublicKey, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(signatureValue, "base64")
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    reject(
      "Assertion signature did not verify with the identity provider's signing key",
      "SIGNATURE_INVALID"
    );
  }

  // ── 3. Issuer, Conditions & Bearer SubjectConfirmation ─────────────────────
  const issuerNode = firstChild(assertion, NS_SAML_ASSERTION, "Issuer");
  const issuer = issuerNode ? textOf(issuerNode).trim() : "";
  if (params.expectedIssuer && issuer !== params.expectedIssuer) {
    reject(
      `Assertion Issuer "${issuer}" does not match configured IdP Entity ID`,
      "ISSUER_MISMATCH"
    );
  }

  const now = params.nowMs ?? Date.now();
  const conditions = firstChild(assertion, NS_SAML_ASSERTION, "Conditions");
  if (!conditions) {
    reject("Assertion carries no Conditions element", "ASSERTION_MALFORMED");
  }

  const notBefore = conditions.attrs.NotBefore
    ? parseSamlTime(conditions.attrs.NotBefore)
    : null;
  const notOnOrAfter = conditions.attrs.NotOnOrAfter
    ? parseSamlTime(conditions.attrs.NotOnOrAfter)
    : null;
  if (
    (conditions.attrs.NotBefore !== undefined && notBefore === null) ||
    (conditions.attrs.NotOnOrAfter !== undefined && notOnOrAfter === null)
  ) {
    reject("Assertion carries malformed validity timestamps", "ASSERTION_MALFORMED");
  }
  if (notBefore !== null && notBefore - ALLOWED_CLOCK_SKEW_MS > now) {
    reject("Assertion is not yet valid", "NOT_YET_VALID");
  }
  if (notOnOrAfter !== null && notOnOrAfter + ALLOWED_CLOCK_SKEW_MS <= now) {
    reject("Assertion has expired", "ASSERTION_EXPIRED");
  }

  const audiences = childElements(
    conditions,
    NS_SAML_ASSERTION,
    "AudienceRestriction"
  ).flatMap((restriction) =>
    childElements(restriction, NS_SAML_ASSERTION, "Audience").map((audience) =>
      textOf(audience).trim()
    )
  );
  if (audiences.length === 0 || !audiences.includes(params.expectedAudience)) {
    reject(
      "Assertion was issued for a different service provider",
      "AUDIENCE_MISMATCH"
    );
  }

  const subject = firstChild(assertion, NS_SAML_ASSERTION, "Subject");
  if (!subject) reject("Assertion carries no Subject", "ASSERTION_MALFORMED");

  let subjectConfirmed = false;
  for (const confirmation of childElements(
    subject,
    NS_SAML_ASSERTION,
    "SubjectConfirmation"
  )) {
    if (
      confirmation.attrs.Method !== undefined &&
      confirmation.attrs.Method !== SUBJECT_CONFIRMATION_BEARER
    ) {
      continue;
    }
    const dataNode = firstChild(
      confirmation,
      NS_SAML_ASSERTION,
      "SubjectConfirmationData"
    );
    if (!dataNode) continue;
    if (
      !params.expectedInResponseTo ||
      dataNode.attrs.InResponseTo !== params.expectedInResponseTo
    ) {
      continue;
    }
    if (dataNode.attrs.Recipient !== params.expectedRecipient) continue;
    const expiresAt = parseSamlTime(dataNode.attrs.NotOnOrAfter);
    if (expiresAt === null || expiresAt + ALLOWED_CLOCK_SKEW_MS <= now) continue;
    const validFrom = dataNode.attrs.NotBefore
      ? parseSamlTime(dataNode.attrs.NotBefore)
      : null;
    if (dataNode.attrs.NotBefore !== undefined && validFrom === null) continue;
    if (validFrom !== null && validFrom - ALLOWED_CLOCK_SKEW_MS > now) continue;
    subjectConfirmed = true;
    break;
  }
  if (!subjectConfirmed) {
    reject(
      "Subject confirmation is missing, expired, or does not match this login attempt",
      "SUBJECT_CONFIRMATION_INVALID"
    );
  }

  const nameIdNode = firstChild(subject, NS_SAML_ASSERTION, "NameID");

  const attributes: Record<string, string> = {};
  for (const statement of childElements(
    assertion,
    NS_SAML_ASSERTION,
    "AttributeStatement"
  )) {
    for (const attribute of childElements(statement, NS_SAML_ASSERTION, "Attribute")) {
      const name = (attribute.attrs.Name ?? "").trim().toLowerCase();
      if (!name || attributes[name] !== undefined) continue;
      const valueNode = firstChild(attribute, NS_SAML_ASSERTION, "AttributeValue");
      attributes[name] = valueNode ? textOf(valueNode).trim() : "";
    }
  }

  return {
    assertionId,
    issuer,
    nameId: nameIdNode ? textOf(nameIdNode).trim() : "",
    attributes,
  };
}

export function verifySignedAssertionSafe(params: {
  responseXml: string;
  idpPublicKey: crypto.KeyObject;
  expectedIssuer?: string;
  expectedInResponseTo: string;
  expectedAudience: string;
  expectedRecipient: string;
  nowMs?: number;
}): VerifiedAssertion {
  try {
    return verifySignedAssertion(params);
  } catch (err) {
    if (err instanceof XmlError) {
      throw new HttpError(400, err.message, err.code);
    }
    throw new HttpError(400, "SAML response could not be processed", "SAML_MALFORMED");
  }
}

export function extractInResponseToSafe(responseXml: string): string | null {
  try {
    return extractInResponseTo(responseXml);
  } catch (err) {
    if (err instanceof XmlError) {
      throw new HttpError(400, err.message, err.code);
    }
    throw new HttpError(400, "SAML response could not be processed", "SAML_MALFORMED");
  }
}
