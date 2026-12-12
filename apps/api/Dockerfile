# syntax=docker/dockerfile:1

# ──────────────────────────────────────────────────────────────────────────────
# AegisLease API — production multi-stage image
# Build from the repository root (context includes the npm workspaces):
#   docker build -f apps/api/Dockerfile -t aegislease-api .
# ──────────────────────────────────────────────────────────────────────────────

# ── Stage 1: full workspace dependency install (incl. dev tooling) ───────────
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/sdk/package.json packages/sdk/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY packages/connector/package.json packages/connector/
COPY packages/cli/package.json packages/cli/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci

# ── Stage 2: build shared schemas, Prisma client and the API bundle ──────────
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared/tsconfig.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY packages/cli/tsconfig.json packages/cli/
COPY packages/cli/src packages/cli/src
COPY packages/sdk/tsconfig.json packages/sdk/
COPY packages/sdk/src packages/sdk/src
COPY packages/mcp-server/tsconfig.json packages/mcp-server/
COPY packages/mcp-server/src packages/mcp-server/src
COPY packages/connector/tsconfig.json packages/connector/
COPY packages/connector/src packages/connector/src
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/prisma apps/api/prisma
COPY apps/api/src apps/api/src
RUN npm --workspace=@aegislease/shared run build \
 && npm --workspace=@aegislease/sdk run build \
 && npm --workspace=@aegislease/mcp-server run build \
 && npm --workspace=@aegislease/connector run build \
 && npm --workspace=@aegislease/api run db:generate \
 && npm --workspace=@aegislease/api run build \
 # Compiled workspace packages must point their entry at dist bundles so the
 # Node runtime never tries to require TypeScript source.
 && node -e "const fs=require('fs');for(const p of ['packages/shared/package.json','packages/sdk/package.json','packages/mcp-server/package.json','packages/connector/package.json']){const pkg=JSON.parse(fs.readFileSync(p,'utf8'));pkg.main='./dist/index.js';pkg.types='./dist/index.d.ts';pkg.exports={'.':{types:'./dist/index.d.ts',default:'./dist/index.js'}};fs.writeFileSync(p,JSON.stringify(pkg,null,2))}"

# ── Stage 3: production-only dependency tree (no dev tooling) ────────────────
FROM node:22-alpine AS prod-deps
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/sdk/package.json packages/sdk/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY packages/connector/package.json packages/connector/
COPY packages/cli/package.json packages/cli/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev

# ── Stage 4: minimal non-root runtime ─────────────────────────────────────────
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
# Overlay the Prisma client generated in the build stage (musl query engine).
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
# Compiled workspace packages (entries patched to dist).
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/packages/sdk ./packages/sdk
COPY --from=build /app/packages/mcp-server ./packages/mcp-server
COPY --from=build /app/packages/connector ./packages/connector
# Compiled API server, Prisma schema, and the public OpenAPI contract.
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
COPY --from=build /app/apps/api/package.json apps/api/package.json
COPY docs/openapi.json docs/openapi.json

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:4000/api/health || exit 1

CMD ["node", "apps/api/dist/src/index.js"]
