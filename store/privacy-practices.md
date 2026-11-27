# Privacy practices answers

The Chrome Web Store **Privacy** tab and Edge Partner Center ask for these.
Copy them as written.

## Single purpose

Prism Inbox has one purpose: to split the user's Gmail inbox by the address or
domain each email was sent to, so they can view the mail for each of their
aliases separately inside Gmail.

## Permission justifications

**identity**
Used to sign the user in to Google with chrome.identity.launchWebAuthFlow,
using an OAuth client the user creates in their own Google Cloud project. The
resulting token lets the extension read message headers through the Gmail API.

**storage**
chrome.storage.local keeps the user's OAuth client ID so they don't have to
paste it again after an update. chrome.storage.session holds the sign-in token
and the latest scan results, and the browser clears it when it closes.

**Host permission: https://mail.google.com/***
The content script runs only on Gmail. It adds the Aliases section to Gmail's
left menu and draws the per-alias message list over Gmail's own list.

**Host permission: https://gmail.googleapis.com/***
The service worker calls the Gmail API (read-only) to read recipient headers
and list messages for each alias.

## Remote code

**No, I am not using remote code.** All JavaScript is packaged in the
extension. It only fetches JSON from the Gmail API.

## Data usage (check these boxes)

- [x] **Personally identifiable information**: email addresses in message headers
- [x] **Personal communications**: message headers, subjects and snippets
- [x] **Authentication information**: the Google sign-in token, held in session storage
- [ ] Health, financial, location, web history, user activity, website content: not collected

Certify all three:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

## Privacy policy URL

The public URL where `store/privacy-policy.md` is posted (see SUBMITTING.md, step 1).

## Edge: notes for certification

Paste into **Notes for certification** so the tester can get past sign-in:

> Prism Inbox needs a Google OAuth client ID that each user creates in their
> own Google Cloud project, because it reads Gmail with the restricted
> gmail.readonly scope and the developer does not operate a shared client or
> any server. The options page opens on install with a step-by-step guide.
> Without a client ID, the extension shows the Aliases section in Gmail with
> a setup form, which is the expected first-run state. All code is packaged;
> no remote code.

Chrome has a similar optional field under **Test instructions** in the
Privacy tab; paste the same text.
