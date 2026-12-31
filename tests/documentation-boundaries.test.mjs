import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

test("every package has an indexed README and examples use public APIs", async () => {
  const index = await readFile("packages/README.md", "utf8");
  const packages = (await readdir("packages", { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  assert.deepEqual(
    Array.from(
      index.matchAll(/\]\(\.\/([^/]+)\/README\.md\)/gu),
      (m) => m[1],
    ).sort(),
    packages,
  );
  for (const [readme, other, suffix] of [
    ["README.md", "README.en.md", ""],
    ["README.en.md", "README.md", "?lang=en"],
  ]) {
    const intro = await readFile(readme, "utf8");
    assert.ok(intro.includes(`](./${other})`), readme);
    assert.ok(
      intro.includes(`](https://dcomdjl.github.io/soeditor/${suffix})`),
      readme,
    );
    for (const example of ["dom", "canvas", "rich", "pages", "table"]) {
      const query = "?example=" + example + (suffix ? "&lang=en" : "");
      assert.ok(
        intro.includes(`](https://dcomdjl.github.io/soeditor/${query})`),
        readme,
      );
    }

    for (const api of [
      "createEditor",
      "attachDomSurface",
      "attachCanvasSurface",
      "CanvasSurfaceExtension",
      "createCanvasKitGraphicsProvider",
    ])
      assert.ok(intro.includes(api), api);
    for (const example of [
      "basic-dom",
      "basic-canvas",
      "surface-switch",
      "rich-text",
      "table",
      "paged",
      "page-document",
    ])
      assert.ok(intro.includes(`./apps/examples/src/${example}.ts`));
  }
});

test("Markdown references stay inside the project and resolve", async () => {
  const root = process.cwd();
  async function check(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          !entry.name.startsWith(".") &&
          !["dist", "node_modules", "coverage"].includes(entry.name)
        )
          await check(file);
      } else if (entry.name.endsWith(".md")) {
        const text = await readFile(file, "utf8");
        for (const [, url] of text.matchAll(/\]\(([^)]+)\)/gu)) {
          if (/^https?:/u.test(url)) continue;
          const [target, anchor] = url.split("#");
          const resolved = target
            ? path.resolve(dir, decodeURIComponent(target))
            : file;
          assert.ok(resolved.startsWith(root + path.sep), file + " -> " + url);
          await access(resolved);
          if (anchor) {
            const content = await readFile(resolved, "utf8");
            const headings = Array.from(content.matchAll(/^#+ (.+)$/gmu), (m) =>
              m[1].toLowerCase().replaceAll(" ", "-"),
            );
            assert.ok(
              headings.includes(decodeURIComponent(anchor)),
              file + " -> " + url,
            );
          }
        }
      }
    }
  }
  await check(root);
});
