# Run a private-network database connector

Run the connector on a host that can reach PostgreSQL and make outbound HTTPS requests to the AegisLease API. Open the project's **Database leases → Databases → Connectors** area and select **Add connector**. Keep the one-time enrollment token on the host until you enroll.

## PostgreSQL login

Use a dedicated login with `CREATEROLE`, without superuser privileges. On PostgreSQL 16 or later, the connector gains the role membership it needs to terminate sessions for the logins it creates. Ask the database and object owners to grant the connector only what it needs to pass to lease holders. For example, for a read-only schema:

```sql
CREATE ROLE aegis_connector LOGIN CREATEROLE NOSUPERUSER NOCREATEDB NOREPLICATION NOBYPASSRLS;
\password aegis_connector
GRANT CONNECT ON DATABASE orders TO aegis_connector WITH GRANT OPTION;
GRANT USAGE ON SCHEMA sales TO aegis_connector WITH GRANT OPTION;
GRANT SELECT ON ALL TABLES IN SCHEMA sales TO aegis_connector WITH GRANT OPTION;
```

Grant matching privileges for new objects as they are created, and use only read-only leases with this example. For write leases or [leases using an existing role](FEATURES.md), configure the corresponding grant options. Review existing `PUBLIC` grants as well. Copy [the example environment file](../packages/connector/deploy/connector.env.example) to the host, set mode `0600), and fill in the API origin and the database URL. Percent-encode any reserved characters in the password. The connector advertises the database address without credentials. If lease holders need a different host and port, configure the entry as `{"orders":{"url":"postgresql://…","clientHost":"orders-client.example:5432"}}`.

## Enroll and run with Docker

Build from the repository root. Enter the token interactively in Bash and reuse the named state volume for every restart.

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
