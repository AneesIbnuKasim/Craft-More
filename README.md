# Craft More Store Desk

Craft More is a secure customer, discount, billing, audit, dashboard, and reporting system for a craft and retail shop.

Recommended production architecture:

```text
Mobile phones / laptop
          │ HTTPS + credentialed requests
          ▼
Hosted React/Vite frontend ─────► Hosted Node/Express API
                                      │
                                      ├── MongoDB Atlas
                                      └── MongoDB-backed sessions
```

The frontend never stores authoritative customer or billing data. The API calculates discounts and totals from MongoDB records.

## Product billing and PSF-20 printing

Product records support SKU, barcode, regular price, special price, category, stock, and low-stock threshold. Product bills use special prices, calculate customer discount tiers of 0%, 8%, 10%, or 12% on eligible products, reserve stock on creation, and restore stock when cancelled.

The New Bill screen supports barcode lookup and camera scanning in browsers that expose `BarcodeDetector`, including supported Android Chrome devices. Laptop billing can use the barcode field or a paired keyboard-style scanner.

The bill detail page has a compact receipt layout for 58 mm paper. The optional local print agent sends receipt text to the PSF-20 through the laptop operating-system printer driver:

```bash
PRINTER_NAME="your-printer-name" node printer-agent/server.js
```

See [printer-agent/README.md](printer-agent/README.md) for setup. Browser printing remains the fallback when the local agent is unavailable.

Product labels are available from Products → Print labels. The bulk workflow supports paginated name/SKU/barcode search, current-page selection, a retained queue, per-product quantities, a 50 × 25 mm preview, zoom/navigation, browser print output, and historical reprinting. Label batches store authoritative product snapshots, prices, barcodes, quantities, and template version; generating a preview does not write to the database and label printing never changes stock or sales.

## Android foundation

The repository now contains a Capacitor Android shell for the existing React POS. It uses application ID `com.craftmore.pos`, loads the built `client/dist` assets, and keeps the existing browser application and backend unchanged. Bluetooth printing is not included yet; Android currently provides the same web application and remains on the existing browser-style print path until a native printer plugin is implemented.

Build the web assets and synchronize them into Android with:

```bash
npm run android:build
```

For a local Android device on the same Wi-Fi network as the development Mac, set the build-time API address to the Mac's LAN API URL, for example:

```bash
VITE_API_BASE_URL=http://192.168.1.25:4000/api npm run android:build
```

For reliable local Android session testing, ADB reverse forwarding keeps the WebView and API on the same hostname. Connect the phone with USB debugging enabled, then run:

```bash
npm run android:reverse
ANDROID_API_MODE=adb-reverse VITE_API_DIAGNOSTICS=true npm run android:build
cd android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The reverse build embeds `http://localhost:4000/api`, while `adb reverse tcp:4000 tcp:4000` forwards the phone's localhost port to the Mac backend. This is development-only and requires the ADB connection to remain active. It avoids cross-site cookie restrictions without changing production cookie policy.

For a diagnostic debug APK, add `VITE_API_DIAGNOSTICS=true` to `client/.env` before building. The app then logs the Capacitor origin, resolved API URL, endpoint names, CSRF result, HTTP statuses, and safe network errors; it never logs passwords, cookies, or CSRF values.

The Android build script refuses to run without `VITE_API_BASE_URL`, unless `ANDROID_API_MODE=adb-reverse` is used. This prevents a native build from silently embedding the browser fallback URL. It also sets Capacitor’s Android WebView scheme to `http` only for HTTP API builds, avoiding HTTPS-to-HTTP mixed-content blocking. HTTPS API builds use an HTTPS WebView scheme. The reverse workflow uses the normal local `COOKIE_SAME_SITE=lax` setting because the WebView and API share the `localhost` hostname. Debug cleartext networking remains enabled only for local development; release builds keep cleartext traffic disabled.

For a deployed Android build, use the HTTPS API URL and never use `localhost`:

```bash
VITE_API_BASE_URL=https://<your-api-domain>/api npm run android:build
```

Open the generated `android/` directory in Android Studio. A physical Android device or API 24+ emulator, Android SDK, and a compatible JDK/Android Studio installation are required for native builds. The Android application uses the same authenticated backend and MongoDB data; it does not create a second server or database.

The label output uses the browser print dialog and a 58 mm paper width with a 50 mm label body. The PSF-20’s exact command language, driver, Bluetooth behavior, and mobile printing support have not been physically verified, so the application does not claim direct hardware confirmation. A batch is reported as generated and the browser print dialog being opened; it is not reported as hardware-confirmed.

### PSF-20 calibration notes

Public POSIFLOW support material identifies the PSF-20 as a 58 mm label/receipt printer and lists 50×25 mm label rolls, which matches the current software geometry. The public material does not specify the printer’s exact printable width, sensor gap, driver margins, or browser scaling behavior. The software therefore keeps `@page` at 58 mm wide, renders one 50×25 mm label per print area, uses zero print margins, and does not guess a hardware offset.

Before regular printing, configure the PSF-20 driver or mobile print app with the actual loaded label size: 50 mm wide × 25 mm high. Use 100% scale or “actual size,” disable “fit to page,” select portrait orientation, and set printer margins to none or the smallest supported value. Print one test label and measure the left/right and top/bottom offsets. Any physical correction belongs in the printer/driver calibration, not in product, SKU, barcode, or price data. Re-test one label, two consecutive labels, and a multi-copy batch after calibration.

Label API endpoints require the authenticated owner session and CSRF token for writes:

- `GET /api/products/:id/label` — authoritative single-product label data
- `POST /api/products/labels/preview` — expanded preview labels without a database write
- `POST /api/products/labels` — creates a historical label-batch snapshot
- `GET /api/products/labels/history` — lists the owner’s batches
- `GET /api/products/labels/history/:id` — loads a historical batch for reprinting

## Requirements

- Node.js 20 or newer
- MongoDB for local development, or MongoDB Atlas for production
- HTTPS in production

## Local development

From the repository root:

```bash
npm install
npm install --prefix client
cp .env.example .env
npm run init-owner
npm start
```

In another terminal:

```bash
npm run dev --prefix client -- --host 127.0.0.1
```

Open `http://127.0.0.1:5173`. Do not open `client/index.html` directly as a `file://` URL.

For local development, use `COOKIE_SECURE=false`, `COOKIE_SAME_SITE=lax`, and `CLIENT_ORIGIN=http://127.0.0.1:5173`.

## Environment variables

Copy `.env.example` to `.env` for local use. Never commit `.env`.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | API listening port |
| `MONGODB_URI` | MongoDB or MongoDB Atlas connection string |
| `SESSION_SECRET` | Random secret of at least 32 characters |
| `SESSION_TTL_DAYS` | Persistent session lifetime, 1–30 days |
| `STORE_TIMEZONE` | One store timezone, for example `Asia/Kolkata` |
| `CLIENT_ORIGIN` | Primary exact frontend origin |
| `CORS_ORIGINS` | Comma-separated exact allowed frontend origins |
| `TRUST_PROXY` | Number of trusted reverse-proxy hops, normally `1` in production |
| `COOKIE_SECURE` | Must be `true` over HTTPS |
| `COOKIE_SAME_SITE` | Use `none` for separate frontend/API origins over HTTPS; `lax` locally |
| `COOKIE_DOMAIN` | Optional cookie domain; leave empty unless required |
| `OWNER_EMAIL` | Used only by the one-time owner initialization command |
| `OWNER_PASSWORD` | Used only by the one-time owner initialization command |

The Vite client reads `VITE_API_BASE_URL` at build time. Copy `client/.env.example` to `client/.env` locally or set it in the frontend hosting provider.

## MongoDB Atlas setup

1. Create an Atlas project and production cluster.
2. Create a database user with a strong generated password.
3. Restrict network access to the API host where possible.
4. Put the Atlas connection string in the API host’s `MONGODB_URI` secret.
5. Use a replica-set-capable Atlas deployment for production transactions and availability.
6. Validate indexes during release checks.

## Production deployment

Use a Node-compatible API host and a static frontend host. The exact provider is intentionally not hardcoded.

This repository includes `render.yaml` for Render Blueprints. In Render, choose **New → Blueprint**, connect the GitHub repository, and select the `main` branch. Render will prompt for the `sync: false` values. Create the API first if you prefer to know its URL before entering `VITE_API_BASE_URL`; otherwise update the frontend variable after the Blueprint creates both services. Render Blueprints use `healthCheckPath: /api/health` for the API and publish the Vite `client/dist` directory for the frontend.

If mobile browsers block cross-origin session cookies, use the included `render.same-origin.yaml` as a single Render web service configuration. It builds the client, serves it from Express, and exposes both the UI and API under one HTTPS origin. Set `CLIENT_ORIGIN` and `CORS_ORIGINS` to that service’s actual URL, set `SERVE_CLIENT=true`, and use `VITE_API_BASE_URL=/api`. This same-origin option uses `COOKIE_SAME_SITE=lax` and avoids third-party-cookie restrictions.

### API host

Set these production variables in the provider’s secret/environment configuration:

```env
NODE_ENV=production
PORT=4000
MONGODB_URI=<MongoDB Atlas connection string>
SESSION_SECRET=<new random secret, 32+ characters>
SESSION_TTL_DAYS=7
STORE_TIMEZONE=Asia/Kolkata
CLIENT_ORIGIN=https://<your-frontend-domain>
CORS_ORIGINS=https://<your-frontend-domain>
TRUST_PROXY=1
COOKIE_SECURE=true
COOKIE_SAME_SITE=none
COOKIE_DOMAIN=
```

Start command:

```bash
npm start
```

Terminate TLS at the hosting provider or reverse proxy and forward HTTPS traffic to Node. `TRUST_PROXY=1` is correct for one trusted proxy hop; increase it only when the real topology requires it.

### One-time owner initialization

Set `OWNER_EMAIL` and `OWNER_PASSWORD` as temporary API-host secrets, then run:

```bash
npm run init-owner
```

The command refuses to overwrite an existing owner and is not exposed as an API endpoint. Remove the temporary password variable after initialization if the hosting platform allows it. The same owner can log in from multiple devices; each device receives its own persistent server-side session.

### Frontend host

Set the build-time variable:

```env
VITE_API_BASE_URL=https://<your-api-domain>/api
```

Build and publish `client/dist`:

```bash
npm run build --prefix client
```

Configure the static host to serve `client/dist/index.html` as the fallback for application routes. Frontend and API must both use HTTPS. Credentialed CORS and `SameSite=None; Secure` cookies are required when they use different origins.

## Authentication and security

- Passwords are bcrypt-hashed and never returned.
- Sessions are stored in MongoDB through `connect-mongo`, not browser storage.
- Session cookies are HTTP-only and configurable for secure cross-origin use.
- Private APIs require an authenticated session and state-changing APIs require CSRF tokens.
- Login attempts are rate limited.
- CORS allows only configured exact origins.
- Helmet security headers are enabled.
- No credentials or secrets are included in the frontend.
- Billing is online-only; the service worker never caches `/api` responses.

## Backups and recovery

Use MongoDB Database Tools from a secure backup environment. Keep backups encrypted and restrict access.

Create a compressed archive:

```bash
mongodump --uri "$MONGODB_URI" --archive="craft-more-$(date +%Y%m%d-%H%M%S).archive.gz" --gzip
```

Restore into a selected target after confirming the URI and taking a safety backup:

```bash
mongorestore --uri "$RESTORE_MONGODB_URI" --archive="craft-more-backup.archive.gz" --gzip --drop
```

Do not use `--drop` against production without an approved recovery procedure. Test restoration into a non-production Atlas database and verify customers, bills, audit records, indexes, and owner login. Enable Atlas automated backups and point-in-time recovery according to the selected Atlas tier.

## Testing and verification

```bash
npm test
npm run build --prefix client
```

The automated suite covers discount thresholds, calendar boundaries, authentication, duplicate customers, bill calculations, idempotency, corrections, cancellations, reports, shared multi-device sessions, and concurrent bill submissions. The PWA shell is installable after production build; billing still requires a live API connection.

## Deployment checklist

- [ ] Atlas cluster, user, network access, and backups configured
- [ ] Production `MONGODB_URI` stored as a provider secret
- [ ] Strong unique `SESSION_SECRET` stored as a secret
- [ ] HTTPS enabled for frontend and API
- [ ] `TRUST_PROXY` matches the reverse-proxy topology
- [ ] `CLIENT_ORIGIN` and `CORS_ORIGINS` match the exact frontend origin
- [ ] `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none` configured for separate origins
- [ ] Owner initialized once with `npm run init-owner`
- [ ] Temporary owner initialization password removed
- [ ] Frontend built with the correct `VITE_API_BASE_URL`
- [ ] Static-host SPA fallback configured
- [ ] `npm test` passes
- [ ] Frontend production build passes
- [ ] Login tested from two devices or browser profiles
- [ ] Customer and bill created on one device verified on another after refresh
- [ ] Correction and cancellation audit history verified
- [ ] Backup restore drill completed in non-production

No deployment has been performed by this repository preparation. The owner must create the hosting, Atlas, DNS, and HTTPS accounts and provide provider-specific secrets through secure environment configuration.
