# Privacy policy for Utils for Zulip

Last updated: 9 December 2026

Utils for Zulip is a browser extension that adds small utilities to the Zulip web app.

## What the extension does with your data

**It does not collect, transmit or sell any data.** The extension has no server, no analytics and no tracking, and it makes no network requests of its own. Everything it keeps stays in your browser.

- **Message text.** On Zulip sites where the extension is active, it reads the text in the box you are typing in, only to find links to images you uploaded. This happens inside your browser. The text is never saved and never leaves the page.
- **Images.** Thumbnails and previews are shown by loading the image from your own Zulip server, the same way Zulip itself does, using the session you are already signed in with. Images linked from other sites are never loaded.
- **Pinned messages.** When you pin a message, the extension saves what it needs to list it later: the message's id and link, the channel and topic it is in, the sender's name, the time shown, and a short excerpt of its text. This is saved in the extension's storage on your device only. It is not synced and not sent anywhere. Unpinning a message deletes its entry, and removing the extension deletes all of them. Messages you do not pin are not saved.
- **Settings.** Which utilities are switched on is saved with Chrome's sync storage, so it follows your Chrome profile.

## Where the extension runs

It runs on Zulip Cloud (`*.zulipchat.com`) and on any other site where you chose "Turn on for this site" in the extension's popup. You can turn a site off again from the same popup, or remove the extension at any time.

## Changes

If this policy changes, the new version will be published at this address with a new date.

## Contact

Questions or concerns: open an issue at https://github.com/GreyhavenHQ/zulip-utils-ext/issues

Utils for Zulip is an independent project and is not affiliated with or endorsed by Zulip or Kandra Labs, Inc.
