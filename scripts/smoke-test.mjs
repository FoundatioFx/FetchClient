// Installs a packed tarball into a throwaway consumer project outside the workspace, then
// imports both entry points at runtime (Node, and Deno when available) and type-checks them
// under each supported moduleResolution mode.
//
// Usage: node scripts/smoke-test.mjs <package.tgz>
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const tarball = process.argv[2];
if (!tarball) {
  console.error("Usage: node scripts/smoke-test.mjs <package.tgz>");
  process.exit(1);
}

const tsc = resolve("node_modules/.bin/tsc");
const dir = mkdtempSync(join(tmpdir(), "fetchclient-smoke-"));

function run(command, args) {
  console.log(`$ ${command} ${args.join(" ")}`);
  execFileSync(command, args, { cwd: dir, stdio: "inherit" });
}

function hasCommand(command) {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const consumer = `import { FetchClient, FetchClientProvider } from "@foundatiofx/fetchclient";
import { MockRegistry } from "@foundatiofx/fetchclient/mocks";

const mocks = new MockRegistry();
mocks.onGet("/api/users").reply(200, [{ id: 1 }]);

const provider = new FetchClientProvider();
mocks.install(provider);

const response = await provider.getFetchClient().getJSON<{ id: number }[]>(
  "https://example.com/api/users",
);
if (response.status !== 200 || response.data?.[0]?.id !== 1) {
  throw new Error(\`Unexpected response: \${response.status} \${JSON.stringify(response.data)}\`);
}
if (!(new FetchClient() instanceof FetchClient)) {
  throw new Error("FetchClient did not construct");
}
console.log("ok");
`;

try {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "fetchclient-smoke", private: true, type: "module" }),
  );
  writeFileSync(join(dir, "consumer.ts"), consumer);
  // Runtimes execute the same code with the type annotation stripped.
  writeFileSync(join(dir, "consumer.mjs"), consumer.replace("<{ id: number }[]>", ""));

  run("npm", ["install", "--no-audit", "--no-fund", resolve(tarball)]);

  run("node", ["consumer.mjs"]);

  if (hasCommand("deno")) {
    run("deno", ["run", "--allow-read", "--allow-env", "consumer.mjs"]);
  } else if (process.env.CI) {
    throw new Error("deno is required in CI");
  } else {
    console.log("Skipping Deno: deno is not installed");
  }

  for (const [module, moduleResolution] of [
    ["node16", "node16"],
    ["nodenext", "nodenext"],
    ["esnext", "bundler"],
  ]) {
    run(tsc, [
      "--noEmit",
      "--strict",
      "--target",
      "esnext",
      "--lib",
      "esnext,dom",
      "--module",
      module,
      "--moduleResolution",
      moduleResolution,
      "consumer.ts",
    ]);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
