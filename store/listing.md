# Store listing copy

Paste these into the Chrome Web Store dashboard and Edge Partner Center. Public
copy uses dummy Acme names only.

## Name

Prism Inbox

## Short description (manifest; Chrome "Summary", 132 characters max)

Split your Gmail inbox by the alias or domain each email was sent to.

## Links

- Website / homepage: https://github.com/kjohnsonthecoder/prism-inbox
- Support: https://github.com/kjohnsonthecoder/prism-inbox/issues
- Privacy policy: https://github.com/kjohnsonthecoder/prism-inbox/blob/main/store/privacy-policy.md

## Category

- Chrome Web Store: **Productivity → Communication**
- Edge Add-ons: **Productivity**

## Language

English

## Detailed description

Run several businesses, brands or side projects out of one Gmail or Google
Workspace account? Prism Inbox gives every address and domain its own inbox,
right inside Gmail.

A common setup is one Workspace with every other business added as a domain
alias. It's cheaper and simpler, but all the mail lands in one inbox: an order
for your shop sits next to an invoice for your consulting work, and Gmail
doesn't tell you which address it was sent to. Search and filters only get you
part of the way. to: misses BCC and mailing lists, and every new address needs
another rule.

Prism reads the delivery headers Gmail already has and sorts it out for you.

WHAT IT DOES
• Finds your aliases on its own. There's no list to maintain. It looks at who
  your recent mail was delivered to: your address, send-as aliases,
  plus-addresses (you+shop@…) and Workspace secondary domains.
• Adds an Aliases section under Inbox in Gmail's left menu, with unread counts
  for each address and domain.
• Click one and Gmail shows only that mail, with Inbox and All mail tabs.
  Conversations open in Gmail's normal view.
• Stays up to date on its own while Gmail is open.
• Follows Gmail's light and dark themes. Works in Chrome and Edge, and with
  several Gmail accounts in different tabs.

PRIVATE BY DESIGN
• Read-only. It can't send, delete or change your mail, and it never reads
  message bodies.
• No server, no analytics, no tracking. Requests go straight from your browser
  to Google.
• Keeps nothing. Your sign-in and scan results are cleared when the browser
  closes.
• You sign in with your own Google Cloud OAuth client, so your mail never
  passes through anyone else's project. A step-by-step guide opens when you
  install, and setup takes about five minutes, once.

WHO IT'S FOR
People who juggle several businesses or brands on one Google account through
domain aliases, send-as addresses or plus-addresses. If all your mail goes to
one address, you don't need it.

Open source under the MIT license: https://github.com/kjohnsonthecoder/prism-inbox

## Screenshots (1280×800, in this order)

1. `assets/screenshot-1-aliases.png`: Every address and domain, right under Inbox.
2. `assets/screenshot-2-alias-inbox.png`: Click an address to see only its mail.
3. `assets/screenshot-3-domain-dark.png`: A whole domain at once, in light or dark.
4. `assets/screenshot-4-setup.png`: Five-minute setup with your own Google sign-in.

## Images

| Asset | Chrome Web Store | Edge Add-ons |
| --- | --- | --- |
| Store icon | `icons/icon128.png` (128×128) | `assets/edge-logo-300.png` (300×300) |
| Small promo tile | `assets/promo-small-440x280.png` | `assets/promo-small-440x280.png` (optional) |
| Marquee | `assets/promo-marquee-1400x560.png` (optional) | not used |

Rebuild screenshots and promo tiles with `npm run screenshots` (needs Playwright).
