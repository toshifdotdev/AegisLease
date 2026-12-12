import crypto from "node:crypto";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import {
  hashPassword,
  sha256Hex,
  signAccessToken,
  generateRefreshToken,
} from "./crypto-auth";

const TWO_FACTOR_TICKET_PREFIX = "aegis:sso-2fa:";
const TWO_FACTOR_TICKET_TTL_SECONDS = 300;

/** What Google, GitHub, Microsoft, OIDC and SAML sign-in hand back to the browser. */
export type ExternalSignIn = { accessToken: string; refreshToken: string } | { twoFactorTicket: string };

/** The callback fragment for /oidc-complete: a session, or a ticket to finish with a second factor. */
export function signInFragment(result: ExternalSignIn) {
  return "twoFactorTicket" in result
    ? `two_factor=${encodeURIComponent(result.twoFactorTicket)}`
    : `access_token=${encodeURIComponent(result.accessToken)}&refresh_token=${encodeURIComponent(result.refreshToken)}`;
}

/** Reads (and on success removes) a second-factor ticket. Returns the user it belongs to. */
export async function takeTwoFactorTicket(ticket: string, consume: boolean): Promise<string | null> {
  const key = `${TWO_FACTOR_TICKET_PREFIX}${sha256Hex(ticket)}`;
  return consume ? redis.getdel(key) : redis.get(key);
}

/**
 * OIDC SSO — authorization-code flow with PKCE against any standard provider
 * (Okta, Entra ID, Google, GitLab, Auth0...). Implemented with node:crypto +
 * fetch against the provider's discovery document: identity is confirmed via
 * the provider's userinfo endpoint (the single-use code + PKCE verifier prove
 * the caller), so no JWT/JWKS verification machinery is required.
 *
 * Enabled when OIDC_ISSUER + OIDC_CLIENT_ID + OIDC_CLIENT_SECRET are all set.
 * Users are linked by verified email: existing accounts log in; new emails
 * get an account with a personal workspace (password unusable/unknown —
 * SSO-only).
 */

const OIDC_STATE_PREFIX = "aegis:oidc:state:";
const OIDC_STATE_TTL_SECONDS = 600;
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

interface OidcProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export function isOidcConfigured(): boolean {
  return Boolean(
    env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET
  );
}

let discoveryCache: {
  data: {
    authorization_endpoint: string;
    token_endpoint: string;
    userinfo_endpoint: string;
  };
  at: number;
} | null = null;

async function getDiscovery(): Promise<{
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
}> {
  if (discoveryCache && Date.now() - discoveryCache.at < DISCOVERY_TTL_MS) {
    return discoveryCache.data;
  }
  const response = await fetch(
    `${env.OIDC_ISSUER.replace(/\/+$/, "")}/.well-known/openid-configuration`,
    { signal: AbortSignal.timeout(10_000) }
  );
  if (!response.ok) {
    throw new HttpError(
      502,
      `OIDC discovery failed (HTTP ${response.status})`,
      "OIDC_DISCOVERY_FAILED"
    );
  }
  const data = (await response.json()) as {
    authorization_endpoint: string;
    token_endpoint: string;
    userinfo_endpoint: string;
  };
  discoveryCache = { data, at: Date.now() };
  return data;
}

function redirectUri(): string {
  return env.OIDC_REDIRECT_URI || `${env.APP_BASE_URL}/api/auth/oidc/callback`;
}

export async function startOidcAuthorization(): Promise<{
  authorizeUrl: string;
  state: string;
}> {
  if (!isOidcConfigured()) {
    throw new HttpError(
      503,
      "OIDC SSO is not configured on this deployment",
      "OIDC_NOT_CONFIGURED"
    );
  }

  const discovery = await getDiscovery();
  const state = crypto.randomBytes(24).toString("hex");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");

  await redis.set(
    `${OIDC_STATE_PREFIX}${state}`,
    JSON.stringify({ verifier }),
    "EX",
    OIDC_STATE_TTL_SECONDS
  );

  const authorizeUrl =
    `${discovery.authorization_endpoint}` +
    `?response_type=code` +
    `&client_id=${encodeURIComponent(env.OIDC_CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri())}` +
    `&scope=${encodeURIComponent("openid email profile")}` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    `&code_challenge_method=S256`;

  return { authorizeUrl, state };
}

async function exchangeCodeForTokens(
  code: string,
  verifier: string
): Promise<{ access_token: string }> {
  const discovery = await getDiscovery();
  const response = await fetch(discovery.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      client_id: env.OIDC_CLIENT_ID,
      client_secret: env.OIDC_CLIENT_SECRET,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new HttpError(
      502,
      `OIDC token exchange failed (HTTP ${response.status})`,
      "OIDC_TOKEN_EXCHANGE_FAILED"
    );
  }
  return (await response.json()) as { access_token: string };
}

async function fetchProfile(accessToken: string): Promise<OidcProfile> {
  const discovery = await getDiscovery();
  const response = await fetch(discovery.userinfo_endpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new HttpError(
      502,
      `OIDC userinfo failed (HTTP ${response.status})`,
      "OIDC_USERINFO_FAILED"
    );
  }
  const data = (await response.json()) as {
    sub: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (!data.email) {
    throw new HttpError(
      400,
      "The OIDC provider did not return an email address",
      "OIDC_NO_EMAIL"
    );
  }
  return {
    sub: data.sub,
    email: data.email.trim().toLowerCase(),
    emailVerified: data.email_verified === true,
    name: data.name ?? data.email,
  };
}

/**
 * An identity provider proves who someone is, but an account with two-factor
 * authentication still needs its second factor: otherwise anyone holding the
 * linked Google or GitHub account would skip it.
 */
export async function issueSessionTokens(user: { id: string; email: string; name: string }): Promise<ExternalSignIn> {
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { twoFactorEnabled: true, deactivatedAt: true } });
  if (!row || row.deactivatedAt) {
    throw new HttpError(403, "This account has been deactivated by your organization. Contact your administrator.", "ACCOUNT_DEACTIVATED");
  }
  if (row.twoFactorEnabled) {
    const ticket = `agl_2fa_${crypto.randomBytes(24).toString("hex")}`;
    await redis.set(`${TWO_FACTOR_TICKET_PREFIX}${sha256Hex(ticket)}`, user.id, "EX", TWO_FACTOR_TICKET_TTL_SECONDS);
    return { twoFactorTicket: ticket };
  }
  return createExternalSession(user);
}

/** Opens a session for a person whose identity (and second factor, if any) has been checked. */
export async function createExternalSession(user: { id: string; email: string; name: string }) {
  const refresh = generateRefreshToken();
  const session = await prisma.refreshSession.create({
    data: {
      userId: user.id,
      tokenHash: refresh.tokenHash,
      userAgent: "oidc-sso",
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
    select: { id: true },
  });
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    sid: session.id,
  });
  return { accessToken, refreshToken: refresh.rawToken };
}

export async function linkOrCreateUser(
  profile: OidcProfile
): Promise<{ id: string; email: string; name: string }> {
  const existing = await prisma.user.findUnique({
    where: { email: profile.email },
  });
  if (existing) {
    if (existing.deactivatedAt !== null) {
      throw new HttpError(
        403,
        "This account has been deactivated by your organization",
        "ACCOUNT_DEACTIVATED"
      );
    }
    return { id: existing.id, email: existing.email, name: existing.name };
  }

  // New SSO user: random unusable password (SSO-only), provider-verified email,
  // personal workspace — mirroring the password-registration flow.
  const passwordHash = await hashPassword(crypto.randomBytes(32).toString("hex"));

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: profile.email,
        name: profile.name.slice(0, 80),
        passwordHash,
        emailVerified: true,
      },
    });
    const organization = await tx.organization.create({
      data: {
        name: `${user.name}'s Workspace`,
        slug: `${user.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 30) || "workspace"}-${crypto.randomBytes(3).toString("hex")}`,
        planTier: "SPARK",
        members: { create: { userId: user.id, role: "OWNER" } },
      },
    });
    await recordAuditEvent(
      {
        organizationId: organization.id,
        actor: user.email,
        action: "ORG_CREATED",
        targetId: organization.id,
        metadata: { viaOidc: true },
      },
      tx
    );
    return user;
  });

  return { id: created.id, email: created.email, name: created.name };
}

export async function handleOidcCallback(
  code: string,
  state: string
): Promise<ExternalSignIn & { user: { id: string; email: string; name: string }; isNewUser: boolean }> {
  if (!isOidcConfigured()) {
    throw new HttpError(503, "OIDC SSO is not configured", "OIDC_NOT_CONFIGURED");
  }

  const stateKey = `${OIDC_STATE_PREFIX}${state}`;
  const rawVerifier = await redis.getdel(stateKey);
  if (!rawVerifier) {
    throw new HttpError(
      400,
      "This SSO login attempt is invalid, expired, or already used",
      "OIDC_STATE_INVALID"
    );
  }
  const { verifier } = JSON.parse(rawVerifier) as { verifier: string };

  const tokens = await exchangeCodeForTokens(code, verifier);
  const profile = await fetchProfile(tokens.access_token);
  if (!profile.emailVerified) {
    throw new HttpError(
      403,
      "The email address on your SSO account is not verified at the provider",
      "OIDC_EMAIL_NOT_VERIFIED"
    );
  }

  const existing = await prisma.user.findUnique({
    where: { email: profile.email },
  });
  const isNewUser = !existing;
  const user = await linkOrCreateUser(profile);

  const sessionTokens = await issueSessionTokens(user);

  await recordAuditEvent({
    organizationId: null,
    actor: user.email,
    action: "OIDC_LOGIN",
    targetId: user.id,
    metadata: { email: user.email, isNewUser },
  });

  return { ...sessionTokens, user, isNewUser };
}
