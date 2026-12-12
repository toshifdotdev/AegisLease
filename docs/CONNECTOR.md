# Run a private-network database connector

## Why it exists

Most production databases have no public address. They sit in a private subnet (AWS calls it a VPC) and accept connections only from the company's own servers. That's deliberate: anything listening on the internet is scanned constantly, and many security reviews and compliance frameworks (SOC 2, ISO 27001, PCI DSS) expect production data to stay off it.

That leaves a hosted AegisLease with two bad options and one good one:

- **Open the database to AegisLease** with a public endpoint and an IP allowlist. Most security teams refuse, and the database is now reachable from the internet.
- **Give AegisLease a VPN or peering link** into the network. That's a project for the network team, and it gives AegisLease a path to everything else in the network too.
- **Run the connector inside the network.** It only dials out, over HTTPS, so no inbound port is opened and no firewall rule changes. The database's admin password stays on the customer's host; AegisLease never stores it. AegisLease can ask the connector for a closed list of operations (create, extend or remove a lease login, check roles, run a read-only query as a lease) and nothing else.

For the customer this means temporary database access, revocation receipts and `aegis_query` work on the databases that matter most, without changing their network and without handing a vendor their database's master password. If the connector goes offline, nothing is silently marked done: revocations stay pending, the Inbox warns, and each lease password still stops working at its scheduled end, because PostgreSQL enforces the `VALID UNTIL` set at issue. Sessions already open stay open until the connector is back and the revoke runs.

Databases that already accept connections from the internet, such as Neon or Supabase, don't need a connector. Register them with a direct admin URL.

## Tested on Amazon RDS

On 11 December 2026, `scripts/connector-rehearsal/rds-rehearsal.sh` passed against Amazon RDS for PostgreSQL 16.16 with public access off. The connector ran on an EC2 host in the same VPC, and the AegisLease API ran on a Docker network with no route out. The connector login was a `CREATEROLE` role, created by the RDS master user (a member of `rds_superuser`, not a superuser), with TLS verified against the RDS certificate bundle. Every step passed:

- the API couldn't reach RDS
- enrollment over TLS
- registration through the connector, while a direct admin URL was refused
- issue and renew
- read-only access inside one schema
- `aegis_query`
- revoke with a signed receipt
- a revoke that stayed pending while the connector was stopped, and finished when it came back
- no lease roles left on the database

## Set it up

Run the connector on a host that can reach PostgreSQL and make outbound HTTPS requests to the AegisLease API. Open the project's **Database leases → Databases → Connectors** area and select **Add connector**. Keep the one-time enrollment token on the host until you enroll.

## PostgreSQL login

Use a dedicated login with `CREATEROLE`, without superuser privileges. On Amazon RDS, create it as the master user. For TLS, add `sslmode=verify-full&sslrootcert=/path/to/global-bundle.pem` to the URL, using the [RDS certificate bundle](https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem). PostgreSQL 15 and later on RDS require TLS by default. On PostgreSQL 16 or later, the connector gains the role membership it needs to terminate sessions for the logins it creates. Ask the database and object owners to grant the connector only what it needs to pass to lease holders. For example, for a read-only schema:

```sql
CREATE ROLE aegis_connector LOGIN CREATEROLE NOSUPERUSER NOCREATEDB NOREPLICATION NOBYPASSRLS;
\password aegis_connector
GRANT CONNECT ON DATABASE orders TO aegis_connector WITH GRANT OPTION;
GRANT USAGE ON SCHEMA sales TO aegis_connector WITH GRANT OPTION;
GRANT SELECT ON ALL TABLES IN SCHEMA sales TO aegis_connector WITH GRANT OPTION;
```

Grant matching privileges for new objects as they are created, and use only read-only leases with this example. For write leases or [leases using an existing role](FEATURES.md), configure the corresponding grant options. Review existing `PUBLIC` grants as well. Copy [the example environment file](../packages/connector/deploy/connector.env.example) to the host, set mode `0600`, and fill in the API origin and the database URL. Percent-encode any reserved characters in the password. The connector advertises the database address without credentials. If lease holders need a different host and port, configure the entry as `{"orders":{"url":"postgresql://…","clientHost":"orders-client.example:5432"}}`.

## Enroll and run with Docker

Every push to `main` publishes `ghcr.io/toshifdotdev/aegislease-connector:main` and `:sha-<commit>` for amd64 and arm64. Pin a `sha-` tag in production so an upgrade is a deliberate change. Enter the token interactively and reuse the named state volume for every restart:

```sh
IMAGE=ghcr.io/toshifdotdev/aegislease-connector:main
docker volume create aegislease-connector-data
read -rs -p 'Enrollment token: ' ENROLLMENT_TOKEN
docker run --rm --read-only --env-file /etc/aegislease/connector.env \
  --mount source=aegislease-connector-data,target=/data "$IMAGE" enroll "$ENROLLMENT_TOKEN"
unset ENROLLMENT_TOKEN
docker run -d --name aegislease-connector --restart unless-stopped --read-only \
  --env-file /etc/aegislease/connector.env \
  --mount source=aegislease-connector-data,target=/data "$IMAGE"
```

To build the image yourself instead, run this from the repository root and use `aegislease-connector:local` in place of `$IMAGE`:

```sh
docker build -f packages/connector/Dockerfile -t aegislease-connector:local .
docker volume create aegislease-connector-data
read -rs -p 'Enrollment token: ' ENROLLMENT_TOKEN
docker run --rm --read-only --env-file /etc/aegislease/connector.env \
  --mount source=aegislease-connector-data,target=/data \
  aegislease-connector:local enroll "$ENROLLMENT_TOKEN"
unset ENROLLMENT_TOKEN
docker run -d --name aegislease-connector --restart unless-stopped --read-only \
  --env-file /etc/aegislease/connector.env \
  --mount source=aegislease-connector-data,target=/data aegislease-connector:local
```

The image runs as the non-root `node` user. Docker applies the read-only root filesystem when you pass `--read-only`. The only application state is `/data/state.json`, which includes the private key. Keep the volume private and preserve it across upgrades. In the console, wait for the connector to be **Online**, then register its advertised database in the intended environment.

## Enroll and run with systemd

Install Node.js 22 at `/usr/bin/node` or adjust the unit for the host's Node path. From a dedicated source checkout, build the package and install its runtime files at the paths the unit expects:

```sh
npm ci --workspace=@aegislease/connector --ignore-scripts
npm --workspace=@aegislease/connector run build
npm ci --workspace=@aegislease/connector --omit=dev --ignore-scripts
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin aegislease-connector
sudo install -d /opt/aegislease-connector/packages/connector/dist
sudo install -m 0644 packages/connector/dist/*.js /opt/aegislease-connector/packages/connector/dist/
sudo cp -a node_modules /opt/aegislease-connector/
sudo install -m 0644 packages/connector/deploy/aegislease-connector.service /etc/systemd/system/
sudo systemctl daemon-reload
```

Place the populated file at `/etc/aegislease/connector.env` with owner `root` and mode `0600`. Enroll as the service account so it owns its key:

```sh
read -rs -p 'Enrollment token: ' ENROLLMENT_TOKEN
sudo systemd-run --wait --collect --pipe \
  -p User=aegislease-connector -p Group=aegislease-connector \
  -p EnvironmentFile=/etc/aegislease/connector.env \
  -p StateDirectory=aegislease-connector -p StateDirectoryMode=0700 \
  --setenv=AEGIS_CONNECTOR_STATE=/var/lib/aegislease-connector/state.json \
  /usr/bin/node /opt/aegislease-connector/packages/connector/dist/cli.js enroll "$ENROLLMENT_TOKEN"
unset ENROLLMENT_TOKEN
sudo systemctl enable --now aegislease-connector
```

## Upgrade, rotate and remove

- **Upgrade.** Build the new image or host installation before stopping the current process. For Docker, replace the container with the new image using the same volume and run flags. For systemd, stop the service, replace the installed connector and its production dependencies together, then start it. Keep the existing state directory and run only one process per connector identity.
- **Rotate the PostgreSQL password.** Change the password for the existing PostgreSQL login, update its URL in the host environment file, then restart systemd or recreate the Docker container to load the file again. Keep the connector identity and check that it comes back online. Keeping the same database role preserves its permissions for existing lease cleanup.
- **Remove.** Stop new issuance and revoke outstanding leases while the connector is still running. Verify PostgreSQL cleanup, disconnect the database targets in the console, then select **Remove** on the connector. Stop and remove the container or disable the service. Retire its private state and environment file when they are no longer needed.
