import crypto from "node:crypto";
import { env } from "../../config/env";
import { prisma } from "../../config/prisma";
import { redis } from "../../config/redis";
import { HttpError } from "../../utils/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { issueSessionTokens, linkOrCreateUser } from "./oidc.service";
import { syncProviderAvatar } from "../media/avatars.service";

export type SocialOAuthProvider = "google" | "github" | "microsoft";

const OAUTH_STATE_PREFIX = "aegis:oauth:state:";
const OAUTH_STATE_TTL_SECONDS = 600;

const PROVIDER_LABELS: Record<SocialOAuthProvider, string> = {
  google: "Google",
  github: "GitHub",
  microsoft: "Microsoft",
};

function readOAuthCredentials(provider: SocialOAuthProvider): {
  clientId: string;
  clientSecret: string;
} {
  if (provider === "google") {
    return {
      clientId: (process.env.GOOGLE_CLIENT_ID ?? env.GOOGLE_CLIENT_ID).trim(),
      clientSecret: (
        process.env.GOOGLE_CLIENT_SECRET ?? env.GOOGLE_CLIENT_SECRET
      ).trim(),
    };
  }
  if (provider === "microsoft") {
    return {
      clientId: (
        process.env.MICROSOFT_CLIENT_ID ?? env.MICROSOFT_CLIENT_ID
      ).trim(),
      clientSecret: (
        process.env.MICROSOFT_CLIENT_SECRET ?? env.MICROSOFT_CLIENT_SECRET
      ).trim(),
    };
  }
  return {
    clientId: (process.env.GITHUB_CLIENT_ID ?? env.GITHUB_CLIENT_ID).trim(),
    clientSecret: (
      process.env.GITHUB_CLIENT_SECRET ?? env.GITHUB_CLIENT_SECRET
    ).trim(),
  };
}

function buildCallbackUrl(provider: SocialOAuthProvider): string {
  const apiOrigin = (
    process.env.NEXT_PUBLIC_API_URL ?? `http://localhost:${env.API_PORT}`
  ).replace(/\/+$/, "");
  return `${apiOrigin}/api/auth/oauth/${provider}/callback`;
}

export async function startSocialOAuth(provider: SocialOAuthProvider): Promise<{
  authorizeUrl: string;
  state: string;
}> {
  const creds = readOAuthCredentials(provider);
  if (!creds.clientId || !creds.clientSecret) {
    const label = PROVIDER_LABELS[provider];
    const envPrefix = provider.toUpperCase();
    throw new HttpError(
      503,
      `${label} sign-in is not configured on this server. Set ${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET in .env.`,
      "OAUTH_NOT_CONFIGURED"
    );
  }

  const state = crypto.randomBytes(24).toString("hex");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");

  await redis.set(
    `${OAUTH_STATE_PREFIX}${state}`,
    JSON.stringify({ provider, verifier }),
    "EX",
    OAUTH_STATE_TTL_SECONDS
  );

  const redirectUri = buildCallbackUrl(provider);

  if (provider === "google") {
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return {
      authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
    };
  }

  if (provider === "microsoft") {
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      response_mode: "query",
      scope: "openid profile email User.Read",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    return {
      authorizeUrl: `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`,
      state,
    };
  }

  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    scope: "read:user user:email",
    state,
  });
  return {
    authorizeUrl: `https://github.com/login/oauth/authorize?${params.toString()}`,
    state,
  };
}

export async function completeSocialOAuthCallback(
  provider: SocialOAuthProvider,
  code: string,
  state: string
): Promise<{
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string };
}> {
  const creds = readOAuthCredentials(provider);
  if (!creds.clientId || !creds.clientSecret) {
    throw new HttpError(
      503,
      "OAuth provider is not configured",
      "OAUTH_NOT_CONFIGURED"
    );
  }

  const rawState = await redis.getdel(`${OAUTH_STATE_PREFIX}${state}`);
  if (!rawState) {
    throw new HttpError(
      400,
      "OAuth login state expired or was already used",
      "OAUTH_STATE_INVALID"
    );
  }

  const parsedState = JSON.parse(rawState) as {
    provider: SocialOAuthProvider;
    verifier: string;
  };
  if (parsedState.provider !== provider) {
    throw new HttpError(400, "OAuth provider mismatch", "OAUTH_STATE_INVALID");
  }

  const redirectUri = buildCallbackUrl(provider);
  let email = "";
  let name = "";
  let emailVerified = false;
  let sub = "";
  // Profile picture URL from Google or GitHub (Microsoft's needs a separate Graph call).
  let picture: string | null = null;
  let microsoftAccessToken: string | undefined;

  if (provider === "google") {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        code_verifier: parsedState.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) {
      throw new HttpError(
        502,
        "Google token exchange failed",
        "OAUTH_EXCHANGE_FAILED"
      );
    }
    const tokenJson = (await tokenRes.json()) as { access_token: string };

    const profileRes = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!profileRes.ok) {
      throw new HttpError(
        502,
        "Google userinfo lookup failed",
        "OAUTH_PROFILE_FAILED"
      );
    }
    const profile = (await profileRes.json()) as {
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    sub = profile.sub;
    email = (profile.email ?? "").trim().toLowerCase();
    emailVerified = profile.email_verified === true;
    name = profile.name?.trim() || email;
    picture = profile.picture ?? null;
  } else if (provider === "microsoft") {
    const tokenRes = await fetch(
      "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          redirect_uri: redirectUri,
          code_verifier: parsedState.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!tokenRes.ok) {
      throw new HttpError(
        502,
        "Microsoft token exchange failed",
        "OAUTH_EXCHANGE_FAILED"
      );
    }
    const tokenJson = (await tokenRes.json()) as { access_token: string };
    microsoftAccessToken = tokenJson.access_token;

    const profileRes = await fetch(
      "https://graph.microsoft.com/oidc/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!profileRes.ok) {
      throw new HttpError(
        502,
        "Microsoft userinfo lookup failed",
        "OAUTH_PROFILE_FAILED"
      );
    }
    const profile = (await profileRes.json()) as {
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    sub = profile.sub;
    email = (profile.email ?? "").trim().toLowerCase();
    // Account linking requires evidence of mailbox ownership.
    emailVerified = profile.email_verified === true;
    name = profile.name?.trim() || email;
  } else {
    const tokenRes = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!tokenRes.ok) {
      throw new HttpError(
        502,
        "GitHub token exchange failed",
        "OAUTH_EXCHANGE_FAILED"
      );
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      throw new HttpError(
        502,
        "GitHub did not return an access token",
        "OAUTH_EXCHANGE_FAILED"
      );
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "AegisLease-Auth",
    };
    const [userRes, emailsRes] = await Promise.all([
      fetch("https://api.github.com/user", {
        headers: ghHeaders,
        signal: AbortSignal.timeout(10_000),
      }),
      fetch("https://api.github.com/user/emails", {
        headers: ghHeaders,
        signal: AbortSignal.timeout(10_000),
      }),
    ]);

    if (!userRes.ok || !emailsRes.ok) {
      throw new HttpError(
        502,
        "GitHub profile lookup failed",
        "OAUTH_PROFILE_FAILED"
      );
    }

    const ghUser = (await userRes.json()) as {
      id: number;
      login: string;
      name?: string | null;
      avatar_url?: string | null;
    };
    const ghEmails = (await emailsRes.json()) as Array<{
      email: string;
      primary: boolean;
      verified: boolean;
    }>;
    const primaryVerified =
      ghEmails.find((e) => e.primary && e.verified) ??
      ghEmails.find((e) => e.verified);

    sub = String(ghUser.id);
    email = (primaryVerified?.email ?? "").trim().toLowerCase();
    emailVerified = Boolean(primaryVerified?.verified);
    name = ghUser.name?.trim() || ghUser.login;
    picture = ghUser.avatar_url ?? null;
  }

  if (!email || !emailVerified) {
    throw new HttpError(
      403,
      `No verified email address was returned by ${PROVIDER_LABELS[provider]}`,
      "OAUTH_EMAIL_NOT_VERIFIED"
    );
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  const isNewUser = !existing;
  const user = await linkOrCreateUser({
    sub,
    email,
    emailVerified: true,
    name,
  });

  const sessionTokens = await issueSessionTokens(user);
  // Copy the provider's profile picture in the background; it never delays or fails sign-in.
  void syncProviderAvatar(user.id, provider, { pictureUrl: picture, accessToken: microsoftAccessToken });

  await recordAuditEvent({
    organizationId: null,
    actor: user.email,
    action: "OIDC_LOGIN",
    targetId: user.id,
    metadata: { provider, email: user.email, isNewUser },
  });

  return { ...sessionTokens, user };
}
