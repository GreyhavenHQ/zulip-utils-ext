// Zulip Cloud (*.zulipchat.com) is covered by the static content script in
// the manifest. Self-hosted servers live on arbitrary domains, so the user
// grants each one from the popup and we register the same scripts for it here.

const SCRIPT_ID = "zulip-utils-granted-sites";
const [STATIC_SCRIPT] = chrome.runtime.getManifest().content_scripts;
const FILES = STATIC_SCRIPT.js;

let queue = Promise.resolve();

function syncRegistration() {
  queue = queue.then(doSync).catch((error) => console.warn("Utils for Zulip:", error));
  return queue;
}

async function doSync() {
  const { origins = [] } = await chrome.permissions.getAll();
  const matches = origins.filter((origin) => !STATIC_SCRIPT.matches.includes(origin));
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });

  if (matches.length === 0) {
    if (existing.length > 0) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    return;
  }

  const script = { id: SCRIPT_ID, matches, js: FILES, runAt: "document_idle" };
  if (existing.length > 0) {
    await chrome.scripting.updateContentScripts([script]);
  } else {
    await chrome.scripting.registerContentScripts([{ ...script, persistAcrossSessions: true }]);
  }
}

// Start working in tabs that are already open, so no reload is needed.
async function injectIntoOpenTabs(origins) {
  if (origins.length === 0) return;
  const tabs = await chrome.tabs.query({ url: origins });
  await Promise.all(
    tabs.map((tab) =>
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FILES }).catch(() => {}),
    ),
  );
}

chrome.runtime.onInstalled.addListener(syncRegistration);
chrome.runtime.onStartup.addListener(syncRegistration);

chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  await syncRegistration();
  await injectIntoOpenTabs(origins).catch(() => {});
});

chrome.permissions.onRemoved.addListener(syncRegistration);
