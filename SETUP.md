# Vaulty – setup (about 10 minutes, all free)

Vaulty is a web app you install on your phone's home screen. It has no server: it talks directly to
**your own OneDrive** and stores everything in **OneDrive › Apps › Vaulty**. Your existing
`01 PERSONAL DOCUMENTS` folder is only ever *read* (the owner sign-in isn't even allowed to write there).

## 1. Host the app (free)
The app is just these static files. Easiest: **GitHub Pages**.
1. Create a repository (e.g. `vaulty`) and upload all files in this folder
   **except `family.setup.json`** (that one has your family names – keep it private).
2. Repository → Settings → Pages → *Deploy from branch* → `main` / root.
3. Your app address becomes `https://<your-github-name>.github.io/vaulty/`.

## 2. Register the app with Microsoft (free, one time)
1. Go to <https://entra.microsoft.com> (or portal.azure.com) → **App registrations** → **New registration**.
2. Name: **Vaulty** (this becomes the folder name `Apps/Vaulty`).
3. Supported account types: **Personal Microsoft accounts only**.
4. Redirect URI: platform **Single-page application (SPA)** → `https://<your-github-name>.github.io/vaulty/`
5. Register, then copy the **Application (client) ID**.
6. API permissions: Microsoft Graph → Delegated → `Files.Read`, `Files.ReadWrite.AppFolder`, `User.Read`, `offline_access`
   (add `Files.ReadWrite.All` only if your wife will use her **own** Microsoft account – see step 5).
7. Paste the client ID into `config.js` (`clientId: '…'`), or into the app the first time you open it.

## 3. First launch
1. Open the app address in Safari (iPhone) or Chrome (Android) → **Share → Add to Home Screen**.
2. Tap **Sign in with Microsoft – my vault**, approve.
3. Load `family.setup.json` when asked (sets up your family members and your folder rules).
4. **Import**: the source folder is pre-filled (`Documents/Documents/01 PERSONAL DOCUMENTS`).
   Tap *Scan* → review → *Copy*. ~1,000 documents take roughly 15–30 minutes; you can pause and continue.
   Videos/audio/Photoshop files and exact duplicates are skipped by default (tick the boxes to include them).

## 4. Free AI (optional but recommended)
1. Get a free key at <https://aistudio.google.com/apikey>.
2. In Vaulty: **More → Free AI** → paste key → *Find model* → Save.
3. Chat now understands Malayalam/Manglish and questions like “how many cars have I owned?”.
4. *Read with AI* (optional switch) reads a scan to fill expiry dates & numbers.
   ⚠️ On Google's free tier, what you send may be used to improve Google's products. Chat only sends
   the document *list*, never files. Turn on *Read with AI* only if you're comfortable with that; documents
   marked 🔒 Private are never sent.

## 5. Your wife's phone
* **Easiest:** open the same app address on her phone, Add to Home Screen, sign in with **your** Microsoft account.
* **Her own account:** in OneDrive share the `Apps/Vaulty` folder with her (Can edit), copy the link; in Vaulty on
  her phone choose **Join a family vault** and paste the link.

## 6. Passport photos
Photo tab → type what it's for (“Indian passport”, “UAE visa”, “Emirates ID”, or anything – with AI on it looks up
other countries) → take a selfie against any wall → pick a background colour → Share / Save / 4×6 print sheet.
Background removal runs **on the phone** (first use downloads a ~40 MB model). Nothing is uploaded.

## Good to know
* Sign-in lasts 24 h at a time (a Microsoft rule for web apps); after that Vaulty re-signs you in automatically.
* Set a PIN in **More → Security**.
* The whole index is one file, `Apps/Vaulty/vault.json`; your copies live in `Apps/Vaulty/files/<Person>/<Category>/`.
