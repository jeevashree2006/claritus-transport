# Deploy Claritas Transport on Railway

Railway project: **claritas-transport** with 3 services:
- **MySQL**: the database
- **api**: the `server/` folder (Express API + AI agent + WhatsApp webhook)
- **web**: the `client/` folder (React website)

Jeeva runs the commands in PowerShell, on the laptop where `railway whoami` works.

---

## Step 1: Get the latest code
```powershell
cd <your claritus-transport folder>
git checkout shipani
git pull origin shipani
```

## Step 2: Create the project and the database
```powershell
railway init
```
Name it `claritas-transport`, then:
```powershell
railway add --database mysql
railway add --service api
railway add --service web
```

## Step 3: API variables (done on the Hp laptop, in the Railway website)
1. Open **railway.com → claritas-transport → api → Variables → Raw Editor**.
2. Paste the contents of the prepared variables file (it holds the secrets; it stays on the Hp laptop, never in WhatsApp or git). Click **Update Variables**.
3. `AGENT_WORKER=off` keeps the AI agent **off** on Railway until we switch WhatsApp over (Step 9). Otherwise Railway and the laptop would both message transporters.

## Step 4: API settings (Railway website → api → Settings)
- **Deploy → Pre-deploy command:** `npm run db:migrate`
- **Deploy → Start command:** `npm start`
- **Replicas:** 1
- **Networking → Generate Domain** (port 5000 if asked). Note the address, e.g. `api-production-xxxx.up.railway.app`.

## Step 5: Deploy the API
```powershell
cd server
railway up --service api --detach
cd ..
```
Watch **api → Deployments → View logs** until you see the server listening.
Check: open `https://<api-domain>/api/health` in the browser.

## Step 6: Database contents (choose ONE)
**A. Fresh start** (admin users and master data only):
```powershell
railway ssh --service api
```
Then, inside:
```
npm run db:seed
exit
```

**B. Copy the Hp laptop's data**
1. Railway website: **MySQL → Settings → Networking → enable TCP proxy**, then **MySQL → Variables**: note `MYSQL_PUBLIC_URL` (host, port and password).
2. On the Hp laptop:
```powershell
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" -u root -p --single-transaction --routines claritas_transport > claritas_backup.sql
```
```powershell
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -h <proxy-host> -P <proxy-port> -u root -p railway < claritas_backup.sql'
```
3. Redeploy the api, so migrations run on the copied data.

## Step 7: Deploy the website
```powershell
railway variables --service web --set "VITE_API_URL=https://<api-domain>/api"
cd client
railway up --service web --detach
cd ..
railway domain --service web
```
If the web service doesn't start by itself, set **web → Settings → Start command** to `npx serve -s dist -l $PORT` and redeploy.

## Step 8: Connect the website to the API
- Railway website: **api → Variables**: set `CLIENT_URL=https://<web-domain>` (it redeploys).
- Open `https://<web-domain>` and log in as `admin` (the password is `SEED_ADMIN_PASSWORD` in the api variables).

## Step 9: Switch WhatsApp to Railway (only when everything above works)
1. Meta app → **WhatsApp → Configuration → Webhook**: set the Callback URL to `https://<api-domain>/api/whatsapp/webhook`, with the same verify token as `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Click **Verify and save**.
2. Railway **api → Variables**: delete `AGENT_WORKER` (or set it to `on`).
3. On the Hp laptop: stop the local API and the cloudflared tunnel.

## Later updates
```powershell
git pull origin shipani
cd server; railway up --service api --detach; cd ..
cd client; railway up --service web --detach; cd ..
```
(Or connect each service to the GitHub repo in **Settings → Source**, to deploy automatically on every push.)
