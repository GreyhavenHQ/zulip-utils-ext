const ZU = globalThis.ZulipUtils;
const statusEl = document.getElementById("site-status");
const hintEl = document.getElementById("site-hint");
const actionEl = document.getElementById("site-action");
const utilsEl = document.getElementById("utils");

const STATIC_MATCHES = chrome.runtime.getManifest().content_scripts.flatMap((script) => script.matches);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// --- utilities ------------------------------------------------------------

async function renderUtils() {
  const enabled = await ZU.getEnabled();
  utilsEl.replaceChildren(
    ...ZU.UTILS.map((util) => {
      const text = el("span", "util-text");
      text.append(el("span", "util-title", util.title), el("span", "util-description", util.description));

      const toggle = el("input");
      toggle.type = "checkbox";
      toggle.setAttribute("role", "switch");
      toggle.checked = enabled[util.id];
      toggle.addEventListener("change", () => ZU.setEnabled(util.id, toggle.checked));

      const label = el("label");
      label.append(text, toggle);
      const item = el("li");
      item.append(label);
      return item;
    }),
  );
}

// --- current site ---------------------------------------------------------

async function currentSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url;
  try {
    url = new URL(tab.url);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return { tabId: tab.id, host: url.hostname, pattern: `${url.protocol}//${url.hostname}/*` };
}

// Matches the static `https://*.zulipchat.com/*` style entries in the manifest.
function isBuiltIn(site) {
  return STATIC_MATCHES.some((match) => {
    const [, scheme, host] = /^(\w+):\/\/([^/]+)\//.exec(match) ?? [];
    if (!site.pattern.startsWith(`${scheme}://`)) return false;
    return host.startsWith("*.") ? site.host.endsWith(host.slice(1)) : site.host === host;
  });
}

async function looksLikeZulip(tabId) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => Boolean(document.querySelector("#compose-textarea, #page-params, textarea.message-textarea")),
    });
    return result;
  } catch {
    return null;
  }
}

function show({ status, on = false, hint = "", action = null }) {
  statusEl.textContent = status;
  statusEl.classList.toggle("on", on);
  hintEl.textContent = hint;
  hintEl.hidden = !hint;
  actionEl.hidden = !action;
  if (action) {
    actionEl.textContent = action.label;
    actionEl.className = action.quiet ? "quiet" : "";
    actionEl.onclick = action.run;
  }
}

async function renderSite() {
  const site = await currentSite();
  if (!site) {
    show({ status: "Not a Zulip tab", hint: "Open your Zulip in a tab, then click this icon to turn the utilities on there." });
    return;
  }
  if (isBuiltIn(site)) {
    show({ status: `Active on ${site.host}`, on: true, hint: "Zulip Cloud works out of the box." });
    return;
  }
  if (await chrome.permissions.contains({ origins: [site.pattern] })) {
    show({
      status: `Active on ${site.host}`,
      on: true,
      action: { label: "Turn off on this site", quiet: true, run: () => disable(site) },
    });
    return;
  }
  const zulip = await looksLikeZulip(site.tabId);
  show({
    status: site.host,
    hint:
      zulip === false
        ? "This page doesn't look like Zulip. You can still turn the utilities on here."
        : "Self-hosted Zulip needs a one-time OK per site.",
    action: { label: "Turn on for this site", run: () => enable(site) },
  });
}

async function enable(site) {
  // Chrome may close this popup while it asks for confirmation; the
  // background worker reacts to the grant, so nothing is lost if it does.
  await chrome.permissions.request({ origins: [site.pattern] });
  await renderSite();
}

async function disable(site) {
  const tabs = await chrome.tabs.query({ url: site.pattern });
  await Promise.all(
    tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: ZU.SHUTDOWN_MESSAGE }).catch(() => {})),
  );
  await chrome.permissions.remove({ origins: [site.pattern] });
  await renderSite();
}

renderUtils();
renderSite();
