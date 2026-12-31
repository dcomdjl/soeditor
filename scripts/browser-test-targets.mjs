import { existsSync } from "node:fs";
const ENGINES = new Set(["chromium", "firefox", "webkit"]);

export function browserTestTargets(playwright, options = {}) {
  const instances = selectedEngines().map((browser) => ({
    browser,
    provider: playwright(
      browser === "chromium" && process.env.SOEDITOR_CHROMIUM_EXECUTABLE
        ? {
            ...options,
            launchOptions: {
              ...options.launchOptions,
              executablePath: requireExecutable(
                process.env.SOEDITOR_CHROMIUM_EXECUTABLE,
                "SOEDITOR_CHROMIUM_EXECUTABLE",
              ),
            },
          }
        : options,
    ),
  }));
  return { provider: instances[0].provider, instances };
}

function selectedEngines() {
  const raw = process.env.SOEDITOR_BROWSER_ENGINES ?? "chromium";
  const engines = [
    ...new Set(
      raw
        .split(",")
        .map((engine) => engine.trim())
        .filter(Boolean),
    ),
  ];
  const unknown = engines.filter((engine) => !ENGINES.has(engine));
  if (engines.length === 0 || unknown.length > 0)
    throw new Error(
      `SOEDITOR_BROWSER_ENGINES must list chromium, firefox and/or webkit; got ${JSON.stringify(raw)}`,
    );
  return engines;
}

function requireExecutable(file, source) {
  if (!existsSync(file))
    throw new Error(`${source} executable does not exist: ${file}`);
  return file;
}
