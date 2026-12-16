const { randomBytes } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const backend = path.join(root, "backend");
const localRequire = createRequire(path.join(backend, "package.json"));
const password = randomBytes(18).toString("base64url");
const result = spawnSync(
  process.execPath,
  [localRequire.resolve("tsx/cli"), "src/seed.ts"],
  {
    cwd: backend,
    stdio: "inherit",
    env: { ...process.env, SEED_PASSWORD: password },
  },
);
if (result.status !== 0) {
  process.exitCode = result.status ?? 1;
} else {
  fs.mkdirSync(path.join(root, ".local"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".local/demo-access.txt"),
    [
      "ServiceHouse - LOCAL DEMO ONLY. Do not publish this file.",
      "Accounts:",
      process.env.ADMIN_EMAIL || "admin@servicehouse.test",
      "manager@servicehouse.test",
      "master@servicehouse.test",
      "master2@servicehouse.test",
      "client@servicehouse.test",
      `Password (all demo accounts): ${password}`,
      "Change passwords before using real data.",
    ].join("\n"),
    { mode: 0o600 },
  );
  console.log(
    "Demo credentials saved to .local/demo-access.txt (ignored by Git).",
  );
}
