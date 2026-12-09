# Chrome Web Store listing

Everything to paste into the [developer dashboard](https://chrome.google.com/webstore/devconsole).
Upload `dist/zulip-utils-<version>.zip` (from `npm run package`).

## Store listing tab

**Name** (comes from the manifest): Utils for Zulip

**Summary** (comes from the manifest): Small, toggleable utilities for Zulip: preview pasted images in the compose box, and pin messages to a topic.

**Category:** Communication

**Language:** English

**Description:**

```
Small quality-of-life utilities for the Zulip web app. Each one has its own on/off switch.

IMAGE PREVIEW IN THE COMPOSE BOX
When you paste a screenshot into Zulip, all you see is a link like ![image.png](/user_uploads/…). To check you pasted the right one you have to open the preview. With Utils for Zulip:

• A small thumbnail appears right in front of each image link, in new messages and when editing.
• It shows up the moment you paste, while the upload is still running.
• Hover the thumbnail to see the full image and its size. Click to keep it open.
• Delete the link and the thumbnail goes away.

PIN MESSAGES TO A TOPIC
Zulip has no pinned messages. With Utils for Zulip:

• Hover a message and click the pin icon to pin it to its topic.
• The topic header shows a pin icon with a count. Click it for the list of pinned messages, each with sender, time and a short preview.
• Click a pinned message to jump straight to it.
• Pins are personal: they are saved in your browser, and nobody else sees them.

WHERE IT WORKS
• Zulip Cloud (*.zulipchat.com): works right after install.
• Self-hosted Zulip: open your Zulip, click the extension icon and choose "Turn on for this site". Chrome asks once per site.

PRIVACY
No account, no server, no analytics, and nothing is sent anywhere. The extension reads the box you are typing in to find image links, and saves the messages you choose to pin in your browser. Only images from your own Zulip server are loaded.

Works in the browser, not in the Zulip desktop app.

Source code: https://github.com/GreyhavenHQ/zulip-utils-ext

Utils for Zulip is an independent project and is not affiliated with or endorsed by Zulip or Kandra Labs, Inc.
```

**Images** (in `store/`):

- Store icon: `icons/icon-128.png`
- Screenshots (1280×800): `screenshot-1-preview.jpg`, `screenshot-3-pins.jpg`, `screenshot-2-toggles.jpg`
- Small promo tile (440×280): `promo-small-440x280.jpg`

The screenshots show the real extension running on a demo chat page
(`store/demo.html`), not on Zulip. Regenerate them with `node scripts/store-assets.mjs`.

**Homepage URL:** https://github.com/GreyhavenHQ/zulip-utils-ext

**Support URL:** https://github.com/GreyhavenHQ/zulip-utils-ext/issues

## Privacy practices tab

**Single purpose:**

```
Adds small usability utilities to the Zulip web app. Currently: a thumbnail preview of uploaded images inside Zulip's message compose and edit boxes, and personal pinned messages per topic.
```

**Permission justifications:**

`storage`
```
Saves which utilities the user has switched on or off in the popup, and the messages the user chose to pin (link, sender name, time and a short excerpt), so the pin menu can list them. Pins are kept in local storage on the device and are never transmitted.
```

`activeTab`
```
When the user clicks the extension icon, the popup reads the address of the current tab so it can show whether the extension is active there and offer a "Turn on for this site" button.
```

`scripting`
```
Self-hosted Zulip servers live on arbitrary domains that cannot be listed in the manifest. After the user grants access to their Zulip site, the extension registers its content script for that site and starts it in the already open tab. It is also used once in the popup to check whether the current page is a Zulip page.
```

Host permissions (`https://*.zulipchat.com/*`, and optional `https://*/*`, `http://*/*`)
```
The content script must run on Zulip pages to read the compose box and draw image thumbnails, and to add the pin buttons to messages and topic headers. zulipchat.com is Zulip Cloud. Zulip is also widely self-hosted on custom domains, so the broader patterns are optional only: nothing is granted at install, and access is requested for one site at a time, only when the user clicks "Turn on for this site" on their own Zulip server. http is included for Zulip development servers on localhost.
```

**Remote code:** No, I am not using remote code. (All code is in the package.)

**Data usage:** tick none of the data categories. Nothing is transmitted off the device: pinned messages and settings are stored only in the browser. Tick all three certifications.

**Privacy policy URL:** https://github.com/GreyhavenHQ/zulip-utils-ext/blob/main/PRIVACY.md

## Distribution tab

- **Visibility:** Public or Unlisted (your choice).
- **Regions:** all.

## Notes for the reviewer (Test instructions tab)

```
No login is provided because the extension works on any Zulip organization.
1. Open any Zulip Cloud organization (a free one can be created at https://zulip.com/new/).
2. Click into the message compose box and paste an image from the clipboard.
3. A small thumbnail appears in front of the inserted image link. Hover it to see the full image.
4. Hover any message in a channel and click the pin icon that appears to the left of the message's buttons.
5. Hover the topic header above that message and click its pin icon to see the list of pinned messages. Click one to jump to it.
For a self-hosted Zulip server, click the extension icon and choose "Turn on for this site" first.
```
