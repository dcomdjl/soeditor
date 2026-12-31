import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { preview } from "vite";

let server, browser;
before(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  browser = await chromium.launch({
    executablePath: process.env.SOEDITOR_CHROMIUM_EXECUTABLE,
  });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function open(t, query = "") {
  const page = await browser.newPage({
    viewport: { width: 1152, height: 860 },
  });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(failures, []);
  });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0] + query);
  return page;
}
async function ready(page, kind) {
  await page.locator(`#status[data-ready="${kind}"]`).waitFor();
  assert.equal(await page.locator("#error").textContent(), "");
}

for (const kind of ["dom", "canvas"]) {
  test(`${kind} edits Chinese text, undoes and redoes`, async (t) => {
    const page = await open(t, "?example=" + kind);
    await ready(page, kind);
    assert.equal(await page.locator("#modes").isVisible(), false);
    assert.equal(
      await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((e) => e.name.includes(".wasm")),
      ),
      kind === "canvas",
    );
    await page.locator("summary").click();
    await page.locator("#editor").click({ position: { x: 8, y: 14 } });
    await page.keyboard.insertText("测试");
    await page.locator("pre").filter({ hasText: "测试" }).waitFor();
    await page.locator("#undo").click();
    await page
      .locator("pre")
      .filter({ hasText: "测试" })
      .waitFor({ state: "hidden" });
    await page.locator("#redo").click();
    await page.locator("pre").filter({ hasText: "测试" }).waitFor();
  });
}

test("switching retains selection, text and history", async (t) => {
  const page = await open(t);
  await ready(page, "dom");
  const first = page.locator("#editor p").first();
  const original = await first.textContent();
  await first.click({ position: { x: 1, y: 14 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  assert.equal(await page.evaluate(() => getSelection().toString()), "你好");
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await page.keyboard.insertText("再见");
  await page.locator("#undo:enabled").waitFor();
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  assert.equal(await first.textContent(), original.replace("你好", "再见"));
  await page.locator("#undo").click();
  await page.locator("#editor p").filter({ hasText: original }).waitFor();
  await page.locator("#redo").click();
  await page.locator("#editor p").filter({ hasText: "再见" }).waitFor();
});

test("a failed font request leaves DOM editable and allows retry", async (t) => {
  const page = await open(t);
  await ready(page, "dom");
  const font = "**/*chinese-simplified*.woff2";
  await page.route(font, (route) => route.fulfill({ status: 503 }));
  await page.locator('[data-kind="canvas"]').click();
  await page.getByRole("alert").filter({ hasText: "503" }).waitFor();
  await page.locator("#editor p").first().click();
  await page.keyboard.insertText("保留");
  await page.unroute(font);
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  assert.match(await page.locator("#editor").textContent(), /保留/);
});

test("Chinese composition commits in Canvas and survives returning to DOM", async (t) => {
  const page = await open(t);
  await ready(page, "dom");
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await page.locator("#editor").click({ position: { x: 1, y: 14 } });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "shuru",
    selectionStart: 5,
    selectionEnd: 5,
  });
  await cdp.send("Input.insertText", { text: "输入" });
  await page.locator("#undo:enabled").waitFor();
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  const result = await page.locator("#editor").textContent();
  assert.match(result, /输入/);
  assert.doesNotMatch(result, /shuru/);
});

test("language changes keep edits and history and links open the selected language", async (t) => {
  const page = await open(t, "?lang=en");
  await ready(page, "dom");
  const first = page.locator("#editor p").first();
  const original = await first.textContent();
  assert.match(original, /Hello/);
  await first.click({ position: { x: 1, y: 14 } });
  await page.keyboard.insertText("Test");
  await page.locator("#language").click();
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
  assert.match(await first.textContent(), /Test/);
  await page.locator("#undo").click();
  await page.locator("#editor p").filter({ hasText: original }).waitFor();
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await page.locator("#language").click();
  assert.equal(await page.locator("#status").textContent(), "Canvas editing");
  assert.equal(new URL(page.url()).searchParams.get("lang"), "en");
  await page.locator('[data-example="dom"]').click();
  await ready(page, "dom");
  assert.equal(await page.locator("h1").textContent(), "DOM only");
  assert.match(
    await page.locator("#source").getAttribute("href"),
    /basic-dom\.ts$/,
  );
});

test("the JSON panel copies current edits and shows a manual fallback", async (t) => {
  const page = await open(t, "?lang=en");
  await ready(page, "dom");
  const origin = new URL(page.url()).origin;
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.locator("#editor p").first().click();
  await page.keyboard.insertText("New content");
  await page.locator("summary").click();
  await page.locator("#copy").click();
  await page.locator("#copied").filter({ hasText: "Copied" }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /New content/);
  assert.equal(copied, await page.locator("pre").textContent());
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await page.locator("#copy").click();
  await page.locator("#copied").filter({ hasText: "manually" }).waitFor();
});

test("all examples fit narrow screens in both languages", async (t) => {
  const page = await open(t);
  await page.setViewportSize({ width: 320, height: 720 });
  for (const mode of ["switch", "dom", "canvas", "rich"]) {
    await page.locator('[data-example="' + mode + '"]').click();
    await ready(page, mode === "canvas" ? "canvas" : "dom");
    for (let i = 0; i < 2; i++) {
      await page.locator("#language").click();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        mode,
      );
    }
  }
});

for (const kind of ["dom", "canvas"]) {
  test(`rich text: ${kind} word selection, floating toolbar, formats and lists`, async (t) => {
    const page = await open(t, "?example=rich&lang=en");
    await ready(page, "dom");
    if (kind === "canvas") {
      await page.locator('[data-kind="canvas"]').click();
      await ready(page, "canvas");
    }
    await page.locator("#editor").dblclick({ position: { x: 42, y: 15 } });
    const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
    await toolbar.waitFor();
    await toolbar.locator('[data-format="italic"]').click();
    await page.locator('#italic[aria-pressed="true"]').waitFor();
    await page.locator("#bold").click();
    await page.locator('#bold[aria-pressed="false"]').waitFor();
    await page.locator("#underline").click();
    await page.locator('#underline[aria-pressed="true"]').waitFor();
    await page.locator("#number").click();
    await page.locator('#number[aria-pressed="true"]').waitFor();
    if (kind === "canvas") {
      await page.locator('[data-kind="dom"]').click();
      await ready(page, "dom");
    }
    const selection = page
      .locator("#editor ol li .rt-italic.rt-underline")
      .first();
    await selection.waitFor();
    assert.equal(await selection.textContent(), "weekend");
    assert.ok(!(await selection.getAttribute("class")).includes("rt-bold"));
    await page.locator("#editor ol li").first().click();
    await page.locator("#number").click();
    await page.locator("#editor ol").waitFor({ state: "detached" });
    await page.locator("#bullet").click();
    await page.locator("#editor > ul:first-child").waitFor();
    await page.locator('[data-kind="canvas"]').click();
    await ready(page, "canvas");
    await page.locator('[data-kind="dom"]').click();
    await ready(page, "dom");
    await page.locator("#editor ul .rt-italic.rt-underline").first().waitFor();
  });

  test(`rich text: ${kind} validates, creates, edits and unwraps a link`, async (t) => {
    const page = await open(t, "?example=rich&lang=en");
    await ready(page, "dom");
    if (kind === "canvas") {
      await page.locator('[data-kind="canvas"]').click();
      await ready(page, "canvas");
    }
    await page.locator("#editor").dblclick({ position: { x: 42, y: 15 } });
    await page.locator("#link").click();
    const url = page.locator("#url");
    await url.fill("javascript:void(0)");
    await page.locator("#apply-link").click();
    assert.ok(await url.isVisible());
    await url.fill("https://example.org/first");
    await page.locator("#apply-link").click();
    await page.locator("#link[aria-pressed=true]").waitFor();
    await page.locator("#link").click();
    assert.equal(await url.inputValue(), "https://example.org/first");
    await url.fill("https://example.org/second");
    await page.locator("#apply-link").click();
    if (kind === "canvas") {
      await page.locator('[data-kind="dom"]').click();
      await ready(page, "dom");
    }
    const anchor = page.locator('#editor a[href="https://example.org/second"]');
    await anchor.waitFor();
    assert.equal(await anchor.textContent(), "weekend");
    await anchor.dblclick();
    await page.locator("#link").click();
    await page.locator("#unlink").click();
    await anchor.waitFor({ state: "detached" });
    assert.equal(
      await page.locator("#editor p").first().textContent(),
      "A weekend by the river",
    );
  });
}

test("rich text: search and replace across modes uses the same history", async (t) => {
  const page = await open(t, "?example=rich");
  await ready(page, "dom");
  await page.locator("#find").click();
  await page.locator("#query").fill("渡船");
  await page
    .locator("#find-panel output")
    .filter({ hasText: "1 / 2" })
    .waitFor();
  await page.locator("#next").click();
  await page
    .locator("#find-panel output")
    .filter({ hasText: "2 / 2" })
    .waitFor();
  await page.locator("#previous").click();
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await page.locator("#replacement").fill("小船");
  await page.locator("#replace-all").click();
  await page
    .locator("#find-panel output")
    .filter({ hasText: "0 / 0" })
    .waitFor();
  await page.locator("#close-find").click();
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  const content = page.locator("#editor");
  assert.equal((await content.innerText()).split("小船").length, 3);
  await page.locator("#undo").click();
  await page.locator("#editor p").filter({ hasText: "渡船" }).waitFor();
  assert.equal((await content.innerText()).split("渡船").length, 3);
  await page.locator("#language").click();
  assert.equal(
    await page.locator("#find").getAttribute("aria-label"),
    "Find and replace",
  );
  await page.locator("#find").click();
  await page.locator("#replace").click();
  await page
    .locator("#find-panel output")
    .filter({ hasText: "1 / 1" })
    .waitFor();
});

async function openPages(t, lang = "en") {
  const page = await open(t, "?example=pages&lang=" + lang);
  await ready(page, "canvas");
  await page
    .locator("#pages-count")
    .filter({ hasText: lang === "en" ? "2 pages" : "共 2 页" })
    .waitFor();
  return page;
}

async function dragHandle(page, selector, dx, dy) {
  const handle = page.locator(selector);
  await handle.waitFor();
  const box = await handle.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test("pages: outline scrolls to an offscreen heading and follows edits across surfaces", async (t) => {
  const page = await openPages(t);
  assert.equal(await page.locator("#headings button").count(), 6);
  await page.locator("#headings button").nth(4).click();
  await page.waitForFunction(() => {
    const second = document.querySelectorAll(
      "#editor canvas[data-soeditor-canvas-target]",
    )[1];
    const host = document.querySelector("#editor").getBoundingClientRect();
    return (
      second &&
      second.getBoundingClientRect().top < host.top + 80 &&
      second.getBoundingClientRect().bottom > host.top
    );
  });
  await page.keyboard.insertText("Updated ");
  await page
    .locator("#headings button[aria-current]")
    .filter({ hasText: "Updated A hand-drawn map" })
    .waitFor();
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  assert.equal(await page.locator(".soeditor-page").count(), 2);
  assert.equal(await page.locator("#pages-count").textContent(), "Continuous");
  await page
    .locator("#editor h2")
    .filter({ hasText: "Updated A hand-drawn map" })
    .waitFor();
  await page.locator("#undo").click();
  await page
    .locator("#headings button")
    .filter({ hasText: "Updated" })
    .waitFor({ state: "detached" });
  await page.locator("#headings button").first().click();
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await page.locator("#headings button").nth(1).click();
  await page.locator("#page-break").click();
  await page.locator("#pages-count").filter({ hasText: "3 pages" }).waitFor();
  await page.locator("#undo").click();
  await page.locator("#pages-count").filter({ hasText: "2 pages" }).waitFor();
  await page.locator("#section-break").click();
  await page.locator("#pages-count").filter({ hasText: "3 pages" }).waitFor();
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  assert.equal(await page.locator(".soeditor-page").count(), 3);
});

test("pages: paper presets, zoom, ruler drag and keyboard changes preserve logical margins", async (t) => {
  const page = await openPages(t);
  const slider = '[data-ruler-handle="page-margin-left"]';
  const margin = page.locator(slider);
  const initial = Number(await margin.getAttribute("aria-valuenow"));
  await dragHandle(page, slider, 32, 0);
  await page.waitForFunction(
    () => document.querySelector("#margins").value === "custom",
  );
  const changed = Number(await margin.getAttribute("aria-valuenow"));
  assert.ok(changed > initial);
  await page.locator("#zoom").selectOption("75");
  await page.waitForFunction(
    () =>
      Math.abs(
        document.querySelector("#editor canvas").getBoundingClientRect().width -
          596,
      ) < 2,
  );
  assert.equal(Number(await margin.getAttribute("aria-valuenow")), changed);
  await page.locator("#page-size").selectOption("Letter");
  await page.waitForFunction(
    () =>
      Math.abs(
        document.querySelector("#editor canvas").getBoundingClientRect().width -
          612,
      ) < 2,
  );
  await page.locator("#margins").selectOption("narrow");
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  const widths = await page
    .locator(".soeditor-page")
    .evaluateAll((nodes) =>
      nodes.map((n) => Math.round(n.getBoundingClientRect().width)),
    );
  assert.deepEqual(widths, [612, 612]);
  assert.ok(
    Math.abs(Number(await margin.getAttribute("aria-valuenow")) - 1.27) < 0.01,
  );
  await margin.press("ArrowRight");
  await page.waitForFunction(
    () => document.querySelector("#margins").value === "custom",
  );
  await page.locator("#ruler-toggle").click();
  assert.equal(await margin.count(), 0);
  await page.locator("#ruler-toggle").click();
  await margin.waitFor();
  await page.locator("#language").click();
  assert.equal(await margin.getAttribute("aria-label"), "左页边距");
});

test("pages: local image insertion rejects spoofed files, supports undo and never uploads", async (t) => {
  const page = await openPages(t);
  const outbound = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" || request.url().startsWith("https:"))
      outbound.push(request.url());
  });
  const picker = page.locator("#photo");
  await picker.setInputFiles({
    name: "bad.png",
    mimeType: "image/png",
    buffer: Buffer.from("<svg></svg>"),
  });
  await page.locator("#page-message").filter({ hasText: "PNG" }).waitFor();
  await page.locator("#headings button").nth(1).click();
  const png = await page.locator("#headings").screenshot();
  await picker.setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.locator("#insert-photo:enabled").waitFor();
  await page.locator("#undo:enabled").waitFor();
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  const inserted = page.locator('#editor img[src^="blob:"]');
  await inserted.waitFor();
  assert.equal(await inserted.evaluate((el) => el.naturalWidth > 0), true);
  await page.locator("#undo").click();
  await inserted.waitFor({ state: "detached" });
  await page.locator("#redo").click();
  await inserted.waitFor();
  assert.deepEqual(outbound, []);
});

test("pages: resize handles commit exactly one image size per drag in DOM and Canvas", async (t) => {
  const page = await openPages(t);
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  const image = page.locator("#editor img").first();
  await image.click();
  const width = async () => (await image.boundingBox()).width;
  const initial = await width();
  await dragHandle(page, '[data-soeditor-dom-resize-handle="se"]', -70, -21);
  const first = await width();
  assert.ok(first < initial - 45);
  await page.locator('[data-kind="canvas"]').click();
  await ready(page, "canvas");
  await dragHandle(page, '[data-soeditor-atom-resize-handle="se"]', -60, -18);
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  assert.ok((await width()) < first - 35);
  await page.locator("#undo").click();
  await page.waitForFunction(
    (expected) =>
      Math.abs(
        document.querySelector("#editor img").getBoundingClientRect().width -
          expected,
      ) < 2,
    first,
  );
  await page.locator("#undo").click();
  await page.waitForFunction(
    (expected) =>
      Math.abs(
        document.querySelector("#editor img").getBoundingClientRect().width -
          expected,
      ) < 2,
    initial,
  );
});

test("pages: mobile outline and fit-to-width work in both modes", async (t) => {
  const page = await openPages(t, "zh");
  await page.setViewportSize({ width: 360, height: 800 });
  await page.locator("#page-outline").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#ruler-toggle").isVisible(), false);
  await page.locator("#outline-toggle").click();
  await page.locator("#headings button").last().click();
  await page.locator("#page-outline").waitFor({ state: "hidden" });
  for (const [mode, selector] of [
    ["canvas", "canvas"],
    ["dom", ".soeditor-page"],
  ]) {
    if (mode === "dom") await page.locator('[data-kind="dom"]').click();
    await ready(page, mode);
    await page.waitForFunction(
      (sel) =>
        document.querySelector("#editor " + sel).getBoundingClientRect()
          .width <= document.querySelector("#editor").clientWidth,
      selector,
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
});

test("pages: automatic overflow repaginates, undo restores page count, and header edits stay out of body text", async (t) => {
  const page = await openPages(t);
  await page.locator("#headings button").nth(2).click();
  await page.keyboard.insertText("Along the coast. ".repeat(140));
  await page.waitForFunction(
    () =>
      Number.parseInt(document.querySelector("#pages-count").textContent) > 2,
  );
  await page.locator("#undo").click();
  await page.locator("#pages-count").filter({ hasText: "2 pages" }).waitFor();
  await page.locator("#headings button").first().click();
  const paper = page
    .locator("#editor canvas[data-soeditor-canvas-target]")
    .first();
  await page.waitForFunction(
    () =>
      document.querySelector("#editor canvas").getBoundingClientRect().top >=
      document.querySelector("#editor").getBoundingClientRect().top,
  );
  await paper.dblclick({ position: { x: 109, y: 48 } });
  await page.keyboard.insertText("Journal");
  await page.keyboard.press("Escape");
  await page.locator('[data-kind="dom"]').click();
  await ready(page, "dom");
  await page
    .locator("[data-soeditor-page-header]")
    .first()
    .filter({ hasText: "Journal" })
    .waitFor();
  assert.doesNotMatch(
    await page.locator(".soeditor-page-content").first().innerText(),
    /Journal/,
  );
});

async function openTable(t, mode = "canvas") {
  const page = await open(t, "?example=table&lang=en");
  await page.setViewportSize({ width: 1360, height: 1000 });
  await ready(page, "canvas");
  await page.locator("#pages-count").filter({ hasText: "2 pages" }).waitFor();
  if (mode === "dom") await tableMode(page, mode);
  return page;
}

async function tableMode(page, mode) {
  await page.locator(`[data-kind="${mode}"]`).click();
  await ready(page, mode);
}
function tool(page, id) {
  return page.locator(`#table-tools button[data-action="${id}"]`);
}
async function tableTracks(page, mode, row = 1) {
  const sel =
    mode === "canvas"
      ? ".soeditor-block-grid-controls-segment"
      : ".soeditor-table-controls-segment";
  // A resize can replace the rail children. Read both axes in a single frame.
  const result = await page.waitForFunction(
    ({ sel, row }) => {
      const track = (axis, index) =>
        document
          .querySelector(
            `${sel}[data-control-axis="${axis}"][data-control-index="${index}"]`,
          )
          ?.getBoundingClientRect();
      const x = track("column", 0),
        y = track("row", row);
      return x?.width && y?.height ? { x: x.toJSON(), y: y.toJSON() } : null;
    },
    { sel, row },
  );
  try {
    return await result.jsonValue();
  } finally {
    await result.dispose();
  }
}
async function dragTable(page, x, y, dx, dy) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}
async function selectPair(page, mode, row = 1) {
  const { x, y } = await tableTracks(page, mode, row);
  await dragTable(page, x.x + 24, y.y + y.height / 2, x.width + 12, 0);
  await page
    .locator("#table-summary")
    .filter({ hasText: "2 selected" })
    .waitFor();
}

for (const mode of ["canvas", "dom"]) {
  test(`table: ${mode} selection, fill, merge and unmerge survive a surface switch`, async (t) => {
    const page = await openTable(t, mode);
    await selectPair(page, mode);
    await tool(page, "fill-4").click();
    await tool(page, "merge-cells").click();
    await page.locator('[data-action="unmerge-cell"]:enabled').waitFor();
    if (mode === "canvas") await tableMode(page, "dom");
    const merged = page.locator("#editor td[colspan='2']");
    await merged.waitFor();
    assert.match(await merged.innerText(), /Indigo scarves/);
    assert.equal(
      await merged.evaluate((el) => el.style.backgroundColor),
      "rgb(255, 224, 226)",
    );
    await tableMode(page, "canvas");
    await tool(page, "unmerge-cell").click();
    await tableMode(page, "dom");
    assert.equal(await merged.count(), 0);
    assert.equal(
      await page.locator("#editor tr").nth(1).locator("td").count(),
      4,
    );
  });
  test(`table: ${mode} clipboard copies and pastes a cell rectangle and undoes a cut`, async (t) => {
    const page = await openTable(t, mode);
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], {
        origin: new URL(page.url()).origin,
      });
    await selectPair(page, mode);
    await page.keyboard.press("ControlOrMeta+c");
    await page.waitForFunction(async () =>
      (await navigator.clipboard.readText()).includes("A–01\tIndigo scarves"),
    );
    await selectPair(page, mode, 3);
    await page.keyboard.press("ControlOrMeta+v");
    await page.locator("#undo:enabled").waitFor();
    if (mode === "canvas") await tableMode(page, "dom");
    const target = page.locator("#editor tr").nth(3);
    await target.filter({ hasText: "Indigo scarves" }).waitFor();
    assert.equal(await page.locator("#editor table table").count(), 0);
    await page.locator("#undo").click();
    await target.filter({ hasText: "Sewn journals" }).waitFor();
    if (mode === "canvas") await tableMode(page, "canvas");
    await selectPair(page, mode);
    await page.keyboard.press("ControlOrMeta+x");
    if (mode === "canvas") await tableMode(page, "dom");
    const first = page.locator("#editor tr").nth(1);
    await first
      .filter({ hasText: "Indigo scarves" })
      .waitFor({ state: "detached" });
    await page.locator("#undo").click();
    await first.filter({ hasText: "Indigo scarves" }).waitFor();
  });
  test(`table: ${mode} drag resizes rows and columns, and can reset both`, async (t) => {
    const page = await openTable(t, mode);
    const { x, y } = await tableTracks(page, mode);
    await dragTable(page, x.x + x.width, y.y + 18, -24, 0);
    await page.locator('[data-action="reset-widths"]:enabled').waitFor();
    const segment =
      mode === "dom"
        ? ".soeditor-table-controls-segment"
        : ".soeditor-block-grid-controls-segment";
    await page.waitForFunction(
      ({ segment, width }) =>
        document
          .querySelector(segment + '[data-control-axis="column"]')
          .getBoundingClientRect().width <
        width - 15,
      { segment, width: x.width },
    );
    const resized = await tableTracks(page, mode);
    await dragTable(
      page,
      resized.x.x + 48,
      resized.y.y + resized.y.height,
      0,
      30,
    );
    await page.locator('[data-action="reset-height"]:enabled').waitFor();
    if (mode === "canvas") await tableMode(page, "dom");
    const cell = page.locator("#editor td").first();
    assert.ok((await cell.boundingBox()).height > y.height + 15);
    assert.ok((await cell.boundingBox()).width < x.width - 12);
    await tool(page, "reset-height").click();
    await tool(page, "reset-widths").click();
    await page.waitForFunction(
      ({ width, height }) => {
        const r = document.querySelector("#editor td").getBoundingClientRect();
        return Math.abs(r.width - width) < 2 && Math.abs(r.height - height) < 2;
      },
      { width: x.width, height: y.height },
    );
  });
}

test("table: row and column edits, nested creation and teardown stay scoped", async (t) => {
  const page = await openTable(t);
  const summary = page.locator("#table-summary");
  for (const [id, counts] of [
    ["insert-row-after", "26 × 4"],
    ["insert-column-before", "26 × 5"],
    ["delete-column", "26 × 4"],
    ["delete-row", "25 × 4"],
  ]) {
    await tool(page, id).click();
    await summary.filter({ hasText: counts }).waitFor();
  }
  await tool(page, "insert-table").click();
  await summary.filter({ hasText: "2 × 2" }).waitFor();
  await tableMode(page, "dom");
  const nested = page.locator("#editor table table");
  await nested.waitFor();
  assert.equal(await nested.locator("td").count(), 4);
  await page.locator("#undo").click();
  await nested.waitFor({ state: "detached" });
  await tableMode(page, "canvas");
  assert.equal(await page.locator(".soeditor-table-controls").count(), 0);
  await tableMode(page, "dom");
  assert.equal(await page.locator(".soeditor-table-controls").count(), 1);
});

test("table: the repeated header is editable on the second sheet and IME commits to the original cell", async (t) => {
  const page = await openTable(t);
  const canvases = page.locator("#editor canvas[data-soeditor-canvas-target]");
  const first = await canvases.first().boundingBox();
  const second = await canvases.nth(1).boundingBox();
  await page.mouse.move(first.x + 200, first.y + 260);
  await page.mouse.wheel(0, second.y - first.y);
  await page.waitForFunction(() => {
    const rect = document
      .querySelectorAll("#editor canvas[data-soeditor-canvas-target]")[1]
      ?.getBoundingClientRect();
    return (
      rect &&
      rect.top <
        document.querySelector("#editor").getBoundingClientRect().top + 60
    );
  });
  await canvases.nth(1).click({ position: { x: 90, y: 117 } });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "tan",
    selectionStart: 3,
    selectionEnd: 3,
  });
  await cdp.send("Input.insertText", { text: "摊" });
  await page.locator("#undo:enabled").waitFor();
  await tableMode(page, "dom");
  const header = page.locator("#editor th").first();
  assert.match(await header.textContent(), /摊/);
  assert.doesNotMatch(await header.textContent(), /tan/);
  assert.equal(await page.locator("#editor tr").count(), 25);
  assert.equal(await page.locator("#editor th").count(), 4);
  await page.locator("#undo").click();
  await header.filter({ hasText: "Booth" }).waitFor();
});

test("table: DOM controls stay inside the viewport and mobile tools follow language", async (t) => {
  const page = await openTable(t, "dom");
  const { y } = await tableTracks(page, "dom");
  const rect = await page.locator("#editor").boundingBox();
  const clipped = await page.evaluate(
    ({ x, y }) =>
      !document.elementFromPoint(x, y)?.closest(".soeditor-table-controls"),
    { x: y.x + 3, y: rect.y + rect.height + 7 },
  );
  assert.equal(clipped, true);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.locator("#page-outline").waitFor({ state: "hidden" });
  await page.locator("#language").click();
  assert.equal(await page.locator("#outline-toggle").textContent(), "表格工具");
  await page.locator("#outline-toggle").click();
  await tool(page, "insert-row-after").click();
  await page.locator("#table-summary").filter({ hasText: "26 行" }).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
});

test("table: DOM resizing at 75% persists document units without shrinking other columns", async (t) => {
  const page = await openTable(t, "dom");
  const row = page.locator("#editor tr").nth(1);
  const cells = row.locator("td");
  const rects = () =>
    cells.evaluateAll((items) =>
      items.map((cell) => {
        const { width, height } = cell.getBoundingClientRect();
        return { width, height };
      }),
    );
  const baseline = await rects();
  await page.locator("#zoom").selectOption("75");
  await page.waitForFunction(
    (width) =>
      Math.abs(
        document.querySelector("#editor td").getBoundingClientRect().width -
          width * 0.75,
      ) < 1,
    baseline[0].width,
  );
  await cells.first().hover();
  const zoomed = await rects();
  await page.waitForFunction(
    (w) =>
      Math.abs(
        document
          .querySelector(
            ".soeditor-table-controls-segment[data-control-axis=column]",
          )
          .getBoundingClientRect().width - w,
      ) < 1,
    zoomed[0].width,
  );
  const { x, y } = await tableTracks(page, "dom");
  await dragTable(page, x.x + x.width, y.y + 14, -15, 0);
  await page.locator('[data-action="reset-widths"]:enabled').waitFor();
  const after = await rects();
  assert.ok(Math.abs(after[0].width - zoomed[0].width + 15) < 1);
  assert.ok(Math.abs(after[1].width - zoomed[1].width) < 1);
  const resized = await tableTracks(page, "dom");
  await dragTable(
    page,
    resized.x.x + 46,
    resized.y.y + resized.y.height,
    0,
    24,
  );
  await page.locator('[data-action="reset-height"]:enabled').waitFor();
  await page.locator("#zoom").selectOption("100");
  const full = await rects();
  assert.ok(Math.abs(full[0].width - baseline[0].width + 20) < 1);
  assert.ok(Math.abs(full[1].width - baseline[1].width) < 1);
  assert.ok(Math.abs(full[0].height - baseline[0].height - 32) < 1);
  await page.locator("#undo").click();
  await page.waitForFunction(
    (h) =>
      Math.abs(
        document.querySelector("#editor td").getBoundingClientRect().height - h,
      ) < 1,
    baseline[0].height,
  );
  await page.locator("#undo").click();
  await page.waitForFunction(
    (w) =>
      Math.abs(
        document.querySelector("#editor td").getBoundingClientRect().width - w,
      ) < 1,
    baseline[0].width,
  );
});

test("table: dragging across sheets selects source cells without the repeated header", async (t) => {
  const page = await openTable(t);
  const sheets = page.locator("#editor canvas[data-soeditor-canvas-target]");
  const first = await sheets.first().boundingBox();
  await page.mouse.move(first.x + 200, first.y + 330);
  await page.mouse.wheel(0, 815);
  await page.waitForFunction(() => {
    const paper = document
      .querySelectorAll("#editor canvas[data-soeditor-canvas-target]")[1]
      ?.getBoundingClientRect();
    const host = document.querySelector("#editor").getBoundingClientRect();
    return paper && paper.y - host.top < 370;
  });
  // From the last body row on page one to the first on page two, skipping
  // the page footer, paper gap, page header and repeated table heading.
  const second = await sheets.nth(1).boundingBox();
  await dragTable(page, second.x + 108, second.y - 161, 160, 330);
  await page
    .locator("#table-summary")
    .filter({ hasText: "4 selected" })
    .waitFor();
  await tool(page, "fill-5").click();
  await tableMode(page, "dom");
  const cells = await page
    .locator("#editor :is(td, th)")
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.style.backgroundColor === "rgb(237, 227, 255)")
        .map((n) => n.textContent.trim()),
    );
  assert.deepEqual(cells, ["B–03", "Floral marks", "B–04", "Screen prints"]);
});
