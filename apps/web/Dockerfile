# syntax=docker/dockerfile:1

# ──────────────────────────────────────────────────────────────────────────────
# AegisLease Web — production multi-stage image (Next.js)
# Build from the repository root:
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.example.com -t aegislease-web .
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

# ── Stage 2: Build shared schemas + Next.js production bundle (.next-prod) ───
FROM deps AS build
ENV NODE_ENV=production
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web/tsconfig.json apps/web/
COPY apps/web/next.config.mjs apps/web/
COPY apps/web/postcss.config.mjs apps/web/
COPY apps/web/src apps/web/src
RUN npm --workspace=@aegislease/shared run build \
 && npm --workspace=@aegislease/web run build \
 && node -e "const fs=require('fs');const p='packages/shared/package.json';const pkg=JSON.parse(fs.readFileSync(p,'utf8'));pkg.main='./dist/index.js';pkg.types='./dist/index.d.ts';pkg.exports={'.':{types:'./dist/index.d.ts',default:'./dist/index.js'}};fs.writeFileSync(p,JSON.stringify(pkg,null,2))"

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
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build --chown=node:node /app/apps/web/.next-prod ./apps/web/.next-prod
COPY --from=build /app/apps/web/next.config.mjs apps/web/next.config.mjs
COPY --from=build /app/apps/web/package.json apps/web/package.json

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3000/ || exit 1

CMD ["npm", "--workspace=@aegislease/web", "run", "start"]
