import { playwright } from "@vitest/browser-playwright";
import { browserTestTargets } from "../../scripts/browser-test-targets.mjs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.browser.test.ts"],
    // These files exercise native focus/blur and selection ownership. Parallel
    // pages can steal Firefox's window focus and legitimately revoke a caret.
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      viewport: { width: 800, height: 600 },
      ...browserTestTargets(playwright, {
        contextOptions: {
          deviceScaleFactor: 1,
          colorScheme: "light",
          locale: "en-US",
          timezoneId: "UTC",
          reducedMotion: "reduce",
        },
      }),
      expect: {
        toMatchScreenshot: {
          resolveScreenshotPath({
            arg,
            browserName,
            ext,
            root,
            screenshotDirectory,
            testFileDirectory,
            testFileName,
          }) {
            return resolve(
              root,
              testFileDirectory,
              screenshotDirectory,
              testFileName,
              `${arg}-${browserName}${ext}`,
            );
          },
        },
      },
    },
  },
});
