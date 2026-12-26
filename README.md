# Indekos Management System

Web application for managing boarding house (*indekos*) buildings, rooms, tenants, monthly payments, receipts/invoices, and Web Push payment reminders.

- **Frontend (`FE/`):** React + Vite + React Router (`https://kos.equali.my.id`)
- **Backend (`BE/`):** Node.js + Express + MySQL + Web Push (`https://kos-api.equali.my.id`)
- **Landing Page (`LandingPage/`):** Static Bahasa Indonesia marketing site (`https://equali.my.id`)

---

## 1. Production Architecture

- **Landing Page:** `https://equali.my.id` → Cloudflare Tunnel (`cloudflared`) → Nginx (`127.0.0.1:8082`) → `/var/www/indekos-landing`
- **Frontend:** `https://kos.equali.my.id` → Cloudflare Tunnel (`cloudflared`) → Nginx (`127.0.0.1:8081`) → `/var/www/indekos-vite-app`
- **Backend API:** `https://kos-api.equali.my.id` → Cloudflare Tunnel (`cloudflared`) → Node/Express (`localhost:<PORT>`) directly (no Nginx in between to avoid double-proxy IP/rate-limit issues and save RAM)
- **Database:** MySQL / MariaDB (`mysql.service` or `mariadb.service`)
- **Auto-Start:** Managed via Linux `systemd` (`indekos-be.service`, `nginx`, `cloudflared`, `mysql`)

---

## 2. Environment Variables

### Backend (`BE/.env` — gitignored, stored on server)
Use `BE/.env.example` as a template. Production requires:

```env
NODE_ENV=production
PORT=3000
TZ=Asia/Jakarta

DB_HOST=localhost
DB_PORT=3306
DB_USER=<db-user>
DB_PASSWORD=<strong-db-password>
DB_NAME=residence_db

# Generate with: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
# Changing JWT_SECRET does NOT affect existing DB users/passwords; it only signs out active sessions once.
JWT_SECRET=<at-least-32-random-characters>

# Used only on initial bootstrap when zero superadmin users exist in MySQL
SUPER_ADMIN_USERNAME=admin
SUPER_ADMIN_PASSWORD=<strong-admin-password>

# Production frontend origin ONLY (no trailing slash; do not include localhost in production)
CORS_ORIGIN=https://kos.equali.my.id

# Transfer instructions printed on generated invoice PDFs (authenticated only; use \n for line breaks)
PAYMENT_BANK_DETAILS="Pembayaran dapat dilakukan secara Cash/Transfer ke\nRek ...\nHarap mengirimkan bukti transfer jika melakukan pembayaran dengan metode transfer. Terimakasih"

# Web Push VAPID keys (keep existing keys or generate via: npx web-push generate-vapid-keys)
VAPID_EMAIL=mailto:your-email@example.com
VAPID_PUBLIC_KEY=<your-vapid-public-key>
VAPID_PRIVATE_KEY=<your-vapid-private-key>

# Telegram Bot notifications (optional — runs alongside Web Push)
# Create bot via @BotFather; comma-separate one or more personal/group chat IDs
TELEGRAM_BOT_TOKEN=<your-telegram-bot-token>
TELEGRAM_CHAT_IDS=<chat-id-1>,<chat-id-2>
```

- `NODE_ENV=production` enables `Secure` on the `HttpOnly` auth cookie and disables `/api-docs`.
- `CORS_ORIGIN` must match the exact frontend origin (`https://kos.equali.my.id`) for credentialed cookie requests.
- `PAYMENT_BANK_DETAILS` is returned only inside authenticated `POST /invoices/:roomId` responses so bank account details are never bundled into public frontend JS.

### Frontend (Build-Time Only — No `FE/.env` Needed on Production Server)
Vite embeds `VITE_*` variables into `FE/dist` when `npm run build` runs:
- **`VITE_API_BASE_URL`** (required at build/dev time):
  - Production build: `https://kos-api.equali.my.id`
  - Local dev: `http://localhost:3000`
- **`VITE_VAPID_PUBLIC_KEY`** (optional — frontend automatically falls back to `GET /notifications/vapid-key`).
- **`PORT`** (optional, local `npm run dev` only — defaults to `5173`).
- Never place secrets in `FE/.env`.

---

## 3. Initial Server Setup — Backend (`systemd` Service)

Using `systemd` avoids extra RAM overhead (compared to PM2) and automatically restarts the API on crash or reboot.

1. From the project root, install production dependencies:
   ```bash
   npm install --omit=dev --prefix BE
   ```
2. Check your exact Linux username, `BE` directory path, and `node` binary path:
   ```bash
   whoami
   cd BE && pwd
   which node
   ```
3. Create `/etc/systemd/system/indekos-be.service`:
   ```bash
   sudo nano /etc/systemd/system/indekos-be.service
   ```
   Paste (replacing `<your-user>`, `/usr/bin/node`, and `/path/to/indekos_management/BE` with the outputs from step 2):
   ```ini
   [Unit]
   Description=Indekos Management Backend API
   After=network.target mysql.service

   [Service]
   Type=simple
   User=<your-user>
   WorkingDirectory=/path/to/indekos_management/BE
   ExecStart=/usr/bin/node main.js
   Restart=always
   RestartSec=5
   Environment=NODE_ENV=production

   [Install]
   WantedBy=multi-user.target
   ```
   - `PORT` is read automatically from `BE/.env`.
   - Ensure `<your-user>` has write permission to `BE/public/uploads` (for building logo uploads).
4. Enable and start the service:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now indekos-be
   sudo systemctl status indekos-be
   ```
5. Management commands:
   ```bash
   sudo journalctl -u indekos-be -f       # live logs
   sudo systemctl restart indekos-be      # restart after code or .env changes
   ```

---

## 4. Initial Server Setup — Frontend (Nginx)

Because `FE/dist` is a folder of static files, Nginx serves it locally to Cloudflare Tunnel and handles React Router SPA routing.

1. Install Nginx (if not already installed):
   ```bash
   sudo apt update && sudo apt install -y nginx
   ```
2. Create the web root and copy `FE/dist` (from the **project root**):
   ```bash
   sudo mkdir -p /var/www/indekos-vite-app
   sudo rm -rf /var/www/indekos-vite-app/*
   sudo cp -r FE/dist/* /var/www/indekos-vite-app/
   sudo chown -R www-data:www-data /var/www/indekos-vite-app
   ```
3. Verify a dedicated local port (e.g., `8081`) is free:
   ```bash
   sudo ss -tlnp | grep 8081
   ```
4. Create `/etc/nginx/sites-available/indekos`:
   ```bash
   sudo nano /etc/nginx/sites-available/indekos
   ```
   Paste:
   ```nginx
   server {
       listen 127.0.0.1:8081;
       server_name kos.equali.my.id;

       root /var/www/indekos-vite-app;
       index index.html;

       # Security headers (omit if already configured in Cloudflare Transform Rules to avoid duplicates)
       add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
       add_header X-Frame-Options "DENY" always;
       add_header X-Content-Type-Options "nosniff" always;
       add_header Referrer-Policy "strict-origin-when-cross-origin" always;
       add_header Content-Security-Policy "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://kos-api.equali.my.id; connect-src 'self' https://kos-api.equali.my.id; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self';" always;

       # Never cache index.html or Service Worker so new deploys load immediately
       location ~* ^/(index\.html|sw\.js)$ {
           add_header Cache-Control "no-cache, no-store, must-revalidate" always;
       }

       # Serve ES module workers (.mjs) with JavaScript MIME type (required by pdf.js)
       location ~* \.mjs$ {
           types { application/javascript mjs; }
           default_type application/javascript;
           expires 1y;
           add_header Cache-Control "public, immutable";
           add_header X-Content-Type-Options "nosniff" always;
       }

       # Long-term cache for content-hashed Vite assets
       location /assets/ {
           expires 1y;
           add_header Cache-Control "public, immutable";
       }

       # React Router SPA fallback
       location / {
           try_files $uri $uri/ /index.html;
       }
   }
   ```
   - Binding to `127.0.0.1:8081` keeps the site reachable only via Cloudflare Tunnel.
5. Enable, test, and reload Nginx:
   ```bash
   sudo ln -sf /etc/nginx/sites-available/indekos /etc/nginx/sites-enabled/indekos
   sudo nginx -t
   sudo systemctl enable --now nginx
   sudo systemctl reload nginx
   ```
6. Test locally:
   ```bash
   curl -I http://127.0.0.1:8081
   ```

### Landing Page (`https://equali.my.id` — Nginx on `127.0.0.1:8082`)

The static landing page uses pre-optimized WebP images in `LandingPage/assets/` (do not copy raw source photos from `LandingPage/image/`).

1. Create the web root and copy only the web files (from the **project root**):
   ```bash
   sudo mkdir -p /var/www/indekos-landing
   sudo rm -rf /var/www/indekos-landing/*
   sudo cp -r LandingPage/index.html LandingPage/style.css LandingPage/script.js LandingPage/logo.jpg LandingPage/favicon* LandingPage/apple-touch-icon.png LandingPage/robots.txt LandingPage/sitemap.xml LandingPage/assets /var/www/indekos-landing/
   sudo chown -R www-data:www-data /var/www/indekos-landing
   ```
2. Verify port `8082` is free:
   ```bash
   sudo ss -tlnp | grep 8082
   ```
3. Create `/etc/nginx/sites-available/indekos-landing`:
   ```bash
   sudo nano /etc/nginx/sites-available/indekos-landing
   ```
   Paste:
   ```nginx
   server {
       listen 127.0.0.1:8082;
       server_name www.equali.my.id;
       return 301 https://equali.my.id$request_uri;
   }

   server {
       listen 127.0.0.1:8082 default_server;
       server_name equali.my.id;

       root /var/www/indekos-landing;
       index index.html;

       gzip on;
       gzip_types text/plain text/css application/javascript application/xml image/svg+xml;

       # Security headers (allows Google Fonts used by the landing page)
       add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
       add_header X-Frame-Options "DENY" always;
       add_header X-Content-Type-Options "nosniff" always;
       add_header Referrer-Policy "strict-origin-when-cross-origin" always;
       add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self';" always;

       # Keep HTML and SEO files fresh on updates
       location ~* ^/(index\.html|robots\.txt|sitemap\.xml)$ {
           add_header Cache-Control "no-cache, must-revalidate" always;
       }

       # Cache optimized WebP/OG images for fast repeat visits
       location /assets/ {
           expires 30d;
           add_header Cache-Control "public, max-age=2592000";
       }

       location / {
           try_files $uri $uri/ =404;
       }
   }
   ```
4. Enable, test, and reload Nginx:
   ```bash
   sudo ln -sf /etc/nginx/sites-available/indekos-landing /etc/nginx/sites-enabled/indekos-landing
   sudo nginx -t
   sudo systemctl reload nginx
   curl -I http://127.0.0.1:8082
   ```

---

## 5. Cloudflare Tunnel & Boot Auto-Start Verification

1. In **Cloudflare Zero Trust → Networks → Tunnels → Public Hostname**, configure:
   - `equali.my.id` → `HTTP` → `localhost:8082`
   - `www.equali.my.id` → `HTTP` → `localhost:8082` *(optional — redirects 301 to `https://equali.my.id`)*
   - `kos.equali.my.id` → `HTTP` → `localhost:8081`
   - `kos-api.equali.my.id` → `HTTP` → `localhost:<PORT from BE/.env>`
2. Block direct external access to `<BE PORT>` in your firewall (`ufw`) so all API traffic goes through Cloudflare Tunnel.
3. Verify all services auto-start on server reboot:
   ```bash
   sudo systemctl enable --now nginx indekos-be cloudflared mysql
   systemctl is-enabled nginx indekos-be cloudflared mysql
   ```
   *(Use `mariadb` instead of `mysql` if running MariaDB.)*

### Telegram Bot Notifications Setup (Optional)
Telegram payment reminders run automatically alongside Web Push every day at `07:00` (`TZ`) and whenever a superadmin clicks **Admin Panel → Test Notifications**:

1. Open Telegram, message **`@BotFather`**, send `/newbot`, and copy the bot token (`TELEGRAM_BOT_TOKEN`).
2. Start a chat with your new bot (press **Start**), or add the bot to a Telegram group.
3. Get the chat ID by opening `https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates` in your browser (or running `curl`) after sending a message to the bot/group, and find `"chat":{"id":...}` (group IDs start with `-`).
4. Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_IDS` (comma-separated if multiple recipients) to `BE/.env` on the server, then restart the backend:
   ```bash
   sudo systemctl restart indekos-be
   ```
5. Click **Admin Panel → Test Notifications** to verify delivery.

---

## 6. Routine Deployment Workflow (Updates)

Since the production server has low resources, build `FE/dist` locally, push to Git, then pull on the server.

### On Local Machine (when FE changed)
```bash
VITE_API_BASE_URL=https://kos-api.equali.my.id npm run build --prefix FE
git add FE/dist
git commit -m "Build updated frontend"
git push
```

### On Production Server (from the project root)
```bash
git pull
npm install --omit=dev --prefix BE
sudo systemctl restart indekos-be
sudo rm -rf /var/www/indekos-vite-app/*
sudo cp -r FE/dist/* /var/www/indekos-vite-app/
sudo chown -R www-data:www-data /var/www/indekos-vite-app
```

### When Landing Page Changed (on Production Server)
```bash
git pull
sudo rm -rf /var/www/indekos-landing/*
sudo cp -r LandingPage/index.html LandingPage/style.css LandingPage/script.js LandingPage/logo.jpg LandingPage/favicon* LandingPage/apple-touch-icon.png LandingPage/robots.txt LandingPage/sitemap.xml LandingPage/assets /var/www/indekos-landing/
sudo chown -R www-data:www-data /var/www/indekos-landing
```

---

## 7. Security Implementation Summary

- **Authentication & Session Revocation:** `HttpOnly; SameSite=Lax` (`Secure` in production) JWT cookie (`HS256`) with `POST /auth/logout` and DB-backed `users.token_version` immediate revocation on logout, password reset, or user deletion. No `localStorage` token/role storage.
- **CSRF & CORS:** Strict `CORS_ORIGIN` allowlist (`credentials: true`) + `X-Requested-With: XMLHttpRequest` header enforcement on state-changing requests.
- **Rate Limiting & Headers:** Global API limiter + strict login limiter (`10` failed attempts / `15` min), `helmet` (`crossOriginResourcePolicy: 'cross-origin'` for canvas logos), `trust proxy: 1`, `x-powered-by` disabled, and `/api-docs` disabled in production.
- **Crash & Input Hardening:** Express 4 `asyncHandler` + centralized error handler, strict type/range/date validation, bounded pagination (`1..1000`), transactional tenant assignment & room deletion, and `room_id`-scoped invoice deduplication.
- **File Uploads:** Anchored image extensions, exact MIME allowlist, in-memory magic-byte verification (JPEG/PNG/GIF/WebP), random filenames, path-traversal-safe deletion, and orphan cleanup on DB errors.
- **Frontend Hardening:** Server-verified `AuthContext` with `superadmin` guard on `/admin`, locally bundled `pdf.worker.min.mjs` (no `unpkg.com`), Excel formula injection sanitization + paginated export, env-backed bank details, and guarded Service Worker push parsing.
- **Account Hygiene:** If restoring an older DB backup that used a previously committed default password, reset it immediately via **Admin Panel → Users → Reset Password**.

---

## 8. Troubleshooting

- **`status=217/USER` on `indekos-be.service`:** The `User=` in `/etc/systemd/system/indekos-be.service` does not exist. Run `whoami`, update `User=`, then run `sudo systemctl daemon-reload && sudo systemctl restart indekos-be`.
- **`status=200/CHDIR` on `indekos-be.service`:** `WorkingDirectory=` does not exist or is inaccessible to `User=`. Run `pwd` inside `BE/`, update `WorkingDirectory=`, then `sudo systemctl daemon-reload && sudo systemctl restart indekos-be`.
- **`cp: cannot stat 'FE/dist/*'`:** Ensure you are in the project root (`cd ..` if still inside `BE/`) and that `FE/dist` was pulled.
- **`cp: target '/var/www/indekos-vite-app/': No such file or directory`:** Run `sudo mkdir -p /var/www/indekos-vite-app` before copying.
- **Cloudflare 530 (Error 1033):** `cloudflared` stopped or disconnected. Run `sudo systemctl restart cloudflared`.
- **Old frontend still showing after pull:** Hard-refresh (`Ctrl+Shift+R` / `Cmd+Shift+R`) and verify `FE/dist/*` was copied to `/var/www/indekos-vite-app/`.
- **Login succeeds but immediately redirects back to `/login`:** Verify `NODE_ENV=production` and `CORS_ORIGIN=https://kos.equali.my.id` (no trailing slash) in `BE/.env`, then restart `indekos-be`.
