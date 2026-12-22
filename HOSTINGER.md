# Hostinger VPS deployment

Use Node.js 24, Nginx, and a non-root SSH deploy account. Point the frontend
and API DNS records at the VPS and configure HTTPS for both. Serve the
frontend from `/var/www/rashi-crm` with a fallback to `index.html`. Proxy
the API origin to `http://127.0.0.1:4000`.

1. Create `/opt/rashi-crm/backend` and `/var/www/rashi-crm` with write access
   for the deploy account. Extract the first backend artifact into the backend
   directory and run `npm ci --omit=dev` there.
2. Add a private `/opt/rashi-crm/backend/.env` with `MONGODB_URI`,
   `JWT_SECRET`, `NODE_ENV=production`, `PORT=4000`, and the exact HTTPS
   `PUBLIC_ORIGIN` (API) and `FRONTEND_ORIGIN` (UI). Allow the VPS outbound
   IP in Atlas Network Access. Keep the Atlas URI and JWT secret on the VPS.
3. If the Atlas database is new, run `npm run bootstrap -- --atlas` from the
   backend directory over SSH.
4. Create a `rashi-crm.service` systemd service that runs Node as a non-root
   user with `WorkingDirectory=/opt/rashi-crm/backend` and
   `ExecStart=/usr/bin/node /opt/rashi-crm/backend/start.mjs`. Adjust the
   Node path to match the VPS installation. Enable and start the service.
   Give the deploy user passwordless sudo for restarting this service only.
5. In both GitHub repos, configure the `production` environment with
   `VPS_HOST` and `VPS_USER` variables plus the `VPS_SSH_KEY` and
   `VPS_KNOWN_HOSTS` secrets. Verify the VPS SSH host key before saving it.
   Set the frontend's `VITE_API_URL` as a repository Actions variable so the
   build job can read it.
6. Set the repository Actions variable `VPS_DEPLOY_ENABLED=true` in each
   repo to enable the deployment job on pushes to `main`. Run both workflows
   manually for the first managed deployment. Confirm the API's
   `/health/ready` endpoint and sign in through the deployed frontend.

## Local Docker and PowerShell

For a local browser preview, use the private backend `.env` and publish port
4001. The backend accepts the local frontend origin configured there.

```powershell
Set-Location C:\Users\datta.000\Desktop\CRM\backend
docker build -t rashi-crm-backend .
docker run -d --name rashi-crm-local --env-file .env -e NODE_ENV=development -e CONTAINER_NETWORK=1 -p 127.0.0.1:4001:4000 rashi-crm-backend
```

Run the frontend with `VITE_API_URL=http://localhost:4001`. The frontend
origin in backend `.env` must match the browser address exactly.
