import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const sourceTrees = new Set([
  "apps",
  "packages",
  "docs",
  "scripts",
  "tests",
  "third-party",
  "patches",
  ".github",
]);
const ignored = new Set([
  "node_modules",
  ".turbo",
  ".git",
  "coverage",
  ".vitest",
  ".vitest-attachments",
  ".pnpm-store",
  "dist",
]);
const runtimeNames = new Set([
  "core",
  "surface-canvas",
  "surface-dom",
  "render-kernel",
  "canvaskit",
  "testing",
  "examples",
  "table",
  "pages",
  "ruler",
  "image",
  "outline",

  "link",
  "list",
  "search",
  "text-format",
  "toolbar",
  "word-selection",
]);

async function* walk(dir, source) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!source || !ignored.has(entry.name)) yield* walk(file, source);
    } else yield file;
  }
}

function checkPath(file) {
  const parts = file.split("/");
  if (parts.length > 1)
    assert.ok(
      sourceTrees.has(parts[0]),
      "Unexpected source directory: " + parts[0],
    );
  assert.ok(
    !parts.some((part) => ignored.has(part)),
    "Generated or local directory in source",
  );
  assert.doesNotMatch(
    file,
    /(?:^|\/)(?:\.env(?!\.example$)|\.npmrc|\.netrc|id_rsa|id_ed25519)/i,
  );
  assert.match(
    file,
    /^(?:patches\/@lexical__table@0\.54\.0\.patch|apps\/examples\/src\/coast\.svg|scripts\/example-gitleaks\.toml|LICENSE|NOTICE|\.gitignore|\.prettierignore|\.env\.example)$|\.(?:ts|mjs|json|html|css|md|ya?ml|txt|png)$/,
  );
  if (file.endsWith(".png"))
    assert.match(
      file,
      /^(?:docs\/example(?:-en)?|packages\/soeditor-list\/src\/tests\/__screenshots__\/list-parity\.browser\.test\.ts\/list-parity-(?:canvas|dom)-(?:chromium|firefox|webkit)|packages\/soeditor-testing\/src\/integration\/__screenshots__\/testing-parity\.browser\.test\.ts\/render-kernel-parity-(?:canvas|dom)-(?:chromium|firefox|webkit))\.png$/,
    );
}

function checkText(text, file) {
  // Never print matched content in a CI failure.
  if (
    /(?:(?<![a-z0-9])\/(?:Users|home)\/(?!web_user\b)|[A-Za-z]:[\\/]+Users[\\/]+|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----)/i.test(
      text,
    )
  )
    throw new Error("Private key or local home path in " + file);
  for (const [, name] of text.matchAll(
    /@soeditor\/([a-z0-9-]+)(?![a-z0-9-])/gi,
  )) {
    if (!runtimeNames.has(name) && name !== "surface-")
      throw new Error("Unknown workspace dependency in " + file);
  }
}

async function checkFile(file) {
  assert.ok((await lstat(file)).isFile(), "Expected regular file: " + file);
  if (/\.(?:png|wasm|woff2?)$/.test(file)) return;
  const bytes = await readFile(file);
  if (file.endsWith(".svg")) {
    assert.deepEqual(bytes, await readFile("apps/examples/src/coast.svg"));
    assert.doesNotMatch(
      bytes.toString("utf8"),
      /<(?:script|foreignObject|image)\b|\son\w+\s*=|href="(?!#)/i,
    );
  }
  assert.ok(!bytes.includes(0), "Unexpected binary: " + file);
  checkText(new TextDecoder("utf-8", { fatal: true }).decode(bytes), file);
}

test("public source contains only reviewed file types and workspace references", async () => {
  const files = existsSync(".git")
    ? execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
        encoding: "utf8",
      })
        .split("\0")
        .filter(Boolean)
    : walk(".", true);
  for await (const file of files) {
    checkPath(file.split(path.sep).join("/"));
    await checkFile(file);
  }
});

test("distribution files do not disclose local paths or private modules", async () => {
  for (const dir of [
    "apps/examples/dist",
    ...(await readdir("packages"))
      .filter((n) => n.startsWith("soeditor-"))
      .map((n) => "packages/" + n + "/dist"),
  ]) {
    for await (const file of walk(dir, false)) {
      if (dir.startsWith("packages/"))
        assert.match(
          file,
          /\.(?:js|ts|map|md|css|json)$|\/(?:NOTICE|LICENSE)$/,
        );
      else
        assert.match(
          file,
          /\.(?:js|html|css|md|json|txt|woff2|wasm)$|\/assets\/coast-[a-zA-Z0-9_-]+\.svg$|\/(?:NOTICE|LICENSE)$/,
        );
      await checkFile(file);
    }
  }
});

test("the release checks reject credentials, unreviewed binaries and internal paths", () => {
  for (const file of [
    "apps/examples/.env.local",
    "packages/key.pem",
    "docs/extra.png",
    "patches/extra.patch",
    "apps/examples/src/other.svg",
    "docs/file.pdf",
    "backup/internal.json",
  ])
    assert.throws(() => checkPath(file));
  for (const text of [
    "/" + "Users" + "/example/source",
    "C:" + "\\Users\\example",
    "@soeditor/" + "unlisted",
    "-----BEGIN " + "PRIVATE KEY-----",
  ])
    assert.throws(() => checkText(text, "fixture"));
});
