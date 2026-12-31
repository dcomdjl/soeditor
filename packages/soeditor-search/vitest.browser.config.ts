import { playwright } from "@vitest/browser-playwright";
import { browserTestTargets } from "../../scripts/browser-test-targets.mjs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.browser.test.ts"],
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
    },
  },
});
