# Publishing Prism Inbox: step by step

Everything you upload lives in this `store/` folder plus one zip. Do the steps
in order. Total hands-on time is about 45 minutes, then you wait for review.

**What you'll need open:** this file, the zip from step 0, and the
`store/assets/` folder.

---

## 0. Build the zip (or use the one already built)

```sh
npm run package
```

This makes `dist/prism-inbox-<version>.zip`. That one file is what both
stores take. Don't upload the repo folder or a zip of it.

## 1. Post the privacy policy somewhere public (5 min, once)

Both stores need a public link to a privacy policy. The repo is private, so:

1. Go to **https://gist.github.com/**
2. Filename: `privacy-policy.md`. Paste in all of `store/privacy-policy.md`.
3. Click the arrow on the green button, choose **Create public gist**.
4. Copy the page's URL. That's your **privacy policy URL** for both stores.

(When the repo goes public you can switch both stores to the file's GitHub link.)

---

## 2. Chrome Web Store

### 2a. Make the developer account (once, $5)

1. Go to **https://chrome.google.com/webstore/devconsole**
2. Sign in with the Google account that should own the listing.
3. Accept the agreement and pay the **one-time $5** fee.
4. **Account** (left menu): set **Publisher name** (this shows publicly on the
   listing) and add and **verify a contact email**. You can't publish until
   the email is verified.

### 2b. Upload

1. In the dashboard, click **+ New item** (top right).
2. Drop in `dist/prism-inbox-<version>.zip`.

### 2c. Fill in the tabs (left menu of the item)

**Store listing**
- Description: "Detailed description" from `store/listing.md`
- Category: Productivity → Communication. Language: English.
- Store icon: `icons/icon128.png`
- Screenshots: the four `store/assets/screenshot-*.png`, in order
- Small promo tile: `store/assets/promo-small-440x280.png`
- Marquee (optional): `store/assets/promo-marquee-1400x560.png`

**Privacy**
- Copy every answer from `store/privacy-practices.md` (single purpose, one
  justification per permission, remote code = No, the data boxes, the three
  certifications).
- Privacy policy URL: the gist link from step 1.

**Distribution**
- Visibility: **Public** (or **Unlisted** if you only want people with the link).
- Regions: all.
- Payments: free.

### 2d. Submit

Click **Submit for review** (top right). Review usually takes a few days and
can take a couple of weeks for extensions that read email. You'll get an email.

---

## 3. Microsoft Edge Add-ons

### 3a. Make the developer account (once, free)

1. Go to **https://partner.microsoft.com/dashboard/microsoftedge/overview**
2. Sign in with a Microsoft account (any Outlook/Hotmail/work account).
3. Choose **Individual** account, fill in your details, and finish
   registration. No fee.

### 3b. Upload

1. On the Edge overview page, click **Create new extension**.
2. Drop in the **same** `dist/prism-inbox-<version>.zip`.

### 3c. Fill in the sections (left menu)

**Availability**
- Visibility: **Public** (or **Hidden** for link-only).
- Markets: all.

**Properties**
- Category: Productivity
- Privacy policy: **Yes**, and paste the gist link from step 1.
- Website / support: leave blank, or use the gist link.
- Mature content: No.

**Store listings → English**
- Description: "Detailed description" from `store/listing.md`
- Extension Store logo: `store/assets/edge-logo-300.png`
- Small promotional tile (optional): `store/assets/promo-small-440x280.png`
- Screenshots: the four `store/assets/screenshot-*.png`
- Short description: the one-line summary from `store/listing.md`

### 3d. Submit

Click **Publish**. In the dialog's **Notes for certification**, paste the
"Edge: notes for certification" text from `store/privacy-practices.md`.
Certification takes up to 7 business days.

---

## 4. After it's approved: your own copy

A store install gets a **new extension ID**, so the sign-in redirect changes.

1. Install from the store (and remove the unpacked copy).
2. The setup page opens. Copy the **redirect URI** it shows.
3. In Google Cloud → **Google Auth Platform → Clients**, open your client and
   add that URI under **Authorized redirect URIs**. Save.
4. Paste your client ID on the setup page (it may already be there) and scan.

Chrome and Edge store IDs differ, so add one URI per browser you use.

## 5. Shipping an update later

1. Bump `version` in **both** `manifest.json` and `package.json`.
2. `npm run package`
3. Chrome: open the item → **Package** → **Upload new package** → Submit for review.
4. Edge: open the extension → **Packages** → replace the zip → **Publish**.
