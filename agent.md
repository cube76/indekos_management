# Deployment Information

## Production Server Details
- **Domain:** `https://kos.equali.my.id`
- **API Domain:** `https://kos-api.equali.my.id`
- **Frontend Nginx Web Root:** `/var/www/indekos-vite-app`

## Required Backend Environment Variables (`BE/.env`)
Before restarting the backend in production, ensure `BE/.env` defines:
```env
NODE_ENV=production
JWT_SECRET=<at-least-32-random-characters>
CORS_ORIGIN=https://kos.equali.my.id
PAYMENT_BANK_DETAILS="Pembayaran dapat dilakukan secara Cash/Transfer ke\nRek ...\nHarap mengirimkan bukti transfer jika melakukan pembayaran dengan metode transfer. Terimakasih"
```
- `NODE_ENV=production` enables `Secure` on the `HttpOnly` auth cookie and disables `/api-docs`.
- `CORS_ORIGIN` must match the exact frontend origin (no trailing slash) so credentialed cookie requests succeed.
- `PAYMENT_BANK_DETAILS` supplies transfer instructions for authenticated invoice generation without exposing bank details in the public frontend bundle.

## Recommended Nginx Security Headers
Add these headers to the Nginx `server` block serving `https://kos.equali.my.id`:
```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://kos-api.equali.my.id; connect-src 'self' https://kos-api.equali.my.id; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self';" always;
```

## How to Deploy Frontend Changes
Since the production server has low resources, the frontend is built locally or on another machine and then pulled onto the server via Git. 
However, simply running `git pull` does not update the live Nginx site. You must copy the new build files to the Nginx root directory.

### Deployment Steps on Production Server:
1. Navigate to the project directory.
2. Run `git pull` to fetch the updated code and `FE/dist` folder.
3. Install any updated backend packages and restart the backend service:
   ```bash
   cd BE && npm install --omit=dev
   ```
4. Clean the Nginx directory and copy the new build files:
   ```bash
   sudo rm -rf /var/www/indekos-vite-app/*
   sudo cp -r FE/dist/* /var/www/indekos-vite-app/
   ```

## Troubleshooting
- **Cloudflare 530 Error (Error 1033):** This means the `cloudflared` (Cloudflare Tunnel) service has stopped or disconnected on the origin server. Restart the `cloudflared` service (e.g., `sudo systemctl restart cloudflared`) to fix it.
- **Old code/files still showing after pull:** Usually means the browser has cached the old `index.html` (requires a hard refresh), or the `FE/dist` folder was not copied to `/var/www/indekos-vite-app/` after the `git pull`.
- **Login succeeds but immediately redirects back to `/login`:** Verify `NODE_ENV=production` (when served over HTTPS) and `CORS_ORIGIN=https://kos.equali.my.id` are set in `BE/.env` with no trailing slash.
