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
        uses: toshifdotdev/AegisLease/integrations/github-action@main
        with:
          api-url: https://api.aegislease.example.com
          token: ${{ secrets.AEGIS_SERVICE_TOKEN }} # agl_st_... (env-locked, read-only)
          project: "00000000-0000-0000-0000-000000000000"
          environment: staging
          ttl: "900"
          command: npm test
```

Add an optional ephemeral PostgreSQL lease (auto-revoked on job exit, with a
heartbeat Dead-Man's Switch so a killed runner never leaves a live role):

```yaml
        with:
          # ...
          db: "true"
          db-scope: "READ_ONLY"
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
| `heartbeat` | no | — | Dead-Man's Switch heartbeat interval (seconds) |
| `command` | yes | — | Command to run with secrets injected |

## Why not `secrets:` directly?

GitHub `secrets:` values are masked but **static**: a token pasted into a debug
command, echoed into a build artifact, or read by a dependency lives forever.
This action gives the job **short-lived, least-privilege, revocable** values
that exist only for the job's lifetime and die with it.
