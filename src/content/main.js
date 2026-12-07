// Starts and stops utilities according to the user's toggles. This file can
// be injected more than once into the same page (static match, dynamic
// registration, or "enable on this site"), so everything is idempotent.
(() => {
  const ZU = globalThis.ZulipUtils;
  if (!ZU) return;

  if (!ZU.boot) {
    const running = new Set();
    let active = false;

    const stopAll = () => {
      for (const id of running) ZU.features[id].stop();
      running.clear();
    };

    const apply = async () => {
      let enabled;
      try {
        enabled = await ZU.getEnabled();
      } catch {
        // The extension was reloaded or removed underneath this page.
        ZU.shutdown();
        return;
      }
      if (!active) return;
      for (const [id, feature] of Object.entries(ZU.features)) {
        if (enabled[id] && !running.has(id)) {
          feature.start();
          running.add(id);
        } else if (!enabled[id] && running.has(id)) {
          feature.stop();
          running.delete(id);
        }
      }
    };

    const onStorage = (changes, area) => {
      if (area === "sync" && ZU.STORAGE_KEY in changes) apply();
    };
    const onMessage = (message) => {
      if (message?.type === ZU.SHUTDOWN_MESSAGE) ZU.shutdown();
    };

    ZU.isAlive = () => Boolean(globalThis.chrome?.runtime?.id);

    ZU.boot = () => {
      if (active) return;
      active = true;
      chrome.storage.onChanged.addListener(onStorage);
      chrome.runtime.onMessage.addListener(onMessage);
      apply();
    };

    ZU.shutdown = () => {
      if (!active) return;
      active = false;
      stopAll();
      try {
        chrome.storage.onChanged.removeListener(onStorage);
        chrome.runtime.onMessage.removeListener(onMessage);
      } catch {
        // Extension context is gone; nothing left to detach from.
      }
    };
  }

  ZU.boot();
})();
