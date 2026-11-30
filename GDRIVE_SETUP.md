# Google Drive Sync Setup (`com.piezoperny.valora`)

Valora uses **Google Play Services `Identity.getAuthorizationClient()`** with the narrow `https://www.googleapis.com/auth/drive.file` scope to sync `valora.db` and `transactions.csv` into a visible `Valora/` folder in your Google Drive.

Because no client secrets are stored in the app, you only need to register your Android app's package name and SHA-1 fingerprint in Google Cloud Console:

## 1. Enable the Google Drive API
1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project (e.g. `Valora Personal`).
3. Go to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.
4. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** (or Internal if using Google Workspace).
   - Fill in App name (`Valora`) and your email.
   - Add the scope `https://www.googleapis.com/auth/drive.file`.
   - Under **Test users**, add your own Google account email while in Testing mode.

## 2. Create the Android OAuth 2.0 Client ID
1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Android**.
3. Package name:
   ```text
   com.piezoperny.valora
   ```
4. Get your **SHA-1** signing certificate fingerprint:
   - **Debug keystore**:
     ```bash
     keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android | grep SHA1
     ```
   - **Release keystore** (if you sign release builds):
     ```bash
     keytool -list -v -keystore /path/to/your-release.jks -alias your-alias | grep SHA1
     ```
5. Paste the SHA-1 into the Android OAuth client form and click **Create**.
   *(Tip: you can create two Android OAuth clients under the same project—one for debug SHA-1 and one for release SHA-1.)*

Once created, open **Valora → Vault → Push** and approve the Google Drive permission prompt on your Android device.
