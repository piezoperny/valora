# Google Drive Sync Setup (`valora.db`) — Beginner's Step-by-Step Guide

Valora has **no backend server** and **no user accounts**. Your financial database (`valora.db`) lives strictly in your browser and optionally syncs directly to **your own Google Drive**.

Because there is no company server in the middle, Google requires you to create a free personal "app key" in Google Cloud Console once (takes ~10 minutes, **100% free, no credit card required**). Once set up, Valora can sync your `valora.db` automatically across your laptop and phone — and **you do not need KeePass**.

> **Privacy note:** Valora only requests the narrow `drive.file` permission. That means it can **only** read and update the single `valora.db` file you explicitly pick — it cannot see your photos, documents, or anything else in your Google Drive. Your keys stay strictly in your browser's local storage and are never stored inside `valora.db`.

---

## Before You Start: Open a Blank Note

As you follow the steps below, Google will give you **3 short codes**. Open a blank note (Apple Notes, Notepad, Bitwarden, 1Password, etc.) so you can paste and keep them handy:

1. **OAuth Client ID** — looks like `1234567890-xxxx.apps.googleusercontent.com`
2. **OAuth Client Secret** — looks like `GOCSPX-xxxxxxxxxxxx`
3. **Picker API Key** — looks like `AIzaSyxxxxxxxxxxxxxxxx`

---

## Part 1 — Put Your `valora.db` in Google Drive (2 minutes)

Before linking Google Drive in Valora, place a `valora.db` file in your Drive so you have a file to pick in the final step:

1. Open Valora and go to **Vault → Data & Health → Data Migration, Import & Backup**.
2. Click **`download valora.db`** (if you already migrated your Excel into a `valora.db` using [`DATABASE_SETUP.md`](./DATABASE_SETUP.md), you can use that file instead).
3. Open **[drive.google.com](https://drive.google.com/)** in your browser.
4. Create a new folder anywhere you like (for example, `Valora`) and upload your `valora.db` file into it.

---

## Part 2 — Create Your Free Google Cloud Keys (5–8 minutes)

### 2.1 Create a Google Cloud Project
1. Go to the **[Google Cloud Console](https://console.cloud.google.com/)** and sign in with the same personal Gmail account you use for Google Drive. *(If it asks you to accept Google Cloud Terms of Service, accept them. You do **not** need to start a free trial or enter a credit card.)*
2. Click the **Project dropdown** in the top-left bar (next to the Google Cloud logo) and click **New Project**.
3. Name it **`Valora`** and click **Create**.
4. Wait ~10 seconds, then make sure **`Valora`** is selected in the top-left Project dropdown.

---

### 2.2 Enable the Two Required APIs
1. In the left menu (click `☰` if hidden), go to **APIs & Services → Library** (or type `API Library` in the top search bar).
2. Search for **`Google Drive API`**, click it, and click **Enable**.
3. Go back to **APIs & Services → Library**, search for **`Google Picker API`**, click it, and click **Enable**.

---

### 2.3 Configure the OAuth Consent Screen (Google Auth Platform)
This tells Google what name to show when you click "Sign in with Google".

*(Google recently renamed parts of this menu to **Google Auth Platform** — both menu names are noted below.)*

1. In the left menu, go to **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Overview**).
2. If you see a **Get Started** button, click it:
   - **App name:** `Valora`
   - **User support email:** choose your Gmail address
   - **Audience / User Type:** choose **External** (required for normal `@gmail.com` accounts)
   - **Contact Information:** enter your Gmail address again
   - Click **Create** / **Save and Continue**.
3. **Add the Drive permission (Scope):**
   - Go to **Data Access** (or the **Scopes** step) → click **Add or remove scopes**.
   - In the box at the bottom (*Manually add scopes*), paste:
     ```text
     https://www.googleapis.com/auth/drive.file
     ```
   - Click **Add to table**, then click **Update**, then **Save**.
4. **Add yourself as a Test User (Important!):**
   - Go to **Audience** (or **Test users** under OAuth consent screen).
   - Under **Test users**, click **+ Add users**, type your own Gmail address, and click **Save**.
   - *(Optional but recommended later)* While your project is in **Testing** mode, Google signs you out every **7 days**. Once everything works, you can come back to **Audience** and click **Publish App** so you stay signed in for months without popups. You do **not** need to submit for Google verification for personal use.

---

### 2.4 Create Your OAuth Client ID & Client Secret
1. Go to **APIs & Services → Credentials** (or **Google Auth Platform → Clients**).
2. Click **+ Create Credentials → OAuth client ID** (or **+ Create Client**).
3. Set **Application type** to **`Web application`**.
4. Set **Name** to **`Valora Web`**.
5. Under **Authorized JavaScript origins**, click **+ Add URI** and paste **exactly**:
   ```text
   https://piezoperny.github.io
   ```
   > **Watch out for the #1 mistake:** Do **not** include `/valora` and do **not** include a trailing slash `/` at the end. It must be strictly `https://piezoperny.github.io`.
   > *(If you also run Valora locally as a developer, add a second URI: `http://localhost:5173`.)*
6. Leave **Authorized redirect URIs** completely **empty**.
7. Click **Create**.
8. A popup will show your **Client ID** and **Client Secret** — copy **both** into your note:
   - **Client ID** (`...apps.googleusercontent.com`)
   - **Client Secret** (`GOCSPX-...`)

---

### 2.5 Create Your Picker API Key
This key lets Valora open the Google Drive file picker window so you can select your `valora.db`.

1. Go to **APIs & Services → Credentials**.
2. Click **+ Create Credentials → API key**.
3. Copy the **API key** (`AIzaSy...`) into your note.
4. *(Recommended security step)* Click the API key you just created to restrict it:
   - Under **Application restrictions**, choose **Websites** → **Add** → paste `https://piezoperny.github.io/*` → **Done**.
   - Under **API restrictions**, choose **Restrict key** → check **Google Picker API** → **OK**.
   - Click **Save**.

---

## Part 3 — Connect Google Drive in Valora (Manual Keys)

1. Open **Valora → Vault → Sync & Backups**.
2. In **Step 1 — Credentials**, click **`Manual Keys`** on the right (you do **not** need KeePass).
3. Paste your 3 values from your note:
   - **OAuth Client ID** (`...apps.googleusercontent.com`)
   - **OAuth Client Secret (Silent Refresh)** (`GOCSPX-...`) — *enables silent background token refresh so you rarely have to sign in again*
   - **Picker API Key** (`AIzaSy...`)

<p align="center">
  <img src="docs/screenshots/setup-gdrive-manual-keys.webp" alt="Vault Sync & Backups showing Manual Keys, Sign in with Google, and Pick valora.db" width="100%" />
</p>

4. In **Step 2 — Sign in to Google**, click **`Sign in with Google`** and pick your Gmail account.
   - **Don't panic if Google shows a warning screen** saying *"Google hasn't verified this app"*. That is completely normal because you created this app privately for yourself! Click **Advanced** (small link at bottom-left) → click **Go to Valora (unsafe)** → check the box to allow access to files you select → click **Continue**.
5. In **Step 3 — Link `valora.db`**, click **`Pick valora.db`**.
   - Browse to your `Valora` folder in Google Drive, click `valora.db`, and click **Select**.
6. You're connected! Valora will now show the live Sync Dashboard with **`Smart Sync`** (merges changes automatically between devices).

---

## Part 4 — Pairing a Second Device (Phone or Second Laptop)

You do **not** need to repeat Google Cloud setup for your phone or another computer. You have two easy options:

- **Option A — Re-enter the same 3 keys:** On your phone, open **Vault → Sync & Backups → Manual Keys**, paste the exact same 3 values from your note, click **`Sign in with Google`**, and **`Pick valora.db`**.
- **Option B — 1-paste Setup Bundle (works with any password manager or note):** Once your first device is linked, Valora lets you copy a single `valora-setup:v1:...` text string that bundles your 3 keys and linked file ID together. (The UI calls this a "KeePass Bundle", but it is just a plain text string you can store in Bitwarden, 1Password, Apple Passwords, or send to yourself securely, then paste into **`Paste KeePass Bundle`** on your phone and tap **Restore**.)

---

## How Multi-Device Row-Level Sync Works

- Edits made offline on Desktop and Android are merged automatically **row-by-row** (`id`, `updated_at_ms`, `deleted_at_ms`) using SQLite-WASM `ATTACH DATABASE`.
- `valora.db` is always updated **in-place** (`PATCH /upload/drive/v3/files/{fileId}`), so Google Drive's built-in **Version History** keeps older revisions automatically.
- Before every sync, Valora saves a local `pre-sync` safety snapshot in your browser.
- If you edit the exact same row differently on two devices before syncing, Valora opens a side-by-side **Conflict Resolution** modal (*Keep This Device*, *Keep Google Drive*, or *Keep Both* for transactions).

---

## Troubleshooting Common Issues

| Problem | Cause & Fix |
| :--- | :--- |
| **"Access blocked: Valora has not completed the Google verification process"** | Your Google Cloud project is in **Testing** mode and your Gmail isn't listed as a test user. Go to **Google Cloud Console → OAuth consent screen / Audience → Test users**, add your exact Gmail address, save, and try again. |
| **"Google hasn't verified this app" warning popup** | Normal for a personal Google Cloud project. Click **Advanced → Go to Valora (unsafe)** to proceed. |
| **"Error 400: origin_mismatch" or "redirect_uri_mismatch"** | Check your **Authorized JavaScript origins** under **Credentials → your OAuth Client ID**. It must be `https://piezoperny.github.io` with **no `/valora`** and **no trailing `/`**. After saving changes in Google Cloud, wait 2–5 minutes for Google to apply them. |
| **It asks me to sign in again every 7 days** | In Google Cloud Console, go to **Audience / OAuth consent screen** and click **Publish App**, and make sure you pasted your **OAuth Client Secret** in Step 1 (`Manual Keys`). |
| **`Pick valora.db` fails or shows a blank popup** | Double-check that **Google Picker API** is enabled in **APIs & Services → Library**, your **Picker API Key** is pasted in Step 1, and (if restricted) the website restriction includes `https://piezoperny.github.io/*`. |
| **Popups blocked on mobile or desktop** | Allow popups for `https://piezoperny.github.io` in your browser settings so the Google Sign-In window can open. |
