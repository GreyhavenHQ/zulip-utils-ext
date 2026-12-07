// Image preview in the compose box.
//
// Zulip's compose and edit boxes are plain <textarea>s, so an uploaded image
// only ever shows up as `![image.png](/user_uploads/...)` text. This utility
// reads that text and floats a small thumbnail at the start of each image
// link; hovering a thumbnail shows the full image.
//
// A textarea can't contain elements or tell us where a character is drawn, so
// the text is laid out a second time in a hidden "mirror" with the same font
// and width, and the thumbnails are positioned from that. Everything lives in
// our own layer on top of the page; nothing in Zulip's DOM is modified.
(() => {
  const ZU = globalThis.ZulipUtils;
  if (!ZU || ZU.features.imagePreview) return;

  const TEXTAREAS =
    "textarea#compose-textarea, textarea.message_edit_content, textarea.message-textarea";
  // `[name](url)`, optionally with the `!` of the newer image syntax.
  const LINK_RE = /!?\[([^\]\n]*)\]\(([^)\s]+)\)/g;
  // While a file uploads Zulip inserts `[Uploading name…]()`. The wording is
  // translated, the empty `()` is not.
  const UPLOADING_RE = /\[[^\]\n]*\]\(\)/g;
  const IMAGE_PATH_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|apng)$/i;
  const PASTED_TYPE_RE = /^image\/(?:png|jpeg|gif|webp|avif|bmp|apng)$/;

  const MAX_CHIPS = 40;
  const SCAN_INTERVAL_MS = 400;
  // A pasted image that never turns into an upload placeholder is dropped
  // after this long; one that is uploading is kept until it finishes.
  const PENDING_GRACE_MS = 3000;
  const PENDING_MAX_MS = 3 * 60 * 1000;

  // Everything that decides where a character lands in the textarea.
  const MIRROR_PROPS = [
    "direction", "fontFamily", "fontFeatureSettings", "fontKerning", "fontSize", "fontStretch",
    "fontStyle", "fontVariant", "fontVariationSettings", "fontWeight", "letterSpacing",
    "lineHeight", "paddingBottom", "paddingLeft", "paddingRight", "paddingTop", "tabSize",
    "textAlign", "textIndent", "textRendering", "textTransform", "wordBreak", "wordSpacing",
  ];

  const STYLES = `
    .chips { position: fixed; top: 0; left: 0; }
    .chips[hidden], .chip[hidden] { display: none; }
    .chip {
      all: unset;
      position: absolute; top: 0; left: 0; display: block; box-sizing: border-box;
      width: var(--size, 20px); height: var(--size, 20px);
      border-radius: 4px; overflow: hidden;
      background: #2b2f36; cursor: zoom-in; pointer-events: auto;
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.95), 0 0 0 2px rgba(0, 0, 0, 0.28);
      transition: transform 0.12s ease, box-shadow 0.12s ease;
    }
    .chip:hover, .chip.pinned {
      transform: scale(1.2);
      box-shadow: 0 0 0 2px #4c8dff, 0 2px 8px rgba(0, 0, 0, 0.4);
    }
    .chip img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .chip.pending img { opacity: 0.5; }
    .chip.pending::after {
      content: ""; position: absolute; inset: 22%; border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.35); border-top-color: #fff;
      animation: spin 0.8s linear infinite;
    }
    .chip.broken img { display: none; }
    .chip.broken::before {
      content: "!"; position: absolute; inset: 0;
      display: grid; place-items: center; color: #ffb4a8;
      font: 600 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .mirror {
      position: fixed; top: 0; left: -100000px;
      box-sizing: content-box; border: 0; margin: 0;
      white-space: pre-wrap; overflow-wrap: break-word;
      visibility: hidden; pointer-events: none;
    }
    .popover {
      position: fixed; top: 0; left: 0;
      display: inline-flex; flex-direction: column;
      padding: 6px; border-radius: 10px;
      background: #15171c; color: #d5d9e0;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.1);
      pointer-events: none; visibility: hidden; opacity: 0;
      transition: opacity 0.1s ease;
    }
    .popover.open { visibility: visible; opacity: 1; }
    .popover.pinned { pointer-events: auto; }
    .popover img {
      display: block; border-radius: 6px;
      max-width: min(520px, 70vw); max-height: min(420px, 60vh);
      min-width: 48px; min-height: 32px; object-fit: contain;
      background: repeating-conic-gradient(#3a3f47 0% 25%, #2b2f36 0% 50%) 0 0 / 16px 16px;
    }
    .popover.failed img { display: none; }
    .caption {
      width: 0; min-width: 100%; box-sizing: border-box;
      margin-top: 6px; padding: 0 2px 1px;
      font: 11px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .popover.failed .caption { width: auto; margin-top: 0; padding: 4px 6px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) {
      .chip, .popover { transition: none; }
      .chip.pending::after { animation-duration: 2.4s; }
    }
  `;

  /** @type {Map<HTMLTextAreaElement, object>} */
  const states = new Map();
  let controller = null;
  let scanTimer = 0;
  let layoutFrame = 0;
  let host = null;
  let shadow = null;
  let mirror = null;
  let popover = null;
  let popoverImage = null;
  let popoverCaption = null;
  let activeChip = null;
  let pinned = false;

  // Image links in the text, in order, each with the offset where it starts.
  function findImages(text) {
    const images = [];
    const counts = new Map();
    for (const match of text.matchAll(LINK_RE)) {
      let url;
      try {
        url = new URL(match[2], location.origin);
      } catch {
        continue;
      }
      // Only this server's own uploads: they load with the session the user
      // already has, and we never fetch anything from a third party.
      if (url.origin !== location.origin) continue;
      if (!url.pathname.startsWith("/user_uploads/")) continue;
      if (!IMAGE_PATH_RE.test(url.pathname)) continue;
      // The same image can be linked more than once; each link gets a chip.
      const nth = counts.get(url.href) ?? 0;
      counts.set(url.href, nth + 1);
      images.push({
        key: `${url.href}#${nth}`,
        src: url.href,
        name: match[1] || fileName(url),
        index: match.index,
        pending: false,
      });
    }
    return images;
  }

  function fileName(url) {
    const last = url.pathname.split("/").pop() ?? "";
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  }

  // --- layer -------------------------------------------------------------

  function ensureLayer() {
    if (host) {
      if (!host.isConnected) document.documentElement.append(host);
      return;
    }
    host = document.createElement("div");
    host.id = "zulip-utils-layer";
    host.style.cssText =
      "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000;";
    shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = STYLES;

    mirror = document.createElement("div");
    mirror.className = "mirror";
    mirror.setAttribute("aria-hidden", "true");

    popover = document.createElement("div");
    popover.className = "popover";
    popover.setAttribute("role", "tooltip");
    popoverCaption = document.createElement("div");
    popoverCaption.className = "caption";
    popover.append(popoverCaption);

    shadow.append(style, mirror, popover);

    // Zulip listens for clicks on the document (for example to close the
    // compose box when you click outside it). Our layer sits outside the
    // compose box, so keep its pointer events to ourselves.
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "contextmenu"]) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }
    document.documentElement.append(host);
  }

  function stateFor(textarea) {
    let state = states.get(textarea);
    if (state) return state;
    ensureLayer();
    const row = document.createElement("div");
    row.className = "chips";
    row.hidden = true;
    shadow.insertBefore(row, popover);

    const text = textarea.value;
    const images = findImages(text);
    state = {
      textarea,
      row,
      text,
      images,
      placeholders: [...text.matchAll(UPLOADING_RE)].map((match) => match.index),
      // Uploads already in the text when we first see it are not "new", so
      // they must not be mistaken for the result of a later paste.
      seen: new Set(images.map((image) => image.src)),
      pending: [],
      items: [],
      chips: new Map(),
      signature: null,
      // Where each item's link starts, relative to the textarea's content.
      anchors: [],
      chipSize: 20,
      needsMeasure: true,
      measuredWidth: -1,
      styleKey: "",
    };
    states.set(textarea, state);
    return state;
  }

  function disposeState(state) {
    for (const item of state.pending) URL.revokeObjectURL(item.src);
    if (activeChip && state.row.contains(activeChip)) hidePopover();
    state.row.remove();
    states.delete(state.textarea);
  }

  // --- syncing text -> chips ---------------------------------------------

  function sync(textarea) {
    const state = stateFor(textarea);
    const text = textarea.value;
    const now = performance.now();

    if (text !== state.text) {
      state.text = text;
      state.needsMeasure = true;
      state.images = findImages(text);
      state.placeholders = [...text.matchAll(UPLOADING_RE)].map((match) => match.index);
      for (const image of state.images) {
        if (state.seen.has(image.src)) continue;
        state.seen.add(image.src);
        // A new upload link replaces the oldest local preview.
        const finished = state.pending.shift();
        if (finished) URL.revokeObjectURL(finished.src);
      }
    }

    if (state.pending.length > 0) {
      const uploading = state.placeholders.length > 0;
      state.pending = state.pending.filter((item) => {
        const age = now - item.addedAt;
        const keep = age < PENDING_MAX_MS && (uploading || age < PENDING_GRACE_MS);
        if (!keep) URL.revokeObjectURL(item.src);
        return keep;
      });
    }

    render(state);
  }

  function render(state) {
    // A local preview is shown in front of the "Uploading…" placeholder that
    // Zulip inserted for it, in order.
    const uploading = state.pending
      .slice(0, state.placeholders.length)
      .map((item, i) => ({ ...item, index: state.placeholders[i] }));
    const items = [...state.images, ...uploading].sort((a, b) => a.index - b.index).slice(0, MAX_CHIPS);
    state.items = items;

    const signature = items.map((item) => item.key).join("\n");
    if (signature === state.signature) return;
    state.signature = signature;
    state.needsMeasure = true;

    const chips = new Map();
    for (const item of items) chips.set(item.key, state.chips.get(item.key) ?? buildChip(item));
    state.chips = chips;
    state.row.replaceChildren(...chips.values());
    if (activeChip && !activeChip.isConnected) hidePopover();
  }

  function buildChip(item) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.tabIndex = -1; // stay out of Zulip's tab order
    chip.hidden = true; // until it has been positioned
    chip.className = item.pending ? "chip pending" : "chip";
    chip.setAttribute("aria-label", `Preview ${item.name}`);

    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "async";
    image.draggable = false;
    image.addEventListener("error", () => chip.classList.add("broken"));
    image.src = item.src;
    chip.append(image);

    chip.addEventListener("mouseenter", () => {
      if (!pinned) showPopover(chip, item);
    });
    chip.addEventListener("mouseleave", () => {
      if (!pinned) hidePopover();
    });
    // Don't take focus away from the textarea.
    chip.addEventListener("mousedown", (event) => event.preventDefault());
    chip.addEventListener("click", () => {
      if (pinned && activeChip === chip) {
        hidePopover();
        return;
      }
      showPopover(chip, item);
      pinned = true;
      chip.classList.add("pinned");
      popover.classList.add("pinned");
    });
    return chip;
  }

  // --- popover -----------------------------------------------------------

  function showPopover(chip, item) {
    hidePopover();
    activeChip = chip;
    popover.classList.remove("failed");
    popoverCaption.textContent = item.pending ? `${item.name} · uploading…` : item.name;
    popoverCaption.dataset.label = popoverCaption.textContent;
    setPopoverImage(item.src);
    popover.classList.add("open");
    placePopover();
    if (popoverImage.complete && popoverImage.naturalWidth > 0) onPopoverImageLoad();
  }

  // A fresh element per image: reusing one would keep painting the previous
  // image until the next one loads, which is exactly the wrong thing to show
  // someone checking which image they pasted.
  function setPopoverImage(src) {
    if (popoverImage?.getAttribute("src") === src) return;
    const image = document.createElement("img");
    image.alt = "";
    image.addEventListener("load", () => image === popoverImage && onPopoverImageLoad());
    image.addEventListener("error", () => image === popoverImage && onPopoverImageError());
    image.src = src;
    popoverImage?.remove();
    popoverImage = image;
    popover.prepend(image);
  }

  function hidePopover() {
    activeChip?.classList.remove("pinned");
    activeChip = null;
    pinned = false;
    popover?.classList.remove("open", "pinned");
  }

  function onPopoverImageLoad() {
    if (!activeChip) return;
    const { naturalWidth, naturalHeight } = popoverImage;
    popoverCaption.textContent = `${popoverCaption.dataset.label} · ${naturalWidth}×${naturalHeight}`;
    placePopover();
  }

  function onPopoverImageError() {
    if (!activeChip) return;
    popover.classList.add("failed");
    popoverCaption.textContent = "Couldn't load this image";
    placePopover();
  }

  function placePopover() {
    if (!activeChip) return;
    const margin = 8;
    const anchor = activeChip.getBoundingClientRect();
    const box = popover.getBoundingClientRect();
    let top = anchor.top - margin - box.height;
    if (top < margin) top = anchor.bottom + margin;
    top = Math.max(margin, Math.min(top, innerHeight - box.height - margin));
    const left = Math.max(margin, Math.min(anchor.left, innerWidth - box.width - margin));
    popover.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  // --- positioning -------------------------------------------------------

  // Lay the text out again in the mirror and note where each link starts.
  function measure(state) {
    const { textarea, text, items } = state;
    const computed = getComputedStyle(textarea);
    for (const property of MIRROR_PROPS) mirror.style[property] = computed[property];
    const padding = parseFloat(computed.paddingLeft) + parseFloat(computed.paddingRight);
    mirror.style.width = `${Math.max(0, textarea.clientWidth - padding)}px`;

    const nodes = [];
    const marks = [];
    let cursor = 0;
    for (const item of items) {
      // Mark the link's first character rather than an empty element, so the
      // position is right when the link wraps onto a new line.
      const mark = document.createElement("span");
      mark.textContent = text[item.index];
      marks.push(mark);
      nodes.push(text.slice(cursor, item.index), mark);
      cursor = item.index + 1;
    }
    nodes.push(text.slice(cursor));
    mirror.replaceChildren(...nodes);

    const origin = mirror.getBoundingClientRect();
    state.anchors = marks.map((mark) => {
      const box = mark.getClientRects()[0] ?? mark.getBoundingClientRect();
      return { x: box.left - origin.left, y: box.top - origin.top + box.height / 2 };
    });
    mirror.replaceChildren();

    const lineHeight = parseFloat(computed.lineHeight) || parseFloat(computed.fontSize) * 1.2;
    state.chipSize = Math.max(16, Math.min(24, Math.round(lineHeight) - 2));
    state.row.style.setProperty("--size", `${state.chipSize}px`);
    state.measuredWidth = textarea.clientWidth;
    state.needsMeasure = false;
  }

  function layout() {
    layoutFrame = 0;
    for (const state of states.values()) {
      const { textarea, row, items } = state;
      const rect = textarea.getBoundingClientRect();
      // Zero-sized means hidden, e.g. while Zulip's own preview is showing.
      if (items.length === 0 || rect.width < 40 || rect.height < 16) {
        row.hidden = true;
        continue;
      }
      row.hidden = false;
      if (state.needsMeasure || textarea.clientWidth !== state.measuredWidth) measure(state);

      const size = state.chipSize;
      const contentLeft = rect.left + textarea.clientLeft;
      const contentTop = rect.top + textarea.clientTop;
      const contentBottom = contentTop + textarea.clientHeight;
      items.forEach((item, i) => {
        const chip = state.chips.get(item.key);
        const anchor = state.anchors[i];
        const left = contentLeft + anchor.x - textarea.scrollLeft;
        const top = contentTop + anchor.y - textarea.scrollTop - size / 2;
        // Lines scrolled out of the textarea take their chip with them.
        const visible =
          top >= contentTop - 3 &&
          top + size <= contentBottom + 3 &&
          isUncovered(textarea, left + size / 2, top + size / 2);
        chip.hidden = !visible;
        if (visible) chip.style.translate = `${Math.round(left)}px ${Math.round(top)}px`;
      });
    }
    if (activeChip) {
      if (activeChip.isConnected && !activeChip.hidden && !activeChip.parentElement.hidden) placePopover();
      else hidePopover();
    }
  }

  // Hide a chip when its spot is scrolled away or sitting underneath a modal
  // or the compose box.
  function isUncovered(textarea, x, y) {
    const top = document.elementsFromPoint(x, y).find((element) => element !== host);
    return Boolean(top) && (top === textarea || textarea.parentElement.contains(top));
  }

  function scheduleLayout() {
    if (!layoutFrame) layoutFrame = requestAnimationFrame(layout);
  }

  // --- events ------------------------------------------------------------

  function scan() {
    if (!ZU.isAlive()) {
      ZU.shutdown();
      return;
    }
    if (document.hidden) return;
    for (const textarea of document.querySelectorAll(TEXTAREAS)) sync(textarea);
    for (const state of [...states.values()]) {
      if (!state.textarea.isConnected) {
        disposeState(state);
        continue;
      }
      if (state.items.length === 0) continue;
      // Catch font or spacing changes (e.g. Zulip's font size setting).
      const computed = getComputedStyle(state.textarea);
      const styleKey = [computed.fontFamily, computed.fontSize, computed.fontWeight, computed.lineHeight, computed.letterSpacing, computed.padding].join("|");
      if (styleKey !== state.styleKey) {
        state.styleKey = styleKey;
        state.needsMeasure = true;
      }
    }
    layout();
  }

  function editedTextarea(event) {
    return event.target instanceof Element ? event.target.closest(TEXTAREAS) : null;
  }

  function onTextChanged(event) {
    const textarea = editedTextarea(event);
    if (!textarea) return;
    sync(textarea);
    scheduleLayout();
  }

  // Show the pasted image straight away, before the upload has finished.
  function onPaste(event) {
    const textarea = editedTextarea(event);
    if (!textarea) return;
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => PASTED_TYPE_RE.test(file.type));
    if (files.length === 0) return;
    const state = stateFor(textarea);
    for (const file of files) {
      const src = URL.createObjectURL(file);
      state.pending.push({ key: src, src, name: file.name || "image", pending: true, addedAt: performance.now() });
    }
    // Let Zulip's own paste handler insert its placeholder first.
    setTimeout(() => {
      if (!controller || !states.has(textarea)) return;
      sync(textarea);
      scheduleLayout();
    }, 0);
  }

  function onKeyDown(event) {
    if (event.key !== "Escape" || !pinned) return;
    // Close only our popover; without this Zulip would also close the
    // compose box.
    event.preventDefault();
    event.stopImmediatePropagation();
    hidePopover();
  }

  function onOutsidePointerDown(event) {
    if (pinned && event.target !== host) hidePopover();
  }

  function start() {
    if (controller) return;
    controller = new AbortController();
    const { signal } = controller;
    document.addEventListener("input", onTextChanged, { capture: true, signal });
    document.addEventListener("focusin", onTextChanged, { capture: true, signal });
    document.addEventListener("paste", onPaste, { capture: true, signal });
    document.addEventListener("mousedown", onOutsidePointerDown, { capture: true, signal });
    window.addEventListener("keydown", onKeyDown, { capture: true, signal });
    // Capturing, so this also fires when the textarea itself is scrolled.
    window.addEventListener("scroll", scheduleLayout, { capture: true, passive: true, signal });
    window.addEventListener("resize", scheduleLayout, { signal });
    // Zulip swaps the upload placeholder for the final link without always
    // firing an input event, and edit boxes come and go, so also poll.
    scanTimer = setInterval(scan, SCAN_INTERVAL_MS);
    scan();
  }

  function stop() {
    if (!controller) return;
    controller.abort();
    controller = null;
    clearInterval(scanTimer);
    cancelAnimationFrame(layoutFrame);
    layoutFrame = 0;
    for (const state of [...states.values()]) disposeState(state);
    hidePopover();
    host?.remove();
    host = shadow = mirror = popover = popoverImage = popoverCaption = null;
  }

  ZU.features.imagePreview = { start, stop };
})();
