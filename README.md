# Rashi Fashion Group CRM

The repository has two deployable folders. The backend is a Node 24 Express API backed by MongoDB. The frontend is a React static build. Each folder has its own package.json and package-lock.json. Start all command examples in the repository root in PowerShell.

## Development

Install Node 24 LTS and npm. Keep the two services on the same hostname during local testing.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix backend ci
npm.cmd --prefix backend run bootstrap
npm.cmd --prefix backend start
```

Bootstrap is for a new local database only. It prompts for the private owner details in a terminal, creates username admin and shows a generated password once. Existing databases with an owner skip this step. Never run local tests on production data. The API requires MONGODB_URI and stops if the configured MongoDB is unreachable. Only isolated test fixtures start temporary MongoDB instances. The first local run may download the database binary.

In terminal two run `npm.cmd --prefix frontend run dev` and open http://localhost:5173. The API listens on http://localhost:4000. Allow only the frontend origin used in the browser. Keep http://localhost:5173 and http://127.0.0.1:5173 distinct.

## GitHub push

Use the repository root. The initial commit is local. Confirm that the email is verified under the intended GitHub account if you want attribution in GitHub.

```powershell
gh auth status
gh auth switch --hostname github.com --user ishwaribhoyar
gh auth setup-git
git log -1 --format="%h %an <%ae> %s"
git status --short
gh repo create ishwaribhoyar/rashi-textile-crm --private --source=. --remote=origin --push
```

Run the create command once for a new private repository. If the destination is an existing empty repository, use these commands instead.

```powershell
git remote add origin https://github.com/ishwaribhoyar/rashi-textile-crm.git
git push -u origin main
```

For later updates use `git push origin main`. Inspect an existing remote with `git remote -v`. Never force-push over existing history.

## MongoDB Atlas and private owner setup

1. Create a dedicated Atlas project and cluster near the API region. Configure backups before live use. Create a database user with readWrite limited to rashi_crm. Use a strong unique database password. The nine-character CRM user rule does not apply to the database or JWT keys.
2. Temporarily authorize your current public IP in Atlas Network Access. Use Connect → Drivers → Node.js. Take the cluster hostname from Atlas, replace the placeholders and percent-encode reserved characters in the credentials. Put the database name before the query string. Example format below.

```text
mongodb+srv://USER:ENCODED_PASSWORD@YOUR_CLUSTER/rashi_crm?retryWrites=true&w=majority
```

3. In a private terminal create backend/.env from backend/.env.example only if it does not already exist. Set MONGODB_URI there temporarily. Keep production secrets out of Git and out of the frontend. Run `npm.cmd --prefix backend run bootstrap -- --atlas` once for a new cluster. This refuses to fall back to localhost if the Atlas SRV setting is missing. Enter the owner name, ten-digit registered mobile and optional email. Save the one-time output privately. Remove the production URI from the local file after this step so development cannot write to the live database.
4. When the API service exists, get its outbound CIDR ranges in Render → Connect → Outbound. Add all those ranges to the Atlas IP access list. Remove your temporary development IP when done. Do not allow the entire Internet. The first deployment may fail until this step is complete. Redeploy after allowlisting.

[Atlas database users](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/) · [Atlas access list](https://www.mongodb.com/docs/atlas/security-add-ip-address-to-list/) · [Render outbound ranges](https://render.com/docs/outbound-ip-addresses)

## Render deployment

Connect the private GitHub repo to Render and grant it access to this repo only. Create two services on main. The folder setting is Root Directory. Both deployments can use the same repository.

| Setting | Frontend | Backend |
|---|---|---|
| Service | Static Site | Web Service, Node |
| Root Directory | frontend | backend |
| Build Command | npm ci --include=dev && npm run build | npm ci --omit=dev |
| Publish Directory | dist | — |
| Start Command | — | npm start |

Create the static site first to obtain its real HTTPS origin. Keep it private from users until VITE_API_URL is set and it has been rebuilt. Render assigns service URLs. Always use the actual URLs rather than assuming a hostname.

### Backend only

Set these variables in the backend service's Environment screen. Deployment uses one API instance. Change notifications, throttling and assignment queues live in memory. Multiple replicas need shared coordination first.

| Key | Value |
|---|---|
| NODE_VERSION | 24 |
| NODE_ENV | production |
| CONTAINER_NETWORK | 1 |
| MONGODB_URI | Atlas SRV connection including /rashi_crm |
| JWT_SECRET | Fresh random secret of at least 48 characters |
| FRONTEND_ORIGIN | Exact HTTPS static site origin without a path or trailing slash |
| PUBLIC_ORIGIN | Exact HTTPS API origin. Omit for the Render default URL, which uses RENDER_EXTERNAL_URL automatically |
| CROSS_SITE_COOKIE | true for unrelated sites such as separate onrender.com services. false for HTTPS sibling subdomains of the same registered domain |

Generate JWT_SECRET privately with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`. Keep it stable across redeploys. Render supplies PORT. Leave TEST_DB and QA_UI unset.

### Frontend only

Set NODE_VERSION to 24 and VITE_API_URL to the exact backend URL, e.g. https://api.example.com. Do not append /api. Rebuild the frontend after any change. All VITE_ values are visible in the browser. No MongoDB password or JWT secret belongs there.

Prefer https://crm.example.com and https://api.example.com under the same registered domain. If using separate sites, the API supports Secure, HttpOnly, SameSite=None, Partitioned cookies. Cross-site cookies can be blocked by browser policy. Test on the actual devices. Keep origin allowlists exact and update both settings on domain changes.

### Deployment check

Open /health/live and /health/ready on the backend. Set the Render health check to /health/ready. Readiness returns 503 when the database or production owner is unavailable. The backend root intentionally has no HTML page. In the frontend check login, reload, logout and access control. Browser requests use the resource paths in src/routes/endpoints.js under /api with JSON and credentials. POST /api remains available for legacy clients. An HTTP 204 response to an allowed OPTIONS preflight is expected. The API is the only database client.

Use an always-on plan for live traffic. Free service spin-down and cold starts are incompatible with a guaranteed five-second target. Complete the target-environment browser load test before public launch.

[Render service folders](https://render.com/docs/monorepo-support) · [Render environment](https://render.com/docs/environment-variables) · [Render free limits](https://render.com/docs/free) · [Vite variables](https://vite.dev/guide/env-and-mode)

## Temporary ngrok showcase

Use a clean development terminal with no production environment. The preview is isolated from live users. Demo writes disappear at expiry. Only share the full private link with trusted testers. Everyone with this link can enter all three sample roles.

Terminal one, if the existing preview has expired, run the following. Setting VITE_API_URL to a slash forces this build to use the preview gateway on the same origin.

```powershell
$env:VITE_API_URL='/'
npm.cmd --prefix frontend run build
Remove-Item Env:VITE_API_URL
npm.cmd --prefix backend run showcase
```

Copy the printed local link, including the # and private key. Keep the process running. In terminal two, install ngrok if necessary and configure your private token once.

```powershell
ngrok config add-authtoken YOUR_NGROK_TOKEN
powershell.exe -NoProfile -File .\backend\tests\showcase-tunnel.ps1
```

The helper checks the isolated preview listener, runs `ngrok http http://127.0.0.1:5191 --inspect=false` and registers its HTTPS origin with the local preview. Running a bare tunnel without registering the origin returns 403. Append the same # and key from terminal one to the displayed HTTPS /share URL. Keep both terminals open. Stop the tunnel with Ctrl+C. The demo expires after two hours. Never expose MongoDB or the benchmark lab to ngrok.

[ngrok setup](https://ngrok.com/docs/start) · [GitHub CLI](https://cli.github.com/manual/gh_repo_create)

## Verification

Install Python, OpenSSL, Playwright and Chromium for QA. Keep tests on a dedicated machine without production secrets.

```powershell
python -m pip install -r backend/tests/requirements.txt
python -m playwright install chromium
npm.cmd --prefix backend run test:all
```

Tests use isolated MongoDB instances. The split suite builds the frontend against a second API origin and exercises all three roles. The HTTPS test uses local test certificates and separate test domains. Only the Google Forms signature check fetches the original questionnaires. It submits no answers. See tests/BROWSERS.md for the separate load test and worker setup.

## Password recovery

All roles can change their password from their account using the current password.
For forgotten passwords, verify the person privately. Admins use Endusers → Reset access for their own branch. Superadmins use Manage Admins → Remove / Manage → Reset access for an Admin. Enter your own current password and privately share the recovery key. The staff member enters their username and key on Forgot password, verifies the ID and chooses a new nine-character password.

For the Superadmin, the trusted server operator runs `node recover-owner.mjs --atlas` from the backend directory in a private interactive terminal connected to the correct Atlas database. For a local database omit --atlas. Keys expire after 15 minutes. Issuing another key invalidates the previous one. A successful reset invalidates existing sessions.
