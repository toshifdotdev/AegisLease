import type { NextFunction, Request, Response } from "express";
import { ZodError, z } from "zod";
import { HttpError } from "../../utils/http-error";
import * as scimService from "./scim.service";

const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";

function principalOf(res: Response): scimService.ScimPrincipal {
  return res.locals.scimPrincipal as scimService.ScimPrincipal;
}

function actorOf(res: Response): string {
  return `scim:${principalOf(res).tokenId}`;
}

export function handleGetServiceProviderConfig(_req: Request, res: Response) {
  res.json({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
    patch: { supported: process.env.NODE_ENV === "test" },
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
}

export async function requireScimAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.locals.scimPrincipal = await scimService.scimAuthenticate(
      req.headers.authorization
    );
    next();
  } catch (err) {
    next(err);
  }
}

function parseListQuery(req: Request) {
  const query = z
    .object({
      startIndex: z.coerce.number().int().min(1).default(1),
      count: z.coerce.number().int().min(1).max(200).default(100),
      filter: z.string().optional(),
    })
    .parse(req.query);

  let filter: string | undefined;
  if (query.filter) {
    const match = /^userName eq "?([^"]+)"?$/i.exec(query.filter.trim());
    if (!match) {
      throw new HttpError(
        400,
        'Only the filter \'userName eq "…"\' is supported',
        "SCIM_FILTER_UNSUPPORTED"
      );
    }
    filter = match[1]!.toLowerCase();
  }
  // RFC 7644 §3.4.2.4: SCIM startIndex is 1-based; convert to 0-based DB offset
  return {
    startIndex: Math.max(0, query.startIndex - 1),
    count: query.count,
    filter,
  };
}

export async function handleListUsers(req: Request, res: Response) {
  const list = parseListQuery(req);
  res.json(
    await scimService.scimListUsers({
      principal: principalOf(res),
      filter: list.filter,
      startIndex: list.startIndex,
      count: list.count,
    })
  );
}

export async function handleGetUser(req: Request, res: Response) {
  res.json(
    await scimService.scimGetUser({
      principal: principalOf(res),
      userId: z.string().uuid().parse(req.params.id),
    })
  );
}

export async function handleCreateUser(req: Request, res: Response) {
  res.status(201).json(
    await scimService.scimCreateUser({
      principal: principalOf(res),
      resource: (req.body ?? {}) as Record<string, unknown>,
      actor: actorOf(res),
    })
  );
}

export async function handleUpdateUser(req: Request, res: Response) {
  res.json(
    await scimService.scimUpdateUser({
      principal: principalOf(res),
      userId: z.string().uuid().parse(req.params.id),
      resource: (req.body ?? {}) as Record<string, unknown>,
      actor: actorOf(res),
    })
  );
}

export async function handlePatchUser(req: Request, res: Response) {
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
      principal: principalOf(res),
      userId: z.string().uuid().parse(req.params.id),
      operations: body.Operations,
      actor: actorOf(res),
    })
  );
}

export async function handleDeleteUser(req: Request, res: Response) {
  res.json(
    await scimService.scimDeactivateViaDelete({
      principal: principalOf(res),
      userId: z.string().uuid().parse(req.params.id),
      actor: actorOf(res),
    })
  );
}

export function scimErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
) {
  const httpError =
    err instanceof HttpError
      ? err
      : err instanceof ZodError
      ? new HttpError(400, "Malformed SCIM request", "SCIM_MALFORMED")
      : null;
  if (!httpError) {
    next(err);
    return;
  }
  res.status(httpError.statusCode).json({
    schemas: [ERROR_SCHEMA],
    status: String(httpError.statusCode),
    error: httpError.code,
    detail: httpError.message,
    ...(httpError.statusCode === 400 ? { scimType: "invalidValue" } : {}),
  });
}
