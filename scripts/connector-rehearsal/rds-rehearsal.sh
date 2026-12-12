#!/bin/bash
# Runs the connector rehearsal against an Amazon RDS database, from a host in its VPC.
#   RDS_ENDPOINT=…rds.amazonaws.com RDS_SECRET_ARN=arn:… ./scripts/connector-rehearsal/rds-rehearsal.sh
# The master password is read from Secrets Manager here and never printed.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${RDS_ENDPOINT:?}" "${RDS_SECRET_ARN:?}"
test -f rds-ca.pem || curl -fsSL -o rds-ca.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem

export DB_HOST="$RDS_ENDPOINT"
export CONNECTOR_PASSWORD="$(openssl rand -hex 24)"
export CONNECTOR_DATABASES="{\"orders\":\"postgresql://aegis_connector:${CONNECTOR_PASSWORD}@${RDS_ENDPOINT}:5432/orders?sslmode=verify-full&sslrootcert=/rds/ca.pem\"}"
export EXPECT_CLIENT_URL="postgresql://${RDS_ENDPOINT}:5432/orders?sslmode=verify-full"
export DIRECT_URL="postgresql://aegis_connector:${CONNECTOR_PASSWORD}@${RDS_ENDPOINT}:5432/orders?sslmode=verify-full"
P="docker compose --project-name aegis-rds --file compose.connector-rehearsal.yml --file scripts/connector-rehearsal/rds.override.yml --profile connector --profile tools"
step() { printf '\n── %s\n' "$1"; }
cleanup() { $P down --volumes --remove-orphans >/dev/null 2>&1 || true; }
trap 'status=$?; if [ $status -ne 0 ]; then $P logs --no-color --tail 150 api connector gateway || true; fi; cleanup; exit $status' EXIT

step "Prepare the RDS database as its admin would"
MASTER_PW=$(aws secretsmanager get-secret-value --secret-id "$RDS_SECRET_ARN" --query SecretString --output text \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["password"])')
docker run --rm -e PGPASSWORD="$MASTER_PW" -v "$PWD/rds-ca.pem:/ca.pem:ro" -v "$PWD/scripts/connector-rehearsal/rds-init.sql:/init.sql:ro" \
  postgres:16-alpine psql "host=$RDS_ENDPOINT port=5432 dbname=orders user=postgres sslmode=verify-full sslrootcert=/ca.pem" \
  -v ON_ERROR_STOP=1 -v pw="$CONNECTOR_PASSWORD" -q -f /init.sql
unset MASTER_PW
echo "Created schema app, private_data and the CREATEROLE login aegis_connector"

step "Build and start the control plane (no route to the VPC)"
$P build api connector
$P up -d --wait --wait-timeout 300 vault redis api gateway

step "The API can't reach RDS"
$P exec -T api node -e "
const s = require('node:net').connect({ host: process.argv[1], port: 5432 });
s.setTimeout(4000, () => { console.log('no route: timeout'); process.exit(0); });
s.on('connect', () => { console.log('API reached RDS directly'); process.exit(1); });
s.on('error', (e) => { console.log('no route: ' + e.code); process.exit(0); });" "$RDS_ENDPOINT"

step "Create a connector and enroll it over TLS"
$P run --rm -T driver setup
TOKEN=$($P run --rm -T --entrypoint cat driver /work/token)
$P run --rm -T connector enroll "$TOKEN"
$P up -d connector

step "Register RDS through the connector and issue a lease"
$P run --rm -T driver lease
$P run --rm -T client read lease1

step "Run aegis_query on RDS through the connector"
$P run --rm -T driver query

step "Revoke on RDS through the connector"
$P run --rm -T driver revoke
$P run --rm -T client refused lease1
$P run --rm -T client works lease2

step "Stop the connector: the revoke must stay pending"
$P stop connector
$P run --rm -T driver offline
$P run --rm -T client works lease2

step "Start the connector: the pending revoke finishes"
$P start connector
$P run --rm -T driver recovered
$P run --rm -T client refused lease2

step "Lease roles left on RDS"
LEFT=$(docker run --rm -e PGPASSWORD="$CONNECTOR_PASSWORD" -v "$PWD/rds-ca.pem:/ca.pem:ro" postgres:16-alpine \
  psql "host=$RDS_ENDPOINT port=5432 dbname=orders user=aegis_connector sslmode=verify-full sslrootcert=/ca.pem" -tAc \
  "SELECT count(*) FROM pg_roles WHERE rolname ~ '^lease_'")
echo "Lease roles still on RDS: $LEFT"
test "$LEFT" = 0

printf '\nConnector RDS rehearsal passed.\n'
