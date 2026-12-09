// Shared by the content scripts and the popup: the list of utilities and
// their on/off settings. To add a utility, add an entry here and a matching
// `ZulipUtils.features[id] = { start, stop }` content script.
(() => {
  if (globalThis.ZulipUtils) return;

  const UTILS = [
    {
      id: "imagePreview",
      title: "Image preview in compose box",
      description:
        "Shows a small thumbnail in front of each image link while you write or edit a message. Hover it to see the full image.",
      defaultEnabled: true,
    },
    {
      id: "pinnedMessages",
      title: "Pin messages to a topic",
      description:
        "Adds a pin button to each message and a pin menu to the topic header that lists that topic's pinned messages. Pins are personal and saved in this browser.",
      defaultEnabled: true,
    },
  ];

  const STORAGE_KEY = "enabledUtils";

  async function getEnabled() {
    const stored = (await chrome.storage.sync.get(STORAGE_KEY))[STORAGE_KEY] ?? {};
    return Object.fromEntries(UTILS.map((u) => [u.id, stored[u.id] ?? u.defaultEnabled]));
  }

  async function setEnabled(id, on) {
    const enabled = await getEnabled();
    enabled[id] = Boolean(on);
    await chrome.storage.sync.set({ [STORAGE_KEY]: enabled });
  }

  globalThis.ZulipUtils = {
    UTILS,
    STORAGE_KEY,
    SHUTDOWN_MESSAGE: "zulip-utils:shutdown",
    getEnabled,
    setEnabled,
    features: {},
  };
})();
