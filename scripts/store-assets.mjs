// Renders the Chrome Web Store images into store/ by running the real
// extension on store/demo.html.
//
//   node scripts/store-assets.mjs      (CHROMIUM_PATH works as in the tests)
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "store");
const files = {
  "/": [await readFile(path.join(out, "demo.html")), "text/html"],
  "/icon.png": [await readFile(path.join(root, "icons/icon-128.png")), "image/png"],
};
const chart = await readFile(path.join(out, "demo-chart.svg"));

const server = createServer((request, response) => {
  const [body, type] = request.url.startsWith("/user_uploads/") ? [chart, "image/svg+xml"] : files[request.url] ?? [];
  if (!body) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": type }).end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

// Same trick as the tests: a copy of the extension pre-granted the demo origin.
const work = await mkdtemp(path.join(tmpdir(), "zulip-utils-store-"));
const extension = path.join(work, "extension");
for (const entry of ["manifest.json", "src", "icons"]) {
  await cp(path.join(root, entry), path.join(extension, entry), { recursive: true });
}
const manifest = JSON.parse(await readFile(path.join(extension, "manifest.json"), "utf8"));
manifest.host_permissions = ["http://127.0.0.1/*"];
await writeFile(path.join(extension, "manifest.json"), JSON.stringify(manifest));

const context = await chromium.launchPersistentContext(path.join(work, "profile"), {
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || undefined,
  channel: process.env.CHROMIUM_PATH ? undefined : "chromium",
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});

// The store wants JPEG or PNG without an alpha channel; JPEG is the simple way.
const save = (page, name, options = {}) =>
  page.screenshot({ path: path.join(out, name), type: "jpeg", quality: 95, ...options });

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;
  // The worker registers the scripts for the granted origin just after start-up.
  for (let i = 0; i < 100; i++) {
    if ((await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts())).length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  // 1. The thumbnail in front of the link, with the hover preview open.
  const page = await context.newPage();
  await page.goto(origin);
  await page.fill(
    "#compose-textarea",
    "Here's this morning's graph: ![image.png](/user_uploads/2/9f/Kx3vQmT8sLw2/image.png)\np95 dropped right after the cache deploy.",
  );
  const chip = page.locator("#zulip-utils-layer .chip:not([hidden])");
  await chip.waitFor();
  files["/base.jpg"] = [await page.screenshot({ type: "jpeg", quality: 95 }), "image/jpeg"];
  await chip.hover();
  await page.waitForFunction(() =>
    /×/.test(document.querySelector("#zulip-utils-layer").shadowRoot.querySelector(".caption").textContent),
  );
  await page.waitForTimeout(400);
  await save(page, "screenshot-1-preview.jpg");

  // 2. The popup, shown where Chrome opens it: top right, over the page.
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 340, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
  await popup.getByRole("switch").first().waitFor();
  // Opened as a tab the popup has no Zulip tab to describe; show the state a
  // user sees on their own server instead.
  await popup.evaluate(() => {
    document.getElementById("site-status").textContent = "Active on zulip.example.com";
    document.getElementById("site-status").classList.add("on");
    document.getElementById("site-hint").hidden = true;
    const button = document.getElementById("site-action");
    button.textContent = "Turn off on this site";
    button.className = "quiet";
    button.hidden = false;
  });
  files["/popup.png"] = [await popup.locator("body").screenshot({ type: "png" }), "image/png"];
  await popup.close();

  files["/frame"] = [
    Buffer.from(`<!doctype html><style>
      body { margin: 0; width: 1280px; height: 800px; overflow: hidden; background: url(/base.jpg); }
      .shade { position: fixed; inset: 0; background: rgba(16, 20, 28, 0.28); }
      img { position: fixed; top: 14px; right: 26px; width: 340px; border-radius: 12px;
            box-shadow: 0 18px 50px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(0, 0, 0, 0.12); }
    </style><div class="shade"></div><img src="/popup.png" />`),
    "text/html",
  ];
  await page.goto(`${origin}/frame`);
  await page.waitForFunction(() => document.images[0].complete);
  await save(page, "screenshot-2-toggles.jpg");

  // 3. Pinned messages: two pins and the topic's pin menu open.
  await page.goto(origin);
  for (const id of [41, 42]) {
    await page.hover(`.message_row[data-message-id="${id}"]`);
    await page.click(`.message_row[data-message-id="${id}"] .zu-pin-button`);
  }
  await page.click(".zu-pin-toggle");
  await page.locator("#zulip-utils-pins-layer .item").nth(1).waitFor();
  await page.hover(`.message_row[data-message-id="44"]`);
  await page.waitForTimeout(400);
  await save(page, "screenshot-3-pins.jpg");

  // 4. Small promo tile (440x280).
  files["/promo"] = [
    Buffer.from(`<!doctype html><style>
      body { margin: 0; width: 440px; height: 280px; display: grid; place-content: center; justify-items: center; gap: 14px;
             background: linear-gradient(160deg, #5c6ef0, #34439f); color: #fff; text-align: center;
             font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
      img { width: 84px; height: 84px; filter: drop-shadow(0 8px 18px rgba(0, 0, 0, 0.3)); }
      h1 { margin: 0; font-size: 34px; font-weight: 700; letter-spacing: -0.01em; }
      p { margin: -6px 0 0; font-size: 16px; opacity: 0.88; }
    </style><img src="/icon.png" /><h1>Utils for Zulip</h1><p>Image previews and pinned messages</p>`),
    "text/html",
  ];
  await page.setViewportSize({ width: 440, height: 280 });
  await page.goto(`${origin}/promo`);
  await page.waitForFunction(() => document.images[0].complete);
  await save(page, "promo-small-440x280.jpg");

  console.log("store/screenshot-1-preview.jpg\nstore/screenshot-2-toggles.jpg\nstore/screenshot-3-pins.jpg\nstore/promo-small-440x280.jpg");
} finally {
  await context.close();
  server.close();
  await rm(work, { recursive: true, force: true });
}
