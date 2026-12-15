# Publishing JOIS LMS to Google Play Console

JOIS LMS (`com.joischools.lms`) is configured for **all platforms** and targets Android API **36** (`minSdkVersion 24`, `targetSdkVersion 36`, `versionCode 1`, `versionName "1.0"`).

---

## Step 1: Deploy the Backend & Web App Over HTTPS First

The Android app loads its UI from `https://localhost` inside Capacitor WebView and calls your live HTTPS server for authentication and database APIs.

1. Deploy this project (`server/index.js` / `api/index.js` on Vercel or a Node host).
2. Set your server environment variables:
   - `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_PORT`, `DB_SSL`
   - `AUTH_SECRET` and `E2EE_SECRET` (long random hex strings)
   - `ALLOWED_ORIGINS` (include your custom domain if not `*.vercel.app`; `https://localhost` and `capacitor://localhost` are already allowed by default)
   - `ENABLE_DEMO_ACCOUNTS=true` (optional while Play Console reviewers test, or provide a dedicated school test account)
3. Verify these live URLs return `200 OK`:
   - `https://<your-domain>/api/health`
   - `https://<your-domain>/privacy-policy.html`

---

## Step 2: Point the Android Build to Your Live API & Sync

Before generating the `.aab`, add your deployed HTTPS URL to `.env` (or `.env.production`):

```env
VITE_API_BASE_URL=https://<your-domain>
```

Then rebuild `dist/` and sync into `android/`:

```bash
npm run cap:sync
```

> **Important:** Whenever you update app code or change `VITE_API_BASE_URL`, always run `npm run cap:sync` before building the `.aab`. Also increment `versionCode` and `versionName` in `android/app/build.gradle` before every new Play Console upload.

---

## Step 3: Build Signed Release `.aab` in Android Studio GUI

1. Run `npm run cap:open:android` (or open the `android/` folder in Android Studio).
2. Wait for Gradle sync to finish (Android Gradle Plugin `8.13.0` uses Android Studio's bundled JDK 17/21 and Android SDK).
3. Select **Build -> Generate Signed Bundle / APK...** -> **Android App Bundle** (`AAB`).
4. Click **Create new...** (first release) or choose your existing `.jks` upload keystore and back up the `.jks` file and passwords safely outside the repo.
5. Choose the `release` build variant -> **Create**.
6. Output bundle path: `android/app/release/app-release.aab`.

---

## Step 4: Complete Google Play Console Submission

1. **Create App:** App name **JOIS LMS**, Package name `com.joischools.lms`.
2. **Privacy Policy (`App content -> Privacy policy`):** `https://<your-domain>/privacy-policy.html`.
3. **App Access:** Select *All or some functionality is restricted* and provide a valid test phone number + password (e.g., demo parent/teacher credentials if `ENABLE_DEMO_ACCOUNTS=true`, or a dedicated reviewer account).
4. **Data Safety:**
   - **Data collected & encrypted in transit (HTTPS):** Personal info (name, email, phone, address), school/academic/fee records, photos/documents uploaded by users, and encrypted messages.
   - **Data shared with third parties:** None / No data sold; no third-party ad SDKs.
   - **Data deletion:** Mention support contact `admin@joischools.com` / `+91 9940455580` (already documented in `public/privacy-policy.html`).
5. **Store Listing Assets:** App icon (`512x512` PNG), feature graphic (`1024x500`), phone screenshots, and `7-inch`/`10-inch` tablet screenshots if targeting tablets.
6. **Release:** Upload `android/app/release/app-release.aab` to **Internal testing** first to verify login against your live HTTPS backend, then promote to **Production**.
