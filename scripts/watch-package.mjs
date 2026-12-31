import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";

const copyPairs = parseCopyPairs(process.argv.slice(2));
const fileWatchers = [];
let stopping = false;
let copyQueue = Promise.resolve();
const children = [];

for (const copyPair of copyPairs) {
  await copyAsset(copyPair);
  const fileWatcher = watch(
    path.dirname(copyPair.source),
    (event, filename) => {
      if (filename?.toString() === path.basename(copyPair.source)) {
        copyQueue = copyQueue.then(() => copyAsset(copyPair)).catch(fail);
      }
    },
  );
  fileWatcher.on("error", fail);
  fileWatchers.push(fileWatcher);
}

const packageManager = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
children.push(
  ...["dev:js", "dev:types"].map((script) =>
    spawn(packageManager, ["run", script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: "inherit",
    }),
  ),
);
const exits = children.map(
  (child) =>
    new Promise((resolve) => {
      child.once("error", (error) => resolve({ error }));
      child.once("exit", (code, signal) => resolve({ code, signal }));
    }),
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => stop(signal));
}

const firstExit = await Promise.race(exits);
if (!stopping) {
  const reason =
    firstExit.error?.message ??
    `exit ${firstExit.code ?? "unknown"}${
      firstExit.signal === null || firstExit.signal === undefined
        ? ""
        : ` (${firstExit.signal})`
    }`;
  console.error(`Package watch process stopped unexpectedly: ${reason}`);
  process.exitCode =
    firstExit.code && firstExit.code !== 0 ? firstExit.code : 1;
  stop("SIGTERM");
}
await Promise.all(exits);
await copyQueue;

function parseCopyPairs(args) {
  const pairs = [];
  for (let index = 0; index < args.length; index += 3) {
    if (
      args[index] !== "--copy" ||
      args[index + 1] === undefined ||
      args[index + 2] === undefined
    ) {
      throw new Error(
        "Usage: watch-package.mjs [--copy <source> <destination>]...",
      );
    }
    pairs.push({
      source: path.resolve(process.cwd(), args[index + 1]),
      destination: path.resolve(process.cwd(), args[index + 2]),
    });
  }
  return pairs;
}

async function copyAsset({ source, destination }) {
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(source, destination);
}

function fail(error) {
  console.error(error);
  process.exitCode = 1;
  stop("SIGTERM");
}

function stop(signal) {
  if (stopping) {
    return;
  }
  stopping = true;
  for (const fileWatcher of fileWatchers) fileWatcher.close();
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
    }
  }
}
