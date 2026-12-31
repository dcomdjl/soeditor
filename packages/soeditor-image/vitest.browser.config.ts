import { playwright } from "@vitest/browser-playwright";
import { browserTestTargets } from "../../scripts/browser-test-targets.mjs";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.browser.test.ts"],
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
      commands: {
        async imageMouse(
          { page, iframe },
          action: "down" | "move" | "up",
          x: number,
          y: number,
        ) {
          const frame = await iframe.locator("html").boundingBox();
          if (frame === null)
            throw new Error("Image browser fixture is not visible");
          await page.mouse.move(frame.x + x, frame.y + y);
          if (action === "down") await page.mouse.down();
          if (action === "up") await page.mouse.up();
        },
      },
    },
  },
});
