// End-to-end check: loads the real extension into Chromium and drives it
// against test/fake-zulip.html.
//
//   npm install && npx playwright install chromium && npm test
//
// Set CHROMIUM_PATH to reuse an existing Chromium / Chrome for Testing build.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = process.env.SHOTS_DIR;

// --- fake Zulip server ------------------------------------------------------
const page_html = await readFile(path.join(root, "test/fake-zulip.html"));
const image = await readFile(path.join(root, "icons/icon-128.png"));
const server = createServer((request, response) => {
  if (request.url.startsWith("/user_uploads/missing/")) {
    response.writeHead(404).end();
  } else if (request.url.startsWith("/user_uploads/")) {
    response.writeHead(200, { "content-type": "image/png" }).end(image);
  } else {
    response.writeHead(200, { "content-type": "text/html" }).end(page_html);
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

// --- a copy of the extension that is pre-granted the test origin -------------
// (stands in for the user clicking "Turn on for this site" in the popup)
const work = await mkdtemp(path.join(tmpdir(), "zulip-utils-e2e-"));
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
  viewport: { width: 1000, height: 700 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});

let failed = false;
const step = async (name, run) => {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed = true;
    console.log(`FAIL ${name}\n     ${String(error.message).split("\n").join("\n     ")}`);
  }
};
const shot = async (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(worker.url()).host;

  await step("background registers the content scripts for a granted site", async () => {
    await assert.doesNotReject(
      waitFor(async () => {
        const scripts = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
        return scripts.length === 1 && scripts[0].matches.includes("http://127.0.0.1/*");
      }),
    );
  });

  const page = await context.newPage();
  await page.goto(origin);
  const layer = page.locator("#zulip-utils-layer");
  const chips = layer.locator(".chips:not([hidden]) .chip:not([hidden])");
  const uploaded = layer.locator(".chips:not([hidden]) .chip:not([hidden]):not(.pending)");
  const popover = layer.locator(".popover");

  const paste = (selector, name = "image.png") =>
    page.evaluate(
      async ([selector, name]) => {
        const blob = await (await fetch("/user_uploads/seed/seed.png")).blob();
        const data = new DataTransfer();
        data.items.add(new File([blob], name, { type: "image/png" }));
        const textarea = document.querySelector(selector);
        textarea.focus();
        textarea.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      },
      [selector, name],
    );

  // Where the text after `prefix` starts on the first line of a textarea,
  // worked out independently of the extension (canvas text metrics).
  const firstLineSpot = (selector, prefix) =>
    page.evaluate(
      ([selector, prefix]) => {
        const textarea = document.querySelector(selector);
        const style = getComputedStyle(textarea);
        const rect = textarea.getBoundingClientRect();
        const canvas = document.createElement("canvas").getContext("2d");
        canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
        return {
          x: rect.left + textarea.clientLeft + parseFloat(style.paddingLeft) + canvas.measureText(prefix).width,
          lineTop: rect.top + textarea.clientTop + parseFloat(style.paddingTop),
          lineHeight,
        };
      },
      [selector, prefix],
    );
  // Ground truth for wrapped text: a full-style copy of the textarea laid
  // over it, measured with a DOM Range.
  const charSpot = (selector, index) =>
    page.evaluate(
      ([selector, index]) => {
        const textarea = document.querySelector(selector);
        const style = getComputedStyle(textarea);
        const rect = textarea.getBoundingClientRect();
        const copy = document.createElement("div");
        for (const property of style) copy.style.setProperty(property, style.getPropertyValue(property));
        Object.assign(copy.style, { position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, margin: "0", height: "auto", visibility: "hidden" });
        copy.textContent = textarea.value;
        document.body.append(copy);
        const range = document.createRange();
        range.setStart(copy.firstChild, index);
        range.setEnd(copy.firstChild, index + 1);
        const box = range.getClientRects()[0];
        copy.remove();
        return { x: box.left, centre: box.top + box.height / 2 };
      },
      [selector, index],
    );

  const assertOnLine = (box, spot, line, label) => {
    const centre = box.y + box.height / 2;
    const expected = spot.lineTop + spot.lineHeight * (line + 0.5);
    assert.ok(Math.abs(centre - expected) <= 3, `${label}: vertical centre ${centre} should be near ${expected}`);
  };

  await step("no chips for an empty compose box", async () => {
    await page.waitForSelector("#zulip-utils-layer", { state: "attached" });
    assert.equal(await chips.count(), 0);
  });

  await step("pasting shows a local preview immediately, while uploading", async () => {
    await page.fill("#compose-textarea", "Here is the screenshot: ");
    await paste("#compose-textarea");
    await chips.first().waitFor();
    assert.equal(await chips.count(), 1);
    assert.match(await chips.first().getAttribute("class"), /pending/);
    assert.match(await chips.first().locator("img").getAttribute("src"), /^blob:/);
    assert.match(await page.inputValue("#compose-textarea"), /\[Uploading image\.png…\]\(\)/);
    const spot = await firstLineSpot("#compose-textarea", "Here is the screenshot: ");
    const box = await chips.first().boundingBox();
    assert.ok(Math.abs(box.x - spot.x) <= 2, `pending chip x ${box.x} should be at the placeholder (${spot.x})`);
    assertOnLine(box, spot, 0, "pending chip");
    await shot(page, "1-uploading");
  });

  await step("the preview switches to the uploaded file once the link appears", async () => {
    await layer.locator(".chip:not(.pending)").waitFor();
    assert.equal(await chips.count(), 1);
    assert.equal(await chips.first().locator("img").getAttribute("src"), `${origin}/user_uploads/2/ab/upload1/image.png`);
  });

  await step("the thumbnail sits at the start of its link", async () => {
    const spot = await firstLineSpot("#compose-textarea", "Here is the screenshot: ");
    const box = await chips.first().boundingBox();
    assert.ok(Math.abs(box.x - spot.x) <= 2, `chip x ${box.x} should be at the link start (${spot.x})`);
    assertOnLine(box, spot, 0, "chip");
  });

  await step("hovering a chip shows the full image with its size", async () => {
    await chips.first().hover();
    await page.waitForFunction(() =>
      /image\.png · 128×128/.test(document.querySelector("#zulip-utils-layer").shadowRoot.querySelector(".caption").textContent),
    );
    assert.match(await popover.getAttribute("class"), /open/);
    const box = await popover.boundingBox();
    const chip = await chips.first().boundingBox();
    assert.ok(box.y + box.height <= chip.y, "popover sits above the chip");
    assert.ok(box.x >= 0 && box.x + box.width <= 1000, "popover stays inside the viewport");
    await shot(page, "2-hover");
    await page.mouse.move(10, 10);
    await waitFor(async () => !/open/.test(await popover.getAttribute("class")));
  });

  await step("clicking a chip pins the preview without tripping Zulip's handlers", async () => {
    await chips.first().click();
    assert.match(await popover.getAttribute("class"), /pinned/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "compose-textarea", "focus stays in the textarea");
    await page.mouse.move(10, 10);
    assert.match(await popover.getAttribute("class"), /open/, "stays open after the mouse leaves");
    await page.keyboard.press("Escape");
    assert.doesNotMatch(await popover.getAttribute("class"), /open/);
    assert.equal(await page.evaluate(() => window.closedByOutsideClick), false);
    assert.equal(await page.evaluate(() => window.closedByEscape), false);
  });

  await step("a second paste adds a second chip", async () => {
    await paste("#compose-textarea", "second.png");
    await waitFor(async () => (await uploaded.count()) === 2);
    const [first, second] = [await chips.nth(0).boundingBox(), await chips.nth(1).boundingBox()];
    assert.ok(second.x > first.x + 100 || second.y > first.y, "each chip is at its own link");
    await shot(page, "3-two-images");
  });

  await step("removing a link from the text removes its chip", async () => {
    const value = await page.inputValue("#compose-textarea");
    await page.fill("#compose-textarea", value.replace(/!\[second\.png\]\([^)]*\)/, ""));
    await waitFor(async () => (await chips.count()) === 1);
    await page.fill("#compose-textarea", "");
    await waitFor(async () => (await chips.count()) === 0);
  });

  await step("thumbnails follow their link across lines, wrapping and typing", async () => {
    const link = "![shot.png](/user_uploads/2/ab/lines/shot.png)";
    await page.fill("#compose-textarea", `first line\nsecond line\n${link} trailing words`);
    const spot = await firstLineSpot("#compose-textarea", "");
    await waitFor(async () => (await chips.count()) === 1);
    let box = await chips.first().boundingBox();
    assert.ok(Math.abs(box.x - spot.x) <= 2, `chip x ${box.x} should be at the line start (${spot.x})`);
    assertOnLine(box, spot, 2, "chip on third line");

    // Typing before the link pushes the chip along with it.
    await page.fill("#compose-textarea", `first line\nsecond line\nlook: ${link} trailing words`);
    const moved = await firstLineSpot("#compose-textarea", "look: ");
    await waitFor(async () => Math.abs((await chips.first().boundingBox()).x - moved.x) <= 2);

    // Long text wraps (and may break inside the link itself); the chips
    // still land on the first character of each link.
    const filler = "word ".repeat(22).trim();
    const text = `${filler} ${link} and then some more words ${link.replace("shot", "other")} the end`;
    await page.fill("#compose-textarea", text);
    await waitFor(async () => (await chips.count()) === 2);
    const starts = [text.indexOf("![shot"), text.indexOf("![other")];
    for (const [i, index] of starts.entries()) {
      const truth = await charSpot("#compose-textarea", index);
      const chip = await chips.nth(i).boundingBox();
      assert.ok(Math.abs(chip.x - truth.x) <= 2, `chip ${i} x ${chip.x} should be ${truth.x}`);
      assert.ok(Math.abs(chip.y + chip.height / 2 - truth.centre) <= 3, `chip ${i} centre should be ${truth.centre}`);
    }
    const last = await chips.nth(1).boundingBox();
    assert.ok(last.y > spot.lineTop + spot.lineHeight * 0.9, "the text really did wrap onto a second line");
    await shot(page, "3b-wrapped");
  });

  await step("a chip scrolls with its line and hides when the line is out of view", async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
    await page.fill("#compose-textarea", `${lines}\n![deep.png](/user_uploads/2/ab/deep/deep.png)`);
    await page.evaluate(() => (document.querySelector("#compose-textarea").scrollTop = 0));
    await waitFor(async () => (await chips.count()) === 0);
    await page.evaluate(() => {
      const textarea = document.querySelector("#compose-textarea");
      textarea.scrollTop = textarea.scrollHeight;
    });
    await waitFor(async () => (await chips.count()) === 1);
    const area = await page.locator("#compose-textarea").boundingBox();
    const box = await chips.first().boundingBox();
    assert.ok(box.y >= area.y && box.y + box.height <= area.y + area.height, "chip is inside the textarea");
    await shot(page, "3c-scrolled");
    await page.fill("#compose-textarea", "");
    await waitFor(async () => (await chips.count()) === 0);
  });

  await step("the edit box previews only this server's image uploads", async () => {
    await page.click("#edit");
    await waitFor(async () => (await chips.count()) === 1);
    assert.equal(await chips.first().locator("img").getAttribute("src"), `${origin}/user_uploads/2/cd/existing/before.png`);
    const spot = await firstLineSpot(".message_edit_content", "Look at this ");
    const box = await chips.first().boundingBox();
    assert.ok(Math.abs(box.x - spot.x) <= 2, `edit chip x ${box.x} should be at the link start (${spot.x})`);
    assertOnLine(box, spot, 0, "edit chip");
    await shot(page, "4-edit");
  });

  await step("a file that fails to load is marked instead of showing a blank chip", async () => {
    await page.fill("#compose-textarea", "![gone.png](/user_uploads/missing/gone.png)");
    await layer.locator(".chip.broken").waitFor();
    await page.fill("#compose-textarea", "");
  });

  await step("chips hide when the textarea is covered", async () => {
    await page.fill("#compose-textarea", "![a.png](/user_uploads/2/ab/a/a.png)");
    await waitFor(async () => (await chips.count()) === 2);
    await page.evaluate(() => {
      const modal = document.createElement("div");
      modal.id = "modal";
      modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:1000";
      document.body.append(modal);
    });
    await waitFor(async () => (await chips.count()) === 0);
    await page.evaluate(() => document.getElementById("modal").remove());
    await waitFor(async () => (await chips.count()) === 2);
  });

  // --- pinned messages ------------------------------------------------------
  const row = (id) => page.locator(`.message_row[data-message-id="${id}"]`);
  const pinButton = (id) => row(id).locator(".zu-pin-button");
  const pinToggles = page.locator(".message_header .zu-pin-toggle");
  const panel = page.locator("#zulip-utils-pins-layer .panel");
  const pin = async (id) => {
    await row(id).hover();
    await pinButton(id).click();
  };

  await step("every topic header gets a pin menu button, direct messages do not", async () => {
    await page.fill("#compose-textarea", "");
    await waitFor(async () => (await pinToggles.count()) === 2);
    assert.equal(await page.locator(".message_header_private_message .zu-pin-toggle").count(), 0);
    assert.equal(await pinToggles.first().getAttribute("aria-label"), "Pinned messages");
  });

  await step("hovering a message shows a pin button without moving the text", async () => {
    const before = await row(102).locator(".message_content").boundingBox();
    assert.equal(await pinButton(102).count(), 0, "not added until hovered");
    await row(102).hover();
    await pinButton(102).waitFor();
    const after = await row(102).locator(".message_content").boundingBox();
    assert.deepEqual(after, before, "message text keeps its size and position");
    const button = await pinButton(102).boundingBox();
    const reaction = await row(102).locator(".reaction_button").boundingBox();
    assert.ok(button.x + button.width <= reaction.x + 1, "pin sits to the left of Zulip's own buttons");
    await row(301).hover();
    assert.equal(await pinButton(301).count(), 0, "no pin button on direct messages");
  });

  await step("clicking the pin pins the message, and only does that", async () => {
    await pin(101);
    await waitFor(async () => /zu-pinned/.test(await pinButton(101).getAttribute("class")));
    assert.equal(await pinButton(101).getAttribute("aria-pressed"), "true");
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages (1)");
    assert.equal(await pinToggles.first().locator(".zu-pin-count").textContent(), "1");
    assert.equal(await pinToggles.nth(1).getAttribute("aria-label"), "Pinned messages", "other topics are unaffected");
    assert.equal(await page.evaluate(() => window.replyOpened), false, "did not open a reply");
    await page.mouse.move(600, 650);
    assert.equal(await pinButton(101).evaluate((node) => getComputedStyle(node).opacity), "1", "stays visible when not hovered");
  });

  await step("the topic's pin menu lists pinned messages with a preview", async () => {
    await pin(102); // a follow-up message: the sender comes from the message above
    await pinToggles.first().click();
    await panel.waitFor();
    assert.equal(await page.evaluate(() => window.narrowed), false, "did not narrow to the topic");
    const items = panel.locator(".item");
    assert.equal(await items.count(), 2);
    assert.equal(await items.nth(0).locator(".sender").textContent(), "Priya Raman");
    assert.match(await items.nth(0).locator(".text").textContent(), /^Staging credentials rotate every Monday/);
    assert.match(await items.nth(0).locator(".when").textContent(), /^Dec \d, 10:28 AM$/);
    assert.equal(await items.nth(1).locator(".sender").textContent(), "Priya Raman");
    assert.match(await items.nth(1).locator(".text").textContent(), /^This follow-up message is long/);
    const [box, toggle] = [await panel.boundingBox(), await pinToggles.first().boundingBox()];
    assert.ok(box.y >= toggle.y + toggle.height, "menu drops down below the button");
    await shot(page, "6-pins-menu");
  });

  await step("another topic has its own, empty menu", async () => {
    await pinToggles.nth(1).click();
    await waitFor(async () => /Nothing pinned/.test((await panel.textContent()) ?? ""));
    assert.equal(await panel.locator(".item").count(), 0);
    await page.keyboard.press("Escape");
    await waitFor(async () => (await panel.count()) === 0);
    assert.equal(await page.evaluate(() => window.closedByEscape), false, "Escape closed only the menu");
  });

  await step("clicking a pinned message goes to it", async () => {
    await pinToggles.first().click();
    await panel.locator(".item").nth(1).click();
    await waitFor(async () => (await page.evaluate(() => location.hash)) === "#narrow/channel/7-engineering/topic/deploys/near/102");
    assert.equal(await panel.count(), 0, "menu closes");
  });

  await step("pins survive a reload and Zulip re-rendering the list", async () => {
    await page.reload();
    await page.click("#edit"); // later steps expect the edit box to be open again
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages (2)");
    await waitFor(async () => (await page.locator(".zu-pin-button.zu-pinned").count()) === 2);
    await page.evaluate(() => window.renderMessages());
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages (2)");
    await waitFor(async () => (await page.locator(".zu-pin-button.zu-pinned").count()) === 2);
  });

  await step("pins stay with a topic when it is marked resolved", async () => {
    await page.evaluate(() => window.renderMessages("✔ deploys"));
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages (2)");
    await pinToggles.first().click();
    assert.equal(await panel.locator(".item").count(), 2);
    assert.match(await panel.locator(".title").textContent(), /in deploys$/);
  });

  await step("a message can be unpinned from the menu or from its own button", async () => {
    await panel.locator("li").first().hover();
    await panel.locator(".unpin").first().click();
    await waitFor(async () => (await panel.locator(".item").count()) === 1);
    assert.doesNotMatch(await pinButton(101).getAttribute("class"), /zu-pinned/);
    await page.keyboard.press("Escape");
    await pin(102);
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages");
    assert.equal(await page.locator(".zu-pin-button.zu-pinned").count(), 0);
    await pin(103);
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages (1)");
  });

  await step("each utility has its own switch; switching pins off removes every trace", async () => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
    const toggle = popup.getByRole("switch", { name: /Pin messages/ });
    assert.equal(await toggle.isChecked(), true);
    await toggle.click();
    await waitFor(async () => (await page.locator(".zu-pin-button, .zu-pin-toggle, #zulip-utils-pins-layer, #zulip-utils-pins-style").count()) === 0);
    assert.equal(await page.locator("#zulip-utils-layer").count(), 1, "image preview keeps running");
    await toggle.click();
    await waitFor(async () => (await pinToggles.first().getAttribute("aria-label")) === "Pinned messages (1)");
    await waitFor(async () => (await page.locator(".zu-pin-button.zu-pinned").count()) === 1);
    await popup.close();
    await page.fill("#compose-textarea", "![a.png](/user_uploads/2/ab/a/a.png)");
    await waitFor(async () => (await chips.count()) === 2);
  });

  await step("the popup toggle turns the utility off and on without a reload", async () => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/src/popup/popup.html`);
    const toggle = popup.getByRole("switch", { name: /Image preview/ });
    assert.equal(await toggle.isChecked(), true);
    await shot(popup, "5-popup");
    await toggle.click();
    await waitFor(async () => (await page.locator("#zulip-utils-layer").count()) === 0);
    await toggle.click();
    await waitFor(async () => (await chips.count()) === 2);
    await popup.close();
  });

  await step("turning a site off stops it in open tabs, and turning it on restarts it without a reload", async () => {
    // What the popup's "Turn off on this site" sends before dropping the permission...
    await worker.evaluate(async () => {
      for (const tab of await chrome.tabs.query({ url: "http://127.0.0.1/*" })) {
        await chrome.tabs.sendMessage(tab.id, { type: "zulip-utils:shutdown" });
      }
    });
    await waitFor(async () => (await page.locator("#zulip-utils-layer").count()) === 0);
    // ...and what the background worker does when the permission is granted.
    await worker.evaluate(() => injectIntoOpenTabs(["http://127.0.0.1/*"]));
    await waitFor(async () => (await chips.count()) === 2);
    assert.equal(await page.locator("#zulip-utils-layer").count(), 1, "re-injecting does not duplicate the layer");
  });
} finally {
  await context.close();
  server.close();
  await rm(work, { recursive: true, force: true });
}

async function waitFor(check, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for: ${check}`);
}

process.exit(failed ? 1 : 0);
