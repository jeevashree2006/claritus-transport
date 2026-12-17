# Deploy Claritas Transport for free (Oracle Cloud Always Free)

One Oracle VM runs everything: MySQL, the API with its AI agent, and the website. Caddy adds HTTPS and gives WhatsApp a permanent webhook link.

```
Browser / WhatsApp ──HTTPS──> Caddy (:443)
                                ├── /            -> client/dist (website)
                                └── /api/*       -> Node API (:5000, run by PM2) ──> MySQL (:3306, local only)
```

> **Does this replace my MySQL?** For the live app, yes: production uses the MySQL **on the VM**.
> Your laptop's MySQL stays as it is for development and testing. Copy your data to the VM once, in step 6, if you want to keep it.

---

## 1. Create the server (about 15 minutes)
1. Sign up at **cloud.oracle.com** (Free Tier). Home region: **India South (Hyderabad)** or **India West (Mumbai)**. You can't change the home region later.
2. Go to **Compute → Instances → Create instance**.
   - Image: **Ubuntu 22.04 or 24.04**
   - Shape: **Ampere (VM.Standard.A1.Flex)**, 2 OCPU, 12 GB RAM (Always Free)
   - Networking: keep the default VCN and make sure **Assign a public IPv4 address** is on
   - SSH keys: **Generate a key pair** and **download the private key**. Keep it safe.
3. Click **Create** and copy the **Public IP address**.
   - "Out of capacity"? Try again later, or use 1 OCPU / 6 GB.
4. Open ports 80 and 443: go to **Instance → Subnet → Default Security List → Add Ingress Rules**:
   - Source `0.0.0.0/0`, TCP, destination port **80**
   - Source `0.0.0.0/0`, TCP, destination port **443**
   - **Do not** open 3306. MySQL stays private.

## 2. Free domain (DuckDNS)
1. Go to **duckdns.org**, sign in and add a subdomain, e.g. `claritas-transport`.
2. Set its IP to the VM's public IP, then click **update ip**.
3. Your address is now `claritas-transport.duckdns.org`. A paid `.com` / `.in` also works: add an **A record** pointing to the IP.

## 3. Connect to the server
From your laptop's PowerShell:
```powershell
ssh -i C:\path\to\ssh-key.key ubuntu@<PUBLIC_IP>
```
All the commands below run **on the server**.

## 4. Install the software
```bash
sudo apt update && sudo apt -y upgrade

# Ubuntu's own firewall: allow web traffic (Oracle images block it by default)
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save

# Node.js 22 + PM2
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt -y install nodejs git
sudo npm install -g pm2

# MySQL 8
sudo apt -y install mysql-server
sudo mysql_secure_installation      # answer Y to all; set a strong root password

# Caddy (HTTPS web server)
sudo apt -y install debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt -y install caddy
```

## 5. Database and app user
```bash
sudo mysql
```
```sql
CREATE DATABASE claritas_transport CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'claritas_app'@'localhost' IDENTIFIED BY '<STRONG_DB_PASSWORD>';
GRANT ALL PRIVILEGES ON claritas_transport.* TO 'claritas_app'@'localhost';
FLUSH PRIVILEGES;
EXIT;
```

## 6. (Optional) Copy your current data from the laptop
On your **laptop** (PowerShell):
```powershell
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" -u root -p --single-transaction --routines claritas_transport > claritas_backup.sql
scp -i C:\path\to\ssh-key.key claritas_backup.sql ubuntu@<PUBLIC_IP>:/home/ubuntu/
```
On the **server**:
```bash
mysql -u claritas_app -p claritas_transport < ~/claritas_backup.sql
```
Skip this step to start with an empty database. Step 8 then creates the tables and the admin users.

## 7. Get the code
The repo is on GitHub (`jeevashree2006/claritus-transport`). If it's private, create a **GitHub personal access token** (read-only) and use it as the password when cloning.
```bash
cd ~
git clone -b main https://github.com/jeevashree2006/claritus-transport.git app
cd app
npm --prefix server ci --omit=dev
npm --prefix client ci
```

## 8. Configure and start the API
```bash
cp server/.env.example server/.env
nano server/.env
```
Set these values. Copy the WhatsApp / AI values from your laptop's `server/.env`, typing them in yourself, never through chat:
```
NODE_ENV=production
PORT=5000
CLIENT_URL=https://claritas-transport.duckdns.org
TRUST_PROXY=1

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=claritas_app
DB_PASSWORD=<STRONG_DB_PASSWORD>
DB_NAME=claritas_transport

JWT_SECRET=<run: openssl rand -hex 48>
SEED_ADMIN_PASSWORD=<new strong password>
SEED_MD_PASSWORD=<new strong password>

WHATSAPP_ACCESS_TOKEN=<new System User token>
WHATSAPP_PHONE_NUMBER_ID=1397841260089712
WHATSAPP_APP_SECRET=<from Meta App settings>
WHATSAPP_WEBHOOK_VERIFY_TOKEN=<run: openssl rand -hex 24>
# ...plus OPENROUTER_API_KEY / ANTHROPIC_API_KEY and the AGENT_* values you use
```
Then:
```bash
npm --prefix server run db:migrate
npm --prefix server run db:seed        # only for a NEW empty database (skip if you did step 6)

cd server
pm2 start src/server.js --name claritas-api
pm2 save
pm2 startup            # run the command it prints, so the API starts after a reboot
cd ..
```
Check it: `curl http://localhost:5000/api/health`

## 9. Build the website
```bash
npm --prefix client run build          # creates client/dist
sudo mkdir -p /var/www/claritas && sudo cp -r client/dist/* /var/www/claritas/
```

## 10. Caddy (HTTPS + routing)
```bash
sudo nano /etc/caddy/Caddyfile
```
Replace the contents with:
```
claritas-transport.duckdns.org {
    encode gzip
    handle /api/* {
        reverse_proxy 127.0.0.1:5000
    }
    handle {
        root * /var/www/claritas
        try_files {path} /index.html
        file_server
    }
}
```
```bash
sudo systemctl reload caddy
```
Open **https://claritas-transport.duckdns.org**. Caddy gets the HTTPS certificate automatically within a minute.

## 11. Point WhatsApp at the server
In **Meta for Developers → your app → WhatsApp → Configuration → Webhook**:
- Callback URL: `https://claritas-transport.duckdns.org/api/whatsapp/webhook`
- Verify token: the `WHATSAPP_WEBHOOK_VERIFY_TOKEN` you set in step 8
- Click **Verify and save**, and make sure the **messages** field is subscribed.

Then **stop the AI agent on your laptop**: remove the WhatsApp values from the laptop's `.env`, or stop its API. Only one copy of the agent should run.

## 12. Daily backup (free)
```bash
mkdir -p ~/backups
crontab -e
```
Add this line. It saves a backup at 2 AM every day and keeps 14 days:
```
0 2 * * * mysqldump -u claritas_app -p'<STRONG_DB_PASSWORD>' --single-transaction claritas_transport | gzip > ~/backups/claritas_$(date +\%F).sql.gz && find ~/backups -name '*.sql.gz' -mtime +14 -delete
```
Download a copy now and then with `scp`, so a backup exists off the server too.

## Updating the app later
```bash
cd ~/app && git pull
npm --prefix server ci --omit=dev && npm --prefix server run db:migrate
pm2 restart claritas-api
npm --prefix client ci && npm --prefix client run build && sudo cp -r client/dist/* /var/www/claritas/
```

## Useful commands
| What | Command |
|---|---|
| API logs | `pm2 logs claritas-api` |
| API status | `pm2 status` |
| Restart API | `pm2 restart claritas-api` |
| Caddy logs | `sudo journalctl -u caddy -n 50` |
| MySQL shell | `mysql -u claritas_app -p claritas_transport` |
