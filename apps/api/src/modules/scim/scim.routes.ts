import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../utils/http-error";
import { scimAuthenticate } from "./scim.service";
import * as scimService from "./scim.service";

/**
 * SCIM 2.0 (RFC 7644) — /scim/v2 endpoints called by enterprise IdPs
 * (Okta, Entra ID, OneLogin) with a per-org bearer token (agl_scim_...).
 */

export const scimV2Router = Router();

scimV2Router.use(async (req, _res, next) => {
  try {
    req.scimPrincipal = await scimAuthenticate(req.headers.authorization);
    next();
  } catch (err) {
    next(err);
  }
});

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      scimPrincipal?: { organizationId: string; tokenId: string };
    }
  }
}

function actor(principal: { tokenId: string }): string {
  return `scim:${principal.tokenId}`;
}

function parseListQuery(req: { query: Record<string, unknown> }) {
  const query = z
    .object({
      startIndex: z.coerce.number().int().min(0).default(0),
      count: z.coerce.number().int().min(1).max(200).default(100),
      filter: z.string().optional(),
    })
    .parse(req.query);

  // Minimal SCIM filter support: `userName eq "..."` — the operation Entra
  // and Okta use during imports. Anything else is rejected explicitly.
  let filter: string | undefined;
  if (query.filter) {
    const match = /^userName eq "?([^"]+)"?$/i.exec(query.filter.trim());
    if (!match) {
      throw new HttpError(
        400,
        "Only the filter 'userName eq \"…\"' is supported",
        "SCIM_FILTER_UNSUPPORTED"
      );
    }
    filter = match[1]!.toLowerCase();
  }
  return { startIndex: query.startIndex, count: query.count, filter };
}

scimV2Router.get("/ServiceProviderConfig", (_req, res) => {
  res.json({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
    documentationUri: "https://github.com/toshifdotdev/AegisLease",
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: 200 },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [
      {
        type: "oauthbearertoken",
        name: "OAuth Bearer Token",
        description: "AegisLease SCIM token (agl_scim_...)",
        primary: true,
      },
    ],
  });
});

scimV2Router.get("/Users", async (req, res, next) => {
  try {
    const list = parseListQuery(req);
    res.json(
      await scimService.scimListUsers({
        principal: req.scimPrincipal!,
        filter: list.filter,
        startIndex: list.startIndex,
        count: list.count,
      })
    );
  } catch (err) {
    next(err);
  }
});

scimV2Router.get("/Users/:id", async (req, res, next) => {
  try {
    res.json(
      await scimService.scimGetUser({
        principal: req.scimPrincipal!,
        userId: z.string().uuid().parse(req.params.id),
      })
    );
  } catch (err) {
    next(err);
  }
});

scimV2Router.post("/Users", async (req, res, next) => {
  try {
    const resource = req.body as Record<string, unknown>;
    res.status(201).json(
      await scimService.scimCreateUser({
        principal: req.scimPrincipal!,
        resource,
        actor: actor(req.scimPrincipal!),
      })
    );
  } catch (err) {
    next(err);
  }
});

scimV2Router.put("/Users/:id", async (req, res, next) => {
  try {
    const resource = req.body as Record<string, unknown>;
    res.json(
      await scimService.scimUpdateUser({
        principal: req.scimPrincipal!,
        userId: z.string().uuid().parse(req.params.id),
        resource,
        actor: actor(req.scimPrincipal!),
      })
    );
  } catch (err) {
    next(err);
  }
});

scimV2Router.patch("/Users/:id", async (req, res, next) => {
  try {
    const body = z
      .object({
        Operations: z.array(
          z.object({
            op: z.string(),
            path: z.string().optional(),
            value: z.unknown().optional(),
          })
        ),
      })
      .parse(req.body);
    res.json(
      await scimService.scimPatchUser({
        principal: req.scimPrincipal!,
        userId: z.string().uuid().parse(req.params.id),
        operations: body.Operations,
        actor: actor(req.scimPrincipal!),
      })
    );
  } catch (err) {
    next(err);
  }
});

scimV2Router.delete("/Users/:id", async (req, res, next) => {
  try {
    res.json(
      await scimService.scimDeactivateViaDelete({
        principal: req.scimPrincipal!,
        userId: z.string().uuid().parse(req.params.id),
        actor: actor(req.scimPrincipal!),
      })
    );
  } catch (err) {
    next(err);
  }
});
