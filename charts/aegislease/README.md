# AegisLease Helm Chart

Deploys the full self-hosted stack to Kubernetes: Vault PostgreSQL, Sandbox
PostgreSQL, Redis, a pre-upgrade Prisma migration Job, the hardened API
(2 replicas, health probes, PodDisruptionBudget), the Next.js dashboard, and an
optional Ingress.

## 1. Build and push the images

```bash
docker build -f apps/api/Dockerfile                -t <registry>/aegislease-api:1.0.0 .
docker build -f apps/api/Dockerfile --target build -t <registry>/aegislease-api-migrate:1.0.0 .
docker build -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
  -t <registry>/aegislease-web:1.0.0 .
docker push <registry>/aegislease-api:1.0.0 <registry>/aegislease-api-migrate:1.0.0 <registry>/aegislease-web:1.0.0
```

The **migrate** image comes from the Dockerfile's `build` stage — it carries the
full node_modules including the Prisma CLI (the slim runtime image deliberately
does not).

## 2. Install

```bash
helm install aegislease charts/aegislease \
  --set image.repository=<registry>/aegislease-api \
  --set image.tag=1.0.0 \
  --set migrateImage.repository=<registry>/aegislease-api-migrate \
  --set migrateImage.tag=1.0.0 \
  --set webImage.repository=<registry>/aegislease-web \
  --set webImage.tag=1.0.0 \
  --set credentials.AEGIS_MASTER_KEK=$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))") \
  --set credentials.JWT_SECRET=$(node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))") \
  --set config.APP_BASE_URL=https://aegislease.example.com \
  --set config.CORS_ORIGIN=https://aegislease.example.com \
  --set ingress.enabled=true \
  --set ingress.host=aegislease.example.com
```

**Back up the Master KEK immediately** — see `docs/RECOVERY.md`. A lost KEK
makes every encrypted secret unrecoverable.

## 3. Production hardening

- **Managed databases:** set `vaultDb.enabled=false`, `sandboxDb.enabled=false`
  and point `config.DATABASE_URL` / `config.SANDBOX_TARGET_DATABASE_URL` at your
  managed PostgreSQL (with PITR). See `docs/HIGH_AVAILABILITY.md`.
- **Bring your own Secret:** set `credentials.createSecret=false` and
  `credentials.existingSecret=<name>` (keys: `AEGIS_MASTER_KEK`, `JWT_SECRET`,
  `RESEND_API_KEY`) — e.g. fed by ExternalSecrets/SealedSecrets.
- **API scaling:** `api.replicaCount` (the API is stateless; SIGTERM draining,
  health probes and a PodDisruptionBudget are built in).
- **Rate limiting posture:** set `config.AEGIS_RATE_LIMIT_FAIL_MODE=closed` to
  refuse un-metered auth traffic during a Redis outage.

## 4. Upgrades

`helm upgrade` runs the migration Job (`prisma migrate deploy`, a pre-upgrade
hook) before the new API replicas roll out. Keep migrations additive, so the old
and new API versions coexist safely during the rolling update.

## Values

See `values.yaml` — every knob is commented.
