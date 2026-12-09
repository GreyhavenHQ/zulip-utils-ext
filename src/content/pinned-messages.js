// Pinned messages per topic.
//
// Adds a pin button next to a message's hover controls, and a pin menu to
// each topic header that lists the messages pinned in that topic and jumps
// to the one you click.
//
// Zulip has no pinning of its own, so pins are personal: they are kept in
// this browser's extension storage and are not shared with other people.
//
// Unlike the image preview, the two buttons have to live inside Zulip's own
// markup. Zulip re-renders that markup freely, so the buttons are simply put
// back whenever they are missing. The menu itself is drawn in our own layer.
(() => {
  const ZU = globalThis.ZulipUtils;
  if (!ZU || ZU.features.pinnedMessages) return;

  const STORAGE_KEY = `pins:${location.origin}`;
  const STREAM_HEADER = ".message_header.message_header_stream";
  const SNIPPET_LENGTH = 220;
  const REFRESH_DELAY_MS = 80;
  // Zulip marks a resolved topic by renaming it with this prefix; its pins
  // should stay with it.
  const RESOLVED_PREFIX = /^✔ /;
  const PIN_PATH =
    "M9.8 1.2 14.8 6.2 13.7 7.3 12.8 7.1 10.4 9.5 10.7 12.1 9.5 13.3 6.6 10.4 2.7 14.3 1.8 14.5 2 13.6 5.9 9.7 3 6.8 4.2 5.6 6.8 5.9 9.2 3.5 9 2.6Z";

  // Styles for the buttons that sit inside Zulip's page. The message button
  // is positioned in padding reserved for it, so that showing it on hover
  // never changes how the message text wraps.
  const PAGE_STYLES = `
    .message_row:not(.private-message) .message_controls {
      position: relative;
      padding-left: var(--message-box-icon-width, 1.375em);
    }
    .content_edit_mode .message_controls { padding-left: 0; }
    .zu-pin-button {
      position: absolute; left: 0; top: 0; bottom: 0;
      width: var(--message-box-icon-width, 1.375em);
      display: flex; align-items: center; justify-content: center;
      cursor: pointer; opacity: 0; transition: opacity 0.2s ease;
      color: var(--color-message-action-visible, inherit);
    }
    .message_row:hover .zu-pin-button,
    .zu-pin-button:focus-visible,
    .zu-pin-button.zu-pinned { opacity: 1; }
    .zu-pin-button:hover { color: var(--color-message-action-interactive, inherit); }
    .content_edit_mode .zu-pin-button { display: none; }
    .zu-pin-toggle {
      display: inline-flex; align-items: center; gap: 0.15em;
      margin: 0; padding: 0 0.3em; border: 0; background: none;
      color: inherit; font: inherit; line-height: 1; cursor: pointer; opacity: 0.7;
    }
    .zu-pin-toggle:hover, .zu-pin-toggle:focus-visible, .zu-pin-toggle.zu-open { opacity: 1; }
    .recipient_bar_controls.topic-edit-mode .zu-pin-toggle { display: none; }
    .zu-pin-button svg, .zu-pin-toggle svg {
      display: block; width: 1em; height: 1em;
      fill: none; stroke: currentColor; stroke-width: 1.2; stroke-linejoin: round;
    }
    .zu-pin-button.zu-pinned, .zu-pin-toggle.zu-has-pins { color: hsl(14deg 85% 55%); opacity: 1; }
    .zu-pinned svg, .zu-has-pins svg { fill: currentColor; }
    .zu-pin-count { font-size: 0.8em; font-weight: 600; }
    .zu-pin-count:empty { display: none; }
  `;

  const PANEL_STYLES = `
    .panel {
      --bg: #ffffff; --text: #1f2430; --muted: #687083; --line: #e3e6ec; --hover: #f1f3f8;
      position: fixed; top: 0; left: 0; box-sizing: border-box;
      width: 380px; max-width: calc(100vw - 16px); max-height: min(440px, 70vh);
      display: flex; flex-direction: column;
      border-radius: 10px; background: var(--bg); color: var(--text);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(0, 0, 0, 0.12);
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
      pointer-events: auto;
    }
    .panel.dark {
      --bg: #1c1f26; --text: #e6e9ee; --muted: #9aa2b1; --line: #30343d; --hover: #282c35;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.1);
    }
    .title {
      padding: 10px 14px; border-bottom: 1px solid var(--line);
      font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .title span { color: var(--muted); font-weight: 400; }
    ul { margin: 0; padding: 4px; list-style: none; overflow-y: auto; }
    li { position: relative; }
    button { all: unset; box-sizing: border-box; cursor: pointer; }
    .item { display: block; width: 100%; padding: 8px 34px 8px 10px; border-radius: 7px; }
    .item:hover, .item:focus-visible { background: var(--hover); }
    .meta { display: flex; gap: 8px; align-items: baseline; }
    .sender { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .when { flex: none; color: var(--muted); font-size: 12px; }
    .text {
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      overflow: hidden; margin-top: 1px; color: var(--muted); overflow-wrap: anywhere;
    }
    .unpin {
      position: absolute; top: 6px; right: 6px; width: 24px; height: 24px;
      display: grid; place-items: center; border-radius: 6px;
      color: var(--muted); font-size: 16px; line-height: 1; opacity: 0;
    }
    li:hover .unpin, .unpin:focus-visible { opacity: 1; }
    .unpin:hover { background: var(--line); color: var(--text); }
    .empty { margin: 0; padding: 16px 14px; color: var(--muted); }
  `;

  /** @type {Record<string, object>} message id -> pin */
  let pins = {};
  let controller = null;
  let observer = null;
  let refreshTimer = 0;
  let pageStyle = null;
  let host = null;
  let shadow = null;
  let panel = null;
  // The topic whose menu is open, and the header button it hangs from.
  let open = null;

  const topicKey = (streamId, topic) => `${streamId}\n${String(topic).replace(RESOLVED_PREFIX, "")}`;
  const pinsFor = (key) =>
    Object.values(pins)
      .filter((pin) => topicKey(pin.streamId, pin.topic) === key)
      .sort((a, b) => Number(a.id) - Number(b.id));

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function pinIcon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", PIN_PATH);
    svg.append(path);
    return svg;
  }

  // --- reading Zulip's page ----------------------------------------------

  function headerOf(row) {
    return row.closest(".recipient_row")?.querySelector(STREAM_HEADER) ?? null;
  }

  function headerInfo(header) {
    const { streamId, topicName } = header.dataset;
    if (!streamId || topicName === undefined) return null;
    return {
      streamId,
      topic: topicName,
      key: topicKey(streamId, topicName),
      channel: header.querySelector(".message-header-stream-name")?.textContent.trim() ?? "",
      href: header.querySelector("a.narrows_by_topic")?.getAttribute("href") ?? "",
    };
  }

  function messageId(row) {
    // Messages still being sent have a temporary, fractional id.
    if (row.classList.contains("locally-echoed")) return null;
    const id = row.dataset.messageId ?? row.getAttribute("zid") ?? "";
    return /^\d+$/.test(id) ? id : null;
  }

  const squash = (text) => (text ?? "").replace(/\s+/g, " ").trim();

  function snippetOf(row) {
    const content = row.querySelector(".message_content");
    const text = squash(content?.textContent);
    if (text) return text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH - 1)}…` : text;
    return content?.querySelector("img") ? "(image)" : "";
  }

  // Only the first message of a run shows who sent it.
  function senderOf(row) {
    for (let current = row; current; current = current.previousElementSibling) {
      const name = current.querySelector?.(".sender_name_text");
      if (name) return squash(name.textContent);
    }
    return "";
  }

  // A message row shows only the time of day. The day comes from the nearest
  // date divider above it, or failing that from the topic header.
  function dayOf(row, header) {
    for (let current = row; current; current = current.previousElementSibling) {
      const time = current.querySelector?.(".message_feed_divider time[datetime], .date-divider-content time[datetime]");
      if (time) return time.getAttribute("datetime");
    }
    return header.querySelector("time[datetime]")?.getAttribute("datetime") ?? "";
  }

  function describe(row) {
    const header = headerOf(row);
    const info = header && headerInfo(header);
    const id = messageId(row);
    if (!info || !id) return null;
    const time = row.querySelector(".message-time");
    return {
      id,
      streamId: info.streamId,
      topic: info.topic,
      sender: senderOf(row),
      text: snippetOf(row),
      time: squash(time?.textContent),
      day: dayOf(row, header),
      href: time?.getAttribute("href") || (info.href ? `${info.href}/near/${id}` : ""),
      pinnedAt: Date.now(),
    };
  }

  // --- storage -----------------------------------------------------------

  async function load() {
    try {
      pins = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] ?? {};
    } catch {
      pins = {};
    }
  }

  function save() {
    chrome.storage.local.set({ [STORAGE_KEY]: pins }).catch(() => {});
  }

  function onStorageChanged(changes, area) {
    if (area !== "local" || !(STORAGE_KEY in changes)) return;
    pins = changes[STORAGE_KEY].newValue ?? {};
    scheduleRefresh();
  }

  function togglePin(row) {
    const id = messageId(row);
    if (!id) return;
    if (pins[id]) {
      delete pins[id];
    } else {
      const pin = describe(row);
      if (!pin) return;
      pins[id] = pin;
    }
    save();
    refresh();
  }

  function unpin(id) {
    delete pins[id];
    save();
    refresh();
  }

  // --- buttons inside Zulip's page ---------------------------------------

  function ensureRowButton(row) {
    if (row.classList.contains("private-message") || !messageId(row)) return null;
    const controls = row.querySelector(".message_controls");
    if (!controls) return null;
    let button = controls.querySelector(":scope > .zu-pin-button");
    if (!button) {
      if (!headerOf(row)) return null;
      button = el("div", "zu-pin-button");
      button.setAttribute("role", "button");
      button.tabIndex = 0;
      button.append(pinIcon());
      const activate = (event) => {
        // Zulip opens a reply when a message is clicked; this click is ours.
        event.preventDefault();
        event.stopPropagation();
        togglePin(button.closest(".message_row"));
      };
      button.addEventListener("click", activate);
      button.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") activate(event);
      });
      // First, so Zulip's nth-last-child rules for its own buttons still hold.
      controls.prepend(button);
    }
    const pinned = Boolean(pins[messageId(row)]);
    if (button.classList.contains("zu-pinned") !== pinned || !button.title) {
      button.classList.toggle("zu-pinned", pinned);
      button.title = pinned ? "Unpin from this topic" : "Pin to this topic";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(pinned));
    }
    return button;
  }

  function ensureHeaderButton(controls, counts) {
    const header = controls.closest(STREAM_HEADER);
    const info = header && headerInfo(header);
    if (!info) return;
    let button = controls.querySelector(":scope > .zu-pin-toggle");
    if (!button) {
      button = el("button", "zu-pin-toggle");
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.append(pinIcon(), el("span", "zu-pin-count"));
      button.addEventListener("click", (event) => {
        // Clicking the topic header would otherwise narrow to the topic.
        event.preventDefault();
        event.stopPropagation();
        const current = headerInfo(button.closest(STREAM_HEADER));
        if (!current) return;
        if (open?.key === current.key && open.anchor === button) closePanel();
        else openPanel(current, button);
      });
      const before = controls.querySelector(":scope > .recipient-bar-copy-link-to-topic");
      controls.insertBefore(button, before);
    }
    const count = counts.get(info.key) ?? 0;
    const label = count === 0 ? "Pinned messages" : `Pinned messages (${count})`;
    if (button.title !== label) {
      button.title = label;
      button.setAttribute("aria-label", label);
      button.classList.toggle("zu-has-pins", count > 0);
      button.lastElementChild.textContent = count > 0 ? String(count) : "";
    }
    button.classList.toggle("zu-open", open?.anchor === button);
  }

  // Put back anything Zulip's re-rendering removed, and bring every button
  // in line with the stored pins.
  function refresh() {
    clearTimeout(refreshTimer);
    refreshTimer = 0;
    if (!controller) return;
    if (!ZU.isAlive()) {
      ZU.shutdown();
      return;
    }

    const counts = new Map();
    for (const pin of Object.values(pins)) {
      const key = topicKey(pin.streamId, pin.topic);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const controls of document.querySelectorAll(`${STREAM_HEADER} .recipient_bar_controls`)) {
      ensureHeaderButton(controls, counts);
    }

    // Pinned messages keep their pin visible without hovering.
    let healed = false;
    if (counts.size > 0) {
      // One pass over the rows, however many pins there are.
      for (const row of document.querySelectorAll(".message_row[data-message-id]")) {
        const pin = pins[row.dataset.messageId];
        if (!pin) continue;
        ensureRowButton(row);
        healed = heal(pin, row) || healed;
      }
    }
    for (const button of document.querySelectorAll(".zu-pin-button.zu-pinned")) {
      const row = button.closest(".message_row");
      if (row && !pins[messageId(row)]) ensureRowButton(row);
    }
    if (healed) save();

    if (open) {
      if (!open.anchor.isConnected) {
        // Zulip re-rendered the header; hang the menu from its new button.
        const anchor = [...document.querySelectorAll(".zu-pin-toggle")].find(
          (button) => headerInfo(button.closest(STREAM_HEADER))?.key === open.key,
        );
        if (anchor) open.anchor = anchor;
        else closePanel();
      }
      if (open) renderPanel();
    }
  }

  // A pinned message we can see is the truth: follow it if it was moved to
  // another topic or edited since it was pinned.
  function heal(pin, row) {
    const header = headerOf(row);
    const info = header && headerInfo(header);
    if (!info) return false;
    const fresh = {
      streamId: info.streamId,
      topic: info.topic,
      text: snippetOf(row),
      href: row.querySelector(".message-time")?.getAttribute("href") || pin.href,
    };
    let changed = false;
    for (const [field, value] of Object.entries(fresh)) {
      if (value && pin[field] !== value) {
        pin[field] = value;
        changed = true;
      }
    }
    return changed;
  }

  function scheduleRefresh() {
    if (!refreshTimer) refreshTimer = setTimeout(refresh, REFRESH_DELAY_MS);
  }

  // The message button is only needed once the mouse is over the message.
  function onMouseOver(event) {
    const row = event.target instanceof Element ? event.target.closest(".message_row") : null;
    if (row) ensureRowButton(row);
  }

  // --- the menu ----------------------------------------------------------

  function ensureLayer() {
    if (host) {
      if (!host.isConnected) document.documentElement.append(host);
      return;
    }
    host = el("div");
    host.id = "zulip-utils-pins-layer";
    host.style.cssText =
      "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000;";
    shadow = host.attachShadow({ mode: "open" });
    const style = el("style");
    style.textContent = PANEL_STYLES;
    shadow.append(style);
    // Keep our clicks away from Zulip's document-level handlers.
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "contextmenu"]) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    document.documentElement.append(host);
  }

  function openPanel(info, anchor) {
    closePanel();
    ensureLayer();
    open = { key: info.key, topic: info.topic, channel: info.channel, anchor };
    panel = el("div", "panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Pinned messages");
    panel.classList.toggle("dark", pageIsDark());
    shadow.append(panel);
    anchor.classList.add("zu-open");
    renderPanel();
  }

  function closePanel() {
    open?.anchor.classList.remove("zu-open");
    open = null;
    panel?.remove();
    panel = null;
  }

  function renderPanel() {
    const list = pinsFor(open.key);
    const signature = JSON.stringify(list.map((pin) => [pin.id, pin.sender, pin.text, pin.time, pin.day]));
    if (panel.dataset.signature !== signature) {
      panel.dataset.signature = signature;
      const title = el("div", "title", "Pinned ");
      title.append(el("span", "", `in ${open.topic.replace(RESOLVED_PREFIX, "") || open.channel}`));
      if (list.length === 0) {
        panel.replaceChildren(
          title,
          el("p", "empty", "Nothing pinned in this topic yet. Hover a message and click its pin icon."),
        );
      } else {
        const items = el("ul");
        items.append(...list.map(panelItem));
        panel.replaceChildren(title, items);
      }
    }
    placePanel();
  }

  function panelItem(pin) {
    const item = el("button", "item");
    item.type = "button";
    const meta = el("span", "meta");
    meta.append(el("span", "sender", pin.sender || "Message"), el("span", "when", whenText(pin)));
    item.append(meta, el("span", "text", pin.text || "(no text)"));
    item.addEventListener("click", () => {
      closePanel();
      goTo(pin);
    });

    const remove = el("button", "unpin", "×");
    remove.type = "button";
    remove.title = "Unpin";
    remove.setAttribute("aria-label", `Unpin message from ${pin.sender || "this topic"}`);
    remove.addEventListener("click", () => unpin(pin.id));

    const row = el("li");
    row.append(item, remove);
    return row;
  }

  function whenText(pin) {
    const day = pin.day ? new Date(pin.day) : null;
    if (!day || Number.isNaN(day.getTime())) return pin.time;
    const options = { month: "short", day: "numeric" };
    if (day.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
    return [day.toLocaleDateString(undefined, options), pin.time].filter(Boolean).join(", ");
  }

  function goTo(pin) {
    let target;
    try {
      target = new URL(pin.href, location.href);
    } catch {
      return;
    }
    // Stored links only ever point back into this Zulip.
    if (target.origin !== location.origin) return;
    if (target.pathname === location.pathname && target.search === location.search) location.hash = target.hash;
    else location.assign(target.href);
  }

  function placePanel() {
    const margin = 8;
    const anchor = open.anchor.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    let top = anchor.bottom + 6;
    if (top + box.height > innerHeight - margin) top = Math.max(margin, innerHeight - box.height - margin);
    const left = Math.max(margin, Math.min(anchor.left, innerWidth - box.width - margin));
    panel.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  // Match the menu to Zulip's light or dark theme, whichever is showing.
  function pageIsDark() {
    const channels = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    if (channels.length < 3 || channels[3] === 0) return matchMedia("(prefers-color-scheme: dark)").matches;
    const [red, green, blue] = channels;
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
  }

  function onKeyDown(event) {
    if (event.key !== "Escape" || !open) return;
    // Close only the menu; otherwise Zulip would act on Escape as well.
    event.preventDefault();
    event.stopImmediatePropagation();
    const { anchor } = open;
    closePanel();
    anchor.focus?.();
  }

  function onOutsidePointerDown(event) {
    if (!open || event.target === host) return;
    if (event.target instanceof Element && event.target.closest(".zu-pin-toggle") === open.anchor) return;
    closePanel();
  }

  function onViewportChange() {
    if (open) placePanel();
  }

  // --- lifecycle ---------------------------------------------------------

  function start() {
    if (controller) return;
    controller = new AbortController();
    const { signal } = controller;

    pageStyle = el("style");
    pageStyle.id = "zulip-utils-pins-style";
    pageStyle.textContent = PAGE_STYLES;
    document.head.append(pageStyle);

    document.addEventListener("mouseover", onMouseOver, { capture: true, passive: true, signal });
    document.addEventListener("mousedown", onOutsidePointerDown, { capture: true, signal });
    window.addEventListener("keydown", onKeyDown, { capture: true, signal });
    window.addEventListener("scroll", onViewportChange, { capture: true, passive: true, signal });
    window.addEventListener("resize", onViewportChange, { signal });
    window.addEventListener("hashchange", closePanel, { signal });
    chrome.storage.onChanged.addListener(onStorageChanged);

    observer = new MutationObserver(scheduleRefresh);
    observer.observe(document.body, { childList: true, subtree: true });

    load().then(() => {
      if (controller?.signal === signal) refresh();
    });
  }

  function stop() {
    if (!controller) return;
    controller.abort();
    controller = null;
    observer.disconnect();
    observer = null;
    clearTimeout(refreshTimer);
    refreshTimer = 0;
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch {
      // Extension context is gone; nothing to detach from.
    }
    closePanel();
    for (const node of document.querySelectorAll(".zu-pin-button, .zu-pin-toggle")) node.remove();
    pageStyle.remove();
    pageStyle = null;
    host?.remove();
    host = shadow = null;
    pins = {};
  }

  ZU.features.pinnedMessages = { start, stop };
})();
