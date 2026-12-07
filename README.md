# Zulip Utils

A Chrome extension with small, toggleable utilities for the Zulip web app.

## Utilities

### Image preview in compose box

When you paste or upload an image, Zulip only shows you a link like
`![image.png](/user_uploads/…)`. This puts a small thumbnail right at the start
of each image link in the box you are typing in, for both new messages and
edits.

- The thumbnail appears as soon as you paste, with a spinner until the upload finishes.
- It is the height of one line of text and sits over the link's leading `![`,
  because a text box cannot make room for it. It moves with the link as you type.
- Hover a thumbnail to see the full image and its dimensions.
- Click a thumbnail to keep the preview open; click it again or press Esc to close it.
- Delete the link from your message and the thumbnail goes away.

Only images uploaded to your own Zulip server are previewed. Links to other
sites are never fetched.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.

## Turning it on for your Zulip

- **Zulip Cloud** (`*.zulipchat.com`): works straight after install.
- **Self-hosted Zulip**: open your Zulip in a tab, click the extension icon and
  choose **Turn on for this site**. Chrome asks once per site. No page reload
  is needed.

Each utility has its own switch in the same popup. Switches sync across your
Chrome profiles and take effect immediately.

The extension works in the browser only, not in the Zulip desktop app.

## Privacy

The extension has no server and collects nothing. It reads the text of the
compose and edit boxes on sites you turned it on for, in order to find image
links, and stores only your on/off switches in Chrome sync storage.

## Development

There is no build step; the folder is the extension.

```
manifest.json
src/shared/registry.js       list of utilities and their settings
src/content/main.js          starts/stops utilities from the toggles
src/content/image-preview.js the image preview utility
src/background.js            registers the scripts on sites you turned on
src/popup/                   the popup
```

To add a utility:

1. Add an entry to `UTILS` in `src/shared/registry.js`. The popup switch is generated from it.
2. Add `src/content/<name>.js` that sets `ZulipUtils.features.<id> = { start, stop }`.
   `stop` must undo everything `start` did.
3. List the file in `content_scripts[0].js` in `manifest.json`, before `main.js`.

### Tests

`npm test` loads the extension into Chromium and drives it against
`test/fake-zulip.html`, a stand-in for Zulip's compose and edit boxes.

```sh
npm install
npx playwright-core install chromium   # once
npm test
```

### Publishing

1. Bump `version` in `manifest.json`.
2. `npm run package` writes `dist/zulip-utils-<version>.zip`.
3. Upload the zip in the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole).

For the store listing's permission justifications:

- `storage`: remembers which utilities are switched on.
- `activeTab` and `scripting`: let the popup offer to turn the extension on for the Zulip tab you are looking at, and run it there.
- Optional host access: self-hosted Zulip servers live on arbitrary domains, so access is requested per site, only when you ask for it.
