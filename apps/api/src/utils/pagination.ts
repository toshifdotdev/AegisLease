import { z } from "zod";

/**
 * Shared pagination contract for every list endpoint: `?offset=0&limit=50`
 * with a bounded page size, answered with a `pagination` block alongside the
 * existing array key so older clients keep working.
 */

const ListPaginationQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface ListPagination {
  offset: number;
  limit: number;
}

export function parseListPagination(query: unknown): ListPagination {
  const parsed = ListPaginationQuerySchema.safeParse(query ?? {});
  return parsed.success
    ? { offset: parsed.data.offset, limit: parsed.data.limit }
    : { offset: 0, limit: 50 };
}

export function buildPagination(total: number, offset: number, limit: number) {
  return {
    total,
    offset,
    limit,
    hasMore: offset + limit < total,
  };
}
