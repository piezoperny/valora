# Google Drive Sync Setup (`valora.db`)

Valora syncs your canonical SQLite database (`valora.db`) directly from your browser to your own Google Drive using **Google Identity Services (GIS)** and the **Google Picker API** — with **zero backend servers** and the narrow `https://www.googleapis.com/auth/drive.file` scope (Valora can only access files it created or that you explicitly select via the Google Picker).

Your OAuth access token is kept strictly in session memory and is never written to `valora.db`, `localStorage`, or `sessionStorage`.

---

## 1. Create a Google Cloud Project & Enable APIs

1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (e.g., `Valora Personal Finance`) or select an existing one.
3. Navigate to **APIs & Services → Library** and enable:
   - **Google Drive API**
   - **Google Picker API**

---

## 2. Configure the OAuth Consent Screen

1. Go to **APIs & Services → OAuth consent screen**.
2. Choose **External** (for personal Gmail accounts).
3. Fill in the required App name (`Valora`) and your email address.
4. Under **Scopes**, add:
   - `https://www.googleapis.com/auth/drive.file`
5. Under **Test users**, add your own Google account email (while the app is in *Testing* mode, only listed test users can sign in without Google verification, and refresh tokens expire after **7 days**).
6. *(Recommended for seamless multi-month sync)* Once tested, click **Publish App** under **OAuth consent screen** (for personal use with `drive.file` only, you can leave it unverified for your own account or submit) so refresh tokens do not expire every 7 days.

---

## 3. Create an OAuth 2.0 Web Client ID

1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Select **Application type: Web application**.
3. Under **Authorized JavaScript origins**, add:
   - `https://piezoperny.github.io` (for GitHub Pages production)
   - `http://localhost:5173` (for local Vite development)
4. Click **Create** and copy your **Client ID** (`xxxx.apps.googleusercontent.com`) and **Client Secret** (`GOCSPX-...`).

*(Optional)* If you want to browse existing Drive folders/files with the **Pick `valora.db`** button:
1. Create an **API key** under **APIs & Services → Credentials**.
2. Restrict the key to **HTTP referrers** (`https://piezoperny.github.io/*`, `http://localhost:5173/*`) and the **Google Picker API**.

---

## 4. Connect in Valora

1. Open **Valora → Vault & Settings**.
2. Paste your **Google OAuth Web Client ID**, optional **OAuth Client Secret** (enables silent background token refresh with zero popups), and optional **Picker API Key**.
   - These settings and any refresh token are stored strictly in `localStorage` on your device and are never stored in `valora.db`.
3. Click **Sign in with Google** to authorize `drive.file`, then either:
   - Click **Pick `valora.db`** to link an existing `valora.db` in your Google Drive, or
   - Click **Smart Sync** to create `Valora/valora.db` automatically.

---

## Multi-Device Row-Level Merge

- Edits made offline on Desktop and Android are merged automatically row-by-row (`id`, `updated_at_ms`, `deleted_at_ms`) using SQLite-WASM `ATTACH DATABASE`.
- `valora.db` is always updated in-place (`PATCH /upload/drive/v3/files/{fileId}`) so Google Drive's native **Version History** preserves every revision.
- If the exact same row UUID was edited differently on two devices since the last sync, Valora opens a side-by-side **Conflict Resolution** modal (*Keep This Device*, *Keep Google Drive*, or *Keep Both* for transactions).
