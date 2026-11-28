# Prism Inbox

[![Available in the Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install-4285F4?logo=googlechrome&logoColor=white)](https://chrome.google.com/webstore/detail/ogocdpbcfkegcicnbijbgigldohallen)
![Edge Add-ons: coming soon](https://img.shields.io/badge/Edge_Add--ons-coming_soon-lightgrey?logo=microsoftedge&logoColor=white)

Prism Inbox is a Chrome extension that splits your Gmail inbox by the address each email was
sent to. If mail reaches you through plus-addresses (`you+shop@gmail.com`),
send-as aliases, or Google Workspace secondary domains, you get one entry per
address and per domain, with unread counts. Click one and Gmail shows only that
mail.

![Panel](docs/panel.png)

## Why Prism exists

![One Workspace, several business domains as aliases, one inbox, split back out by Prism](docs/why-prism.svg)

If you run more than one business, a common setup is a single Google Workspace
on one primary domain, with every other business added as a domain alias.
It's cheaper than a Workspace per business, it's one admin console, and you
can send as any of them. The catch is that all of that mail lands in **one
inbox**. A customer email for one business sits next to a vendor invoice for
another, and nothing in Gmail tells you which address it was sent to.

Search and filters only get you part of the way. `to:` misses BCC and list
mail, filters need a rule per address and break when you add a domain, and
labels pile up fast. Prism reads the delivery headers Gmail already has and
gives each address and domain its own inbox, right inside Gmail.

**Who it's for:** people juggling several businesses, brands, or side projects
on one Workspace or Gmail account through domain aliases, send-as addresses,
or plus-addresses.

**Who it's not for:** if all your mail goes to one address, or you already
keep each business in its own Google account, Gmail on its own will serve you
better.

## How it works

- **Finds your aliases on its own.** There's no list to maintain. Each scan reads
  the recipient headers (`Delivered-To`, `X-Original-To`, `To`, `Cc`) of your
  recent mail through the Gmail API. An address counts as yours when it's your
  primary address, one of your send-as aliases, a plus-variant of either, on a
  domain you own, or one the receiving server stamped as `Delivered-To`.
- **Each alias is its own inbox.** Your aliases appear in Gmail's left menu,
  under Inbox. Clicking one shows that address's conversations in place of
  Gmail's message list, with Inbox and All mail tabs. No search query shows up
  in the search bar. Opening a conversation uses Gmail's normal thread view,
  and Gmail's back arrow brings you back to the alias. Clicking any Gmail
  folder leaves the alias view.
- **Keeps nothing.** It asks for read-only access (`gmail.readonly`). The
  sign-in token and the last scan live in `chrome.storage.session`, which
  Chrome clears when the browser closes. There's no server and no analytics.

## Install

- **Chrome:** [install from the Chrome Web Store](https://chrome.google.com/webstore/detail/ogocdpbcfkegcicnbijbgigldohallen).
- **Edge:** Edge Add-ons is coming soon. Until then, Edge can install it from
  the Chrome Web Store link above (allow extensions from other stores when Edge
  asks), or load it unpacked as below.

The setup guide opens after you install. Your Google OAuth client needs the
store copy's redirect URI, which the setup guide shows. For the Chrome Web
Store copy it's `https://ogocdpbcfkegcicnbijbgigldohallen.chromiumapp.org/`.
The steps are in [Set up your Google sign-in](#set-up-your-google-sign-in).

To publish a release, see [store/SUBMITTING.md](store/SUBMITTING.md).

## Install (unpacked)

1. Clone this repo.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load
   unpacked**, and pick the repo folder.
3. Copy the extension **ID** that Chrome shows. You need it in the next step.

## Set up your Google sign-in

Every user brings their own OAuth client. That way nobody's mail passes
through someone else's Google Cloud project.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a
   project (or pick one) and enable the **Gmail API**.
2. **OAuth consent screen:**
   - Google Workspace account: choose **Internal**. Your domain can use it
     right away, with no Google review.
   - Personal Gmail: choose **External**, leave it in **Testing**, and add
     yourself under **Test users**.
   - Add the scope `.../auth/gmail.readonly`.
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   Under **Authorized redirect URIs**, add
   `https://<your-extension-id>.chromiumapp.org/`.
4. Open Gmail. In the **Aliases** section (or the extension's **Options**
   page), paste the client ID and click **Save and scan**. It's stored in
   your browser, so updating the extension files later won't erase it. The
   same place shows the redirect URI to copy.

> **Microsoft Edge** works too. Load it from `edge://extensions`. Under
> **Details → Site access**, make sure access to `mail.google.com` and
> `gmail.googleapis.com` is on. The redirect URI has the same
> `chromiumapp.org` form.
>
> An unpacked extension's ID depends on its folder path. If you move the
> folder, update the redirect URI.

## Use

Open Gmail. Under **Inbox** in the left menu there's an **Aliases** section.
Click its ⟳ button to scan. The first scan asks you to sign in with the account
in that tab. It reads the 200 most recent messages. Gmail allows each user 6,000 API units a minute and each message costs 20, so the extension paces itself and may take up to a minute.
Domains with several addresses expand to show each one.

You only scan once. After that, Prism checks for changes every 45 seconds
while the Gmail tab is visible (2 quota units when nothing changed), and
updates counts, new aliases and any open alias inbox on its own.

If Gmail's menu can't be found, a **◆ Prism** button appears in the
bottom-left corner instead. The extension's toolbar icon always opens it.

It works with several Gmail accounts open in different tabs. Each tab scans
its own account. If Gmail doesn't show the address in the tab title (common
with Workspace branding), sign in with that tab's account when Google asks.

## Prism Pane: every inbox and calendar in one place

![Prism Pane showing a Gmail and an Outlook account side by side, split by address](docs/pane.png)

Prism Pane is the web-app sibling of the extension. It gives you a single
window for several mailboxes at once, including **Gmail** (personal or
Workspace) and **Outlook** (Outlook.com, Hotmail, Live or Microsoft 365). Each
account is split by the address its mail was sent to, the same way the
extension splits Gmail.

- **One merged list.** All accounts show up newest first, with a colour for
  each account and a chip that names the address each email was sent to.
  Search and the unread filter work across everything.
- **Aliases found on their own.** For Gmail that means plus addresses, send-as
  addresses and `Delivered-To`. Outlook.com has no API for aliases, so Prism
  Pane uses the addresses you've sent from, plus any Outlook, Hotmail or Live
  address that shows up in To on mail that doesn't name one of your known
  addresses.
- **Calendars too.** The Calendar tab merges Google Calendar and Outlook
  calendars into one agenda (Day, Week or Month) and flags any meeting that
  overlaps another one, even when they're in different accounts. You also get
  join-call buttons and an *Up next* list in the Mail sidebar. Declined and
  cancelled events are hidden.
- **A reading pane that can't hurt you.** Email opens in a sandboxed frame with
  no scripts, forms or navigation allowed. Remote images (tracking pixels)
  stay blocked until you click *Show images*. To reply, archive or delete,
  click *Open in Gmail/Outlook*.
- **Read-only and serverless.** The page talks straight to the Gmail API and
  Microsoft Graph using **your own** OAuth apps (`gmail.readonly`,
  `calendar.readonly`, `Mail.Read`, `Calendars.Read`). Mail stays in memory, and sign-ins go in session storage and
  are gone when you close the window. The browser only remembers your client
  IDs and which accounts you added.
- **Installable.** In Edge or Chrome, use *Install Prism Pane* in the address
  bar or the app menu to get it in its own window.

![Prism Pane's Calendar tab: one agenda across Google and Outlook, with a clash flagged](docs/pane-calendar.png)

**Use it:** open <https://kjohnsonthecoder.github.io/prism-inbox/pane/>.
The setup screen walks you through creating a Google client ID and a
Microsoft app registration (both free, about five minutes each) and shows
the exact redirect address to paste. To look around first, try the demo with
sample data: <https://kjohnsonthecoder.github.io/prism-inbox/pane/?demo>.

**Limits:** Google gives browser apps one-hour sign-ins with no refresh, so
Gmail asks for a one-click reconnect each hour. Outlook stays signed in for
about a day. Counts and search cover the newest 50 to 300 inbox messages per
account, which you can set on the setup screen.

**Host your own copy:** it's static files with no build step. Serve the repo
root (for example `python3 -m http.server`), open `/pane/`, and register that
address as the redirect URI. Forks can publish with the included GitHub
Pages workflow (Settings > Pages > Source: GitHub Actions).

## Develop

```sh
npm test          # unit tests for alias detection and Prism Pane (Node 20+), no dependencies
npm run package   # builds dist/prism-inbox-<version>.zip for the stores
npm run screenshots  # rebuilds store images from store/mock (needs Playwright)
```

- `src/aliases.js`: pure alias detection and query building (tested)
- `src/background.js`: sign-in, Gmail API calls, scan
- `src/content.js`, `src/content.css`: the panel inside Gmail
- `pane/`: Prism Pane web app. `model.js` and `calendar.js` hold the pure logic (tested), `auth.js` handles sign-in, `providers/` talks to Gmail and Graph, and `app.js` is the UI. Open `/pane/?demo` for sample data.

## License

MIT
