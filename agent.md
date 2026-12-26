# Agent Context — Indekos Management

## Project Layout
- `BE/` — Express 4 + MySQL (`mysql2/promise`) + `web-push` + Telegram Bot API (`BE/main.js`).
- `FE/` — React 19 + Vite 7 SPA (`FE/src/`). Built artifacts in `FE/dist/` are committed to Git because the production server has low resources — always rebuild `FE/dist/` with the production command before committing FE changes.
- `LandingPage/` — Static HTML/CSS marketing page (WebP assets in `LandingPage/assets/`; raw photos in `LandingPage/image/` are gitignored).
- `README.md` — Full human-facing setup, systemd, Nginx, Cloudflare Tunnel, and troubleshooting documentation.
- Active git branch: `2.0`.

## Production Environment & Build Commands
- **Landing Page:** `https://equali.my.id` → Cloudflare Tunnel → Nginx (`127.0.0.1:8082`) → `/var/www/indekos-landing`
- **FE:** `https://kos.equali.my.id` → Cloudflare Tunnel → Nginx (`127.0.0.1:8081`) → `/var/www/indekos-vite-app`
- **BE:** `https://kos-api.equali.my.id` → Cloudflare Tunnel → Node/Express (`indekos-be.service`, `trust proxy: 1`, no Nginx in front)
- **FE production build:** `VITE_API_BASE_URL=https://kos-api.equali.my.id npm run build --prefix FE`

## Local Development & Verification
- **Backend:** Create gitignored `BE/.env` from `BE/.env.example` (uses local MySQL/MariaDB or SSH tunnel to DB), then run `npm run dev --prefix BE` (port `3000`). `BE/database.js` (`initDB()`) creates tables, runs idempotent migrations, and seeds the first `superadmin` automatically on startup.
- **Frontend:** `VITE_API_BASE_URL=http://localhost:3000 npm run dev --prefix FE` (port `5173`, matches default `CORS_ORIGIN=http://localhost:5173`).
- **Linting:** Run `cd FE && npx eslint <changed files>` (some older files have pre-existing lint errors, so keep all new/edited files lint-clean).

## Roles & Permissions (RBAC)
Two roles exist in `users.role`:
- `superadmin` ("Super Admin"): Full access, including `/admin` (`AdminPanel`: create/edit/delete rooms, buildings, users, reset passwords, trigger notifications).
- `user` ("User Admin"): Day-to-day operations (`/dashboard`, `/room/:id`, `/payments`) plus dedicated `/rooms` (`ManageRooms`) — can **only** edit room `price` via `PATCH /rooms/:id/price` (strictly rejects any other field with `403`); cannot access `/admin` or call `POST/PUT/DELETE /rooms`, `POST/PUT/DELETE /buildings`, `/auth/register`, `/auth/users*`, or `POST /notifications/trigger`.
- `requireRole` in `BE/middleware/auth.js` accepts a single role string or an array of roles.

## Domain & Frontend Conventions
- **Timezone:** `Asia/Jakarta` everywhere (`BE` `TZ` env + `FE` `Intl.DateTimeFormat`).
- **Currency & Prices:** Whole integers (`INT`, IDR, no decimals). Use `formatCurrency` / `formatInputPrice` in `FE/src/utils/format.js`; validate prices server-side as non-negative integers (`<= 2147483647`).
- **Room & Tenant Lifecycle:** Room uniqueness is composite `(building_id, room_number)`. Assigning a tenant (`POST /rooms/:id/tenant`) rejects move-in dates overlapping `moved_out_at` / previous payments, auto-records the first month's payment, and sets `tenant_start_payment_id` to scope active due-date calculations (`BE/utils/date.js`).
- **Bilingual i18n:** All user-facing UI text and alerts must exist in both `id` and `en` in `FE/src/utils/translations.js` via `useLanguage()`.
- **Room Listing UI:** Both `Dashboard` and `ManageRooms` separate rooms into building tabs and sort room numbers with numeric-aware `localeCompare`.

## Security & Architecture Rules (Do Not Regress)
- **Auth:** `HttpOnly; SameSite=Lax` (`Secure` in prod) JWT cookie (`HS256`) + DB-backed `users.token_version` revocation. Never store tokens or roles in `localStorage`.
- **CSRF & CORS:** All state-changing API calls require `X-Requested-With: XMLHttpRequest` and strict `CORS_ORIGIN` (`credentials: true`).
- **Express 4 safety:** Wrap all async route handlers with `BE/middleware/asyncHandler.js` and always default `req.body || {}` before destructuring.
- **Uploads:** Building logos go through `BE/middleware/upload.js` (`memoryStorage` + magic-byte validation + random filenames + `safeDeleteUpload`). Keep `helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })` so receipt `<canvas>` can render `/uploads/*`.
- **Secrets & PII:** Never commit real passwords, real tenant names, or bank account numbers in code/tests/seeds. Invoice bank transfer text comes from `BE/.env` (`PAYMENT_BANK_DETAILS`) via authenticated `POST /invoices/:roomId`.
- **Notifications:** Scheduled daily at `07:00` (`BE/cron/reminders.js`) via both Web Push (`superadmin` + `user`, joined with `users` to exclude deleted accounts) and Telegram Bot (`BE/services/telegram.js`, Bahasa Indonesia, when `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_IDS` are set). `POST /notifications/trigger` is `superadmin`-only.
- **Crawler Blocking:** Keep `robots.txt` disallow rules and `X-Robots-Tag: noindex, nofollow, noai, noimageai` on private FE/BE subdomains.
- **PDF & Excel:** Keep `pdfjs-dist` worker bundled locally via Vite `?url` import (no external CDN), and sanitize Excel export cells against formula injection (`=`, `+`, `-`, `@`).

## Post-Push Response Rule
Whenever the user asks to **commit and push**, always include a ready-to-run **"To apply on your production server"** bash snippet at the end of the reply, tailored to whichever parts changed (starting from the project root):
- **Always start with:** `git pull`
- **If `BE/` changed:** add `npm install --omit=dev --prefix BE` (only when `BE/package*.json` changed) and `sudo systemctl restart indekos-be`
- **If `FE/` changed** (rebuild `FE/dist` locally before committing): add
  ```bash
  sudo rm -rf /var/www/indekos-vite-app/*
  sudo cp -r FE/dist/* /var/www/indekos-vite-app/
  sudo chown -R www-data:www-data /var/www/indekos-vite-app
  ```
- **If `LandingPage/` changed:** add
  ```bash
  sudo rm -rf /var/www/indekos-landing/*
  sudo cp -r LandingPage/index.html LandingPage/style.css LandingPage/script.js LandingPage/logo.jpg LandingPage/favicon* LandingPage/apple-touch-icon.png LandingPage/robots.txt LandingPage/sitemap.xml LandingPage/assets /var/www/indekos-landing/
  sudo chown -R www-data:www-data /var/www/indekos-landing
  ```
