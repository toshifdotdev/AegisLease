import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

// This revision has the schema shipped before the audit and only the initial migration.
const historicalRevision = "659ef6654b5fd39f2fa4e2812c93903c1f216bc3";
const initial = "20261126175340_init_multitenant_vault_and_leases";
const parity = "20261203000000_complete_lease_and_identity_schema";

export async function rehearseUpgrade({ root, compose, runDocker, note }) {
  const exec = (service, ...args) => runDocker([...compose, "exec", "-T", service, ...args]);
  const vault = (...args) => exec("vault", ...args);
  const checks = (...args) => exec("checks", ...args);
  const admin = "aegis_vault";
  const fixture = "test/fixtures/upgrade-rehearsal.cjs";
  const prisma = "/app/node_modules/.bin/prisma";
  // Only the database name varies. Credentials are inherited from the disposable Compose project.
  const inDb = (name, ...args) => checks("sh", "-ec",
    'export DATABASE_URL="${DATABASE_URL%/*}/$1?schema=public"; shift; exec "$@"', "upgrade", name, ...args);
  const safeRoot = resolve(root).replaceAll("\\", "/");
  const historicalSchema = execFileSync("git", ["-c", "safe.directory=" + safeRoot, "show",
    historicalRevision + ":apps/api/prisma/schema.prisma"], { cwd: root });
  await runDocker([...compose, "up", "-d", "--wait", "checks"]);
  await runDocker([...compose, "exec", "-T", "checks", "sh", "-ec", "cat > /tmp/historic.prisma"], historicalSchema);
  for (const [name, prefix] of [["tracked", [initial]], ["prefix", [initial, parity]]]) {
    await checks("sh", "-ec", [
      'dir="/tmp/$1"; shift; mkdir -p "$dir/migrations"',
      'cp /tmp/historic.prisma "$dir/schema.prisma"',
      'cp prisma/migrations/migration_lock.toml "$dir/migrations/"',
      'for m do cp -R "prisma/migrations/$m" "$dir/migrations/"; done',
    ].join("\n"), "prepare", name, ...prefix);
  }
  await vault("createdb", "-U", admin, "upgrade_reference");
  await inDb("upgrade_reference", prisma, "migrate", "deploy", "--schema", "/tmp/prefix/schema.prisma");

  for (const layout of ["tracked", "pushed"]) {
    const source = "upgrade_" + layout;
    const recovered = source + "_recovered";
    const dump = "/tmp/" + source + ".dump";
    await vault("createdb", "-U", admin, source);
    if (layout === "tracked") await inDb(source, prisma, "migrate", "deploy", "--schema", "/tmp/tracked/schema.prisma");
    else await inDb(source, prisma, "db", "push", "--schema", "/tmp/historic.prisma", "--skip-generate");
    await inDb(source, "node", fixture, layout, "seed");
    await vault("pg_dump", "-Fc", "-U", admin, "-f", dump, source);

    // Attempt the upgrade on a copy with a deliberate column conflict. Keep it for inspection.
    const failed = source + "_failed";
    await vault("createdb", "-U", admin, failed);
    await vault("pg_restore", "--exit-on-error", "--single-transaction", "-U", admin, "-d", failed, dump);
    const baseline = async name => {
      if (layout !== "pushed") return;
      await inDb(name, "sh", "-ec",
        'exec "$1" migrate diff --from-url "${DATABASE_URL%/*}/upgrade_reference" --to-url "$DATABASE_URL" --exit-code', "diff", prisma);
      for (const applied of [initial, parity]) await inDb(name, prisma, "migrate", "resolve", "--applied", applied);
    };
    await baseline(failed);
    await vault("psql", "-v", "ON_ERROR_STOP=1", "-U", admin, "-d", failed, "-c",
      'ALTER TABLE "Organization" ADD COLUMN "billingLastEventAt" text');
    await inDb(failed, "node", fixture, layout, "expect-failure");

    await vault("createdb", "-U", admin, recovered);
    await vault("pg_restore", "--exit-on-error", "--single-transaction", "-U", admin, "-d", recovered, dump);
    await inDb(recovered, "node", fixture, layout, "check-backup");
    await baseline(recovered);
    await inDb(recovered, prisma, "migrate", "deploy");
    await inDb(recovered, prisma, "migrate", "status");
    await inDb(recovered, "sh", "-ec",
      'exec "$1" migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code', "diff", prisma);
    await inDb(recovered, "node", fixture, layout, "verify");
    note(layout + ": backup recovery, schema parity, sign-in and historical data checks passed.");
  }
}
