import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const cwd = process.cwd();
const example = cwd === path.join(root, "apps/examples");
if (!example && path.dirname(cwd) !== path.join(root, "packages")) {
  throw new Error("Unexpected working directory for copying legal files");
}
const dist = path.join(cwd, "dist");
await mkdir(dist, { recursive: true });
for (const filename of [
  "LICENSE",
  "NOTICE",
  "THIRD_PARTY_NOTICES.md",
  "third-party-lock.json",
]) {
  await copyFile(path.join(root, filename), path.join(dist, filename));
}

if (example) {
  const { exampleAssets } = JSON.parse(
    await readFile(path.join(root, "third-party-lock.json"), "utf8"),
  );
  const assets = path.join(dist, "assets");
  const binaries = new Set(
    (await readdir(assets)).filter((file) => /\.(wasm|woff2?)$/i.test(file)),
  );
  const notices = path.join(dist, "third-party");
  await mkdir(notices, { recursive: true });
  for (const { file, sha256, notice } of exampleAssets) {
    if (!/^[\w.-]+\.txt$/.test(notice)) throw new Error("Invalid notice name");
    const { name, ext } = path.parse(file);
    const output = [...binaries].find(
      (f) => f.startsWith(name + "-") && f.endsWith(ext),
    );
    if (
      !output ||
      createHash("sha256")
        .update(await readFile(path.join(assets, output)))
        .digest("hex") !== sha256
    ) {
      throw new Error(
        "Review changed asset and third-party notices for " + file,
      );
    }
    binaries.delete(output);
    await copyFile(
      path.join(root, "third-party", notice),
      path.join(notices, notice),
    );
  }
  if (binaries.size)
    throw new Error("Unreviewed browser assets: " + [...binaries].join(", "));

  // Fontsource identifies the package publisher. Preserve that entry and give
  // the distributed font file its own upstream copyright and OFL notice.
  const web = path.join(dist, "browser-licenses.md");
  const generated = await readFile(web, "utf8");
  const marker = /^## @fontsource\/noto-sans-sc .*$/m;
  if (!marker.test(generated))
    throw new Error("Missing Noto Sans SC license entry");
  const attribution = (
    await readFile(path.join(notices, "noto-sans-sc-OFL.txt"), "utf8")
  ).split("\n")[0];
  const supplement =
    "\n\nFont file — " +
    attribution +
    "\n\nSee [font license](./third-party/noto-sans-sc-OFL.txt) and [native notices](./third-party/canvaskit.txt).\n\nFontsource package metadata:";
  if (!generated.includes(supplement))
    await writeFile(
      web,
      generated.replace(marker, (heading) => heading + supplement),
    );
}
