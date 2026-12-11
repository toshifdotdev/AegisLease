# syntax=docker/dockerfile:1
# Build with the repository root as the context.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/connector/package.json packages/connector/

FROM deps AS build
RUN npm ci --workspace=@aegislease/connector --include-workspace-root=false --ignore-scripts
COPY tsconfig.base.json ./
COPY packages/connector/tsconfig.json packages/connector/
COPY packages/connector/src packages/connector/src
RUN npm --workspace=@aegislease/connector run build

FROM deps AS production-deps
RUN npm ci --workspace=@aegislease/connector --include-workspace-root=false --omit=dev --ignore-scripts

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV AEGIS_CONNECTOR_STATE=/data/state.json
WORKDIR /app
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/packages/connector/dist ./packages/connector/dist
RUN mkdir /data && chown node:node /data && chmod 0700 /data
VOLUME ["/data"]
USER node
# Docker enforces a read-only root filesystem with --read-only at run time.
ENTRYPOINT ["node", "/app/packages/connector/dist/cli.js"]
CMD ["run"]
