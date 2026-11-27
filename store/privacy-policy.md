# Prism Inbox privacy policy

_Last updated: November 27, 2026_

Source code: <https://github.com/kjohnsonthecoder/prism-inbox>

Prism Inbox is a browser extension that splits your Gmail inbox by the address
each email was sent to. This policy explains what it reads, where that data
goes, and what it keeps.

## The short version

Prism Inbox has no server. It reads message headers from Gmail directly into
your browser, uses them to group your mail, and forgets them when you close
the browser. Nothing is sent to the developer or to anyone else.

## What it reads

When you click scan, Prism signs in to Google with the read-only Gmail scope
(`https://www.googleapis.com/auth/gmail.readonly`) and requests, for your most
recent messages:

- recipient headers: `Delivered-To`, `X-Original-To`, `To`, `Cc`
- your account's primary address and send-as aliases
- for the conversations you open in an alias view: sender, subject, date,
  Gmail's short snippet, and whether the message is unread

It does not read message bodies or attachments, and it never sends, deletes,
labels or changes mail.

## Where it goes

Requests go straight from your browser to Google's Gmail API
(`gmail.googleapis.com`) using an OAuth client that **you** create in your own
Google Cloud project. The developer of Prism Inbox has no copy of your client,
your sign-in token or your mail, and cannot see them.

Prism Inbox does not use analytics, tracking, advertising or any third-party
service.

## What it keeps

- **Your OAuth client ID** is saved in `chrome.storage.local` in your browser,
  so you don't have to paste it again after an update. It is not secret and
  does not grant access to your mail on its own. Remove it by uninstalling the
  extension.
- **Your sign-in token and scan results** (the headers listed above and the
  alias groups built from them) are kept in `chrome.storage.session`, which the
  browser clears when it closes. A short list cache is held in memory only.

## Limited Use

Prism Inbox's use of information received from Google APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. Data is used only to show you your
mail grouped by address. It is not transferred, sold, used for advertising,
used to train models, or read by any person.

## Revoking access

Uninstall the extension to delete everything it stored. To revoke Google
access, visit <https://myaccount.google.com/permissions> and remove your
OAuth client.

## Changes and contact

If this policy changes, the new version will be posted at this address with
a new date. Questions: open an issue at <https://github.com/kjohnsonthecoder/prism-inbox/issues>, or use the developer
contact email on the extension's store page.
