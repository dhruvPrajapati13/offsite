// Runs before `pnpm preview`, which rebuilds the files a running `pnpm dev` is using.
import { connect } from "node:net";

const inUse = (port, host) =>
  new Promise((done) => {
    const socket = connect({ port, host }, () => done(true)).on("error", () => done(false));
    socket.setTimeout(1000, () => done(false)).unref();
  });

const busy = [];
for (const port of [3000, 4000]) if ((await Promise.all(["127.0.0.1", "::1"].map((h) => inUse(port, h)))).includes(true)) busy.push(port);
if (busy.length) {
  console.error(`\n${busy.length > 1 ? "Ports" : "Port"} ${busy.join(" and ")} ${busy.length > 1 ? "are" : "is"} in use. Stop "pnpm dev" first (Ctrl+C in its terminal), then run "pnpm preview" again.\n`);
  process.exit(1);
}
process.exit(0);
