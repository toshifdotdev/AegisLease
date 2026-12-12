# AegisLease GitHub Action

Run CI commands with AegisLease secrets **injected into process RAM only** —
no `.env` files written to the runner disk, and any secret accidentally
printed to the log is scrubbed to `[REDACTED:AEGIS]`.

## Usage

```yaml
jobs:
  integration-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Run tests with ephemeral secrets
        uses: toshifdotdev/AegisLease/integrations/github-action@<reviewed-commit>
        with:
          api-url: https://api.aegislease.example.com
          token: ${{ secrets.AEGIS_SERVICE_TOKEN }} # agl_st_... (env-locked, read-only)
          project: "00000000-0000-0000-0000-000000000000"
          environment: staging
          ttl: "900"
          command: npm test
```

The action installs the CLI from the referenced revision and runs the command in the caller's checkout. `command` accepts POSIX shell syntax. The bootstrap API token stays in the CLI process environment.

For an optional PostgreSQL lease, assign the target to the same environment and enable dynamic database access on the CI service token. Normal exit revokes the lease. The heartbeat allows the broker to revoke it after a runner interruption.

```yaml
        with:
          # ...
          db: "true"
          db-scope: "READ_ONLY"
          db-target: "00000000-0000-0000-0000-000000000001"
          heartbeat: "30"
          command: npm run db:test
```

## Inputs

| Input | Required | Default | Notes |
| --- | --- | --- | --- |
| `api-url` | no | `https://api.aegislease.example.com` | API base URL |
| `token` | yes | — | `agl_pat_...` or, preferred for CI, an env-locked `agl_st_...` service token |
| `project` | yes | — | Target project UUID |
| `environment` | no | `dev` | `dev` / `staging` / `prod` |
| `ttl` | no | `900` | Lease TTL seconds |
| `db` | no | `false` | Also provision an ephemeral PostgreSQL role |
| `db-scope` | no | `READ_ONLY` | Role grant scope |
| `db-target` | no | — | Target UUID. If omitted, the broker selects an available target in the requested environment. |
| `heartbeat` | no | — | Dead-Man's Switch heartbeat interval (seconds) |
| `command` | yes | — | Command to run with secrets injected |

The local rehearsal installs the checkout dependencies from the npm cache and runs `run.sh` with a disposable API and database. GitHub-hosted action download, Node setup and runner connectivity still require hosted verification. [Clean-consumer quickstart](../../docs/CONSUMER_QUICKSTART.md)

## Why not `secrets:` directly?

GitHub `secrets:` values are masked but **static**: a token pasted into a debug
command, echoed into a build artifact, or read by a dependency lives forever.
This action gives the job **short-lived, least-privilege, revocable** values
that exist only for the job's lifetime and die with it.
