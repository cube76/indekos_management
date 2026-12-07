# Agent Context — Indekos Management

## Project Layout
- `BE/` — Express 4 + MySQL (`mysql2/promise`) + `web-push` API (`BE/main.js`).
- `FE/` — React 19 + Vite 7 SPA (`FE/src/`). Built artifacts in `FE/dist/` are committed to Git because the production server has low resources.
- `LandingPage/` — Static HTML/CSS marketing page.
- `README.md` — Full human-facing setup, systemd, Nginx, Cloudflare Tunnel, and troubleshooting documentation.

## Production Environment Facts
- **FE:** `https://kos.equali.my.id` → Cloudflare Tunnel → Nginx (`127.0.0.1:8081`) → `/var/www/indekos-vite-app`
- **BE:** `https://kos-api.equali.my.id` → Cloudflare Tunnel → Node/Express (`indekos-be.service`, `trust proxy: 1`, no Nginx in front)
- **FE build command for production:** `VITE_API_BASE_URL=https://kos-api.equali.my.id npm run build --prefix FE`

## Security & Architecture Rules (Do Not Regress)
- **Auth:** `HttpOnly; SameSite=Lax` (`Secure` in prod) JWT cookie (`HS256`) + DB-backed `users.token_version` revocation. Never store tokens or roles in `localStorage`.
- **CSRF & CORS:** All state-changing API calls require `X-Requested-With: XMLHttpRequest` and strict `CORS_ORIGIN` (`credentials: true`).
- **Express 4 safety:** Wrap all async route handlers with `BE/middleware/asyncHandler.js` and always default `req.body || {}` before destructuring.
- **Uploads:** Building logos go through `BE/middleware/upload.js` (`memoryStorage` + magic-byte validation + random filenames + `safeDeleteUpload`). Keep `helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })` so receipt `<canvas>` can render `/uploads/*`.
- **Secrets & PII:** Never commit real passwords, real tenant names, or bank account numbers in code/tests/seeds. Invoice bank transfer text comes from `BE/.env` (`PAYMENT_BANK_DETAILS`) via authenticated `POST /invoices/:roomId`.
- **Push notifications:** Both `superadmin` and `user` roles receive scheduled reminders (joined with `users` to exclude deleted accounts); `POST /notifications/trigger` is `superadmin`-only.
- **PDF & Excel:** Keep `pdfjs-dist` worker bundled locally via Vite `?url` import (no external CDN), and sanitize Excel export cells against formula injection (`=`, `+`, `-`, `@`).
