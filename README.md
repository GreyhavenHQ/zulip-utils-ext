# Utils for Zulip

A Chrome extension with small, toggleable utilities for the Zulip web app.

It is an independent project, not affiliated with or endorsed by Zulip or Kandra Labs, Inc.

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

### Pin messages to a topic

Zulip has no way to pin a message. This adds one, per topic:

- Hover a message and click the pin icon, to the left of Zulip's own message buttons. Click it again to unpin.
- The topic header gets a pin icon with a count. Click it for the list of that topic's pinned messages, each with sender, time and a short preview.
- Click a message in the list to jump to it. Use the × to unpin it from there.
- Pins stay with the topic when it is marked resolved, and follow a message that is moved to another topic once you see it there.

Pins are personal. They are saved in this browser only: other people do not
see them, and they are not synced to your other devices.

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

The extension has no server and sends nothing anywhere. On sites you turned it
on for, it reads the compose and edit boxes to find image links, and the
messages you choose to pin. It stores your on/off switches in Chrome sync
storage and your pins (message link, sender, time and a short excerpt) in this
browser. See [PRIVACY.md](PRIVACY.md).

## Development

There is no build step; the folder is the extension.

```
manifest.json
src/shared/registry.js       list of utilities and their settings
src/content/main.js          starts/stops utilities from the toggles
src/content/image-preview.js the image preview utility
src/content/pinned-messages.js  the pinned messages utility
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

`store/listing.md` has the text for every field in the dashboard, including the
permission justifications, and `store/` holds the screenshots and promo tile
(`node scripts/store-assets.mjs` regenerates them). The privacy policy is `PRIVACY.md`.
