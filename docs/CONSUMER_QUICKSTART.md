# Connect a clean consumer to PostgreSQL

This walkthrough assumes a running AegisLease API and a disposable PostgreSQL database reachable from it. Set an operator-approved route for that database first. Choose the environment explicitly when registering the target. [PostgreSQL destination configuration](FEATURES_DEEP_DIVE.md)

## Register and verify access through the API

Set `AEGIS_API_URL`, `OWNER_TOKEN`, `PROJECT_ID` and `TARGET_ADMIN_URL` in your local shell. Create the project with `POST /api/projects` if needed. Use a synthetic owner token and database credential for a rehearsal.

```sh
json=$(jq -n --arg url "$TARGET_ADMIN_URL" '{name:"consumer-postgres",environment:"staging",adminConnectionUrl:$url}')
target=$(curl -fsS "$AEGIS_API_URL/api/projects/$PROJECT_ID/db-targets" \
  -H "Authorization: Bearer $OWNER_TOKEN" -H 'Content-Type: application/json' --data "$json")
TARGET_ID=$(printf '%s' "$target" | jq -er '.id')
unset json target TARGET_ADMIN_URL
```

Create a `staging` service token with `allowDynamicDb: true` through `POST /api/projects/{projectId}/service-tokens`. Export its one-time `rawToken` as `AEGIS_API_TOKEN`. The API also accepts a workspace PAT within its current role permissions.

```sh
json=$(jq -n --arg p "$PROJECT_ID" --arg t "$TARGET_ID" \
  '{projectId:$p,environment:"staging",databaseTargetId:$t,scope:"READ_ONLY",ttlSeconds:120}')
issued=$(curl -fsS "$AEGIS_API_URL/api/leases" -H "x-api-key: $AEGIS_API_TOKEN" \
  -H 'Content-Type: application/json' --data "$json")
lease_id=$(printf '%s' "$issued" | jq -er '.lease.id')
db_url=$(printf '%s' "$issued" | jq -er '.credentials.connectionUrl')
psql "$db_url" -c 'SELECT current_database(), current_user;'
curl -fsS -X POST "$AEGIS_API_URL/api/leases/$lease_id/revoke" -H "x-api-key: $AEGIS_API_TOKEN"
unset issued db_url json
```

The revoke API returns confirmed cleanup when it verifies that PostgreSQL removed the role and terminated its sessions. A `202` response means cleanup is pending and the reaper will retry. The project lease list shows the latest verification result.

## Run from a separate application directory

Set `AEGIS_SOURCE` to the absolute path of the reviewed AegisLease checkout. Install its CLI workspace dependencies once, then change to your own application directory. Use Node 22 for this workflow.

```sh
npm --prefix "$AEGIS_SOURCE" ci --workspace=@aegislease/shared --workspace=@aegislease/sdk --workspace=@aegislease/cli
cd "$CONSUMER_DIRECTORY"
"$AEGIS_SOURCE/node_modules/.bin/tsx" "$AEGIS_SOURCE/packages/cli/src/bin.ts" whoami
"$AEGIS_SOURCE/node_modules/.bin/tsx" "$AEGIS_SOURCE/packages/cli/src/bin.ts" run \
  -p "$PROJECT_ID" -e staging --db --db-target "$TARGET_ID" --ttl 120 --heartbeat 30 -- npm test
```

The command receives the environment bundle and the leased PostgreSQL URL through its environment. The CLI revokes both leases on normal exit. The checkout-backed workflow uses private workspace dependencies and requires no registry publication. [GitHub Action](../integrations/github-action/README.md)

For a disposable end-to-end run, use `npm run test:backend:docker`. The `consumer-quickstart.test.ts` fixture verifies the API and PostgreSQL connection, installs the CLI from a fresh checkout layout using the local npm cache, and runs the action entry script from a separate consumer project on the internal test network.
