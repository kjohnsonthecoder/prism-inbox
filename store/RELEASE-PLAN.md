# Why the store version keeps "bring your own client ID"

Prism reads Gmail with `gmail.readonly`, which Google classes as a
**restricted** scope. That decides how a store release can work.

| Option | What users do | Google review | Cost | Verdict |
| --- | --- | --- | --- | --- |
| **Bring your own client ID** (chosen) | Create a Cloud project and paste a client ID, about 5 min, guided | None. Each user's project is Internal (Workspace) or Testing (personal) | $5 Chrome fee | Ship now |
| Workspace-internal / unlisted only | Same as above, but only one org or people with the link | None | $5 | Subset of the above; use Unlisted if wanted |
| One shared client, verified | Click Install, then sign in | Brand + restricted-scope verification (demo video, verified domain, public home page). Plus a CASA security assessment every 12 months if Google decides the app can reach data through a server | Assessment fees, recurring; weeks of review | Revisit if demand appears |
| DOM-only, no API | Nothing | None | $5 | Loses auto-discovery: Gmail's page doesn't show which alias a message was delivered to |

**Chosen:** publish with bring-your-own-client-ID. It needs no Google app
verification, keeps the "no server, nobody else's project" promise, and a
store install gives a stable extension ID, so the redirect URI is fixed per
browser. The setup guide opens on install to make the one-time setup easy.

**Later:** if people want one-click install, apply for verification of a
shared client. Prism has no server, which is the case most likely to avoid
the paid assessment, but Google's page doesn't promise that, so plan for it.
Source: [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification).
