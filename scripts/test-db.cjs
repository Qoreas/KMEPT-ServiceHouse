// Creates and removes ONLY a fresh, uniquely named integration database.
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const backend = path.join(root, "backend");
const localRequire = createRequire(path.join(backend, "package.json"));
localRequire("dotenv").config({
  path: path.join(backend, ".env"),
  quiet: true,
});
const { Pool } = localRequire("pg");

(async () => {
  if (!process.env.DATABASE_URL)
    throw new Error("Configure backend/.env or DATABASE_URL first");
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = "/postgres";
  const admin = new Pool({ connectionString: url.toString(), max: 1 });
  const name = `servicehouse_test_${Date.now()}`;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    url.pathname = `/${name}`;
    const tsx = localRequire.resolve("tsx/cli");
    const result = spawnSync(
      process.execPath,
      [tsx, "--test", "test/security.test.ts", "test/integration.test.ts"],
      {
        cwd: backend,
        stdio: "inherit",
        env: { ...process.env, TEST_DATABASE_URL: url.toString() },
      },
    );
    process.exitCode = result.status ?? 1;
  } finally {
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
