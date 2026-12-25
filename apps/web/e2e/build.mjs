/** Builds the API and web app for the browser tests, into their own folders. */
import { spawn } from "node:child_process";
import { join } from "node:path";

const web = join(import.meta.dirname, "..");
const api = join(web, "..", "api");
const run = (cwd, script, args, env = {}) =>
  new Promise((ok, fail) => {
    const p = spawn(process.execPath, [join(cwd, "node_modules", ...script), ...args], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => (code ? fail(new Error(`${script.join("/")} failed\n${out.slice(-6000)}`)) : ok()));
  });

await Promise.all([
  run(api, ["typescript", "bin", "tsc"], ["-p", "tsconfig.build.json", "--outDir", "dist-e2e", "--incremental", "false", "--declaration", "false", "--sourceMap", "false"]),
  run(web, ["next", "dist", "bin", "next"], ["build"], { NEXT_DIST_DIR: ".next-e2e", API_URL: "http://localhost:4100" }),
]);
console.log("Built the API and web app for the browser tests");
