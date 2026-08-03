# Deployment Information

## Production Server Details
- **Domain:** `https://kos.equali.my.id`
- **Frontend Nginx Web Root:** `/var/www/indekos-vite-app`

## How to Deploy Frontend Changes
Since the production server has low resources, the frontend is built locally or on another machine and then pulled onto the server via Git. 
However, simply running `git pull` does not update the live Nginx site. You must copy the new build files to the Nginx root directory.

### Deployment Steps on Production Server:
1. Navigate to the project directory.
2. Run `git pull` to fetch the updated code and `FE/dist` folder.
3. Clean the Nginx directory and copy the new build files:
   ```bash
   sudo rm -rf /var/www/indekos-vite-app/*
   sudo cp -r FE/dist/* /var/www/indekos-vite-app/
   ```

## Troubleshooting
- **Cloudflare 530 Error (Error 1033):** This means the `cloudflared` (Cloudflare Tunnel) service has stopped or disconnected on the origin server. Restart the `cloudflared` service (e.g., `sudo systemctl restart cloudflared`) to fix it.
- **Old code/files still showing after pull:** Usually means the browser has cached the old `index.html` (requires a hard refresh), or the `FE/dist` folder was not copied to `/var/www/indekos-vite-app/` after the `git pull`.
