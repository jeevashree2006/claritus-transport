# Claritas Transport

Transport management system for **Claritas Recyclers**. It runs every transport requirement from
request to payment in **8 stages**, with an **AI agent** that contacts transporters on WhatsApp,
collects their rates, vehicle details and proof of delivery (POD), and checks the documents.
People still make every decision: the rate approval, the POD check and the payment.

> Full user documentation: [`docs/Claritas-Transport-User-Guide-and-Technical-Overview.pdf`](docs/Claritas-Transport-User-Guide-and-Technical-Overview.pdf)

---

## Contents

1. [Features](#features)
2. [Tech stack](#tech-stack)
3. [Quick start](#quick-start)
4. [Configuration (`server/.env`)](#configuration-serverenv)
5. [Connecting WhatsApp](#connecting-whatsapp)
6. [Scripts](#scripts)
7. [Project structure](#project-structure)
8. [Roles](#roles)
9. [Testing](#testing)
10. [Troubleshooting](#troubleshooting)
11. [Team rules](#team-rules)

---

## Features

| Module | What it does | Who |
| --- | --- | --- |
| **Dashboard** | Trips in transit, delivered and delayed; settlement; top transporters; alerts | Admin |
| **Transporters** | Transporter master, bank details with second-person approval, trip history, Excel export | Admin |
| **Requirements** | The 8-stage trip workflow (below), with history and the AI agent panel | Admin |
| **Agent workflow** | What the AI agent did on every requirement, step by step | Admin, MD |
| **Success rate** | Reply rate, reply time, trips won and late reporting per transporter | Admin, MD |
| **Audit logs** | Permanent record of every sign-in, change, approval and export | Admin |
| **Settings** | "All Settings" page with search; business rules per section, each change logged | Admin |

**The requirement workflow**

```
1 Requirement → 2 Enquiry → 3 Quotations → 4 Rate approval* → 5 Booking → 6 Trip follow-up → 7 Delivery* → 8 Payment*
                                                                              * an admin must approve
```

The AI agent sends the enquiry to 4–5 transporters, reads their replies, reminds the ones who have
not answered, collects vehicle and driver details, books the vehicle, and requests and checks the POD.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, Vite 5, React Router 6, Axios, lucide-react, plain CSS with design tokens (`client/src/styles/theme.css`) |
| Backend | Node.js 18.18+ (22 recommended), Express 4 (ES modules), JWT, bcryptjs, helmet, cors, morgan |
| Database | MySQL 8 (utf8mb4) via `mysql2/promise`, numbered SQL migrations |
| AI | OpenRouter **or** Anthropic Claude API (`@anthropic-ai/sdk`); simple built-in rules if no key is set |
| Messaging | WhatsApp Cloud API (Meta); replies arrive on a signed webhook |
| Maps | OpenStreetMap Nominatim (distance for locations typed as "Other location") |
| Testing | Playwright end-to-end tests (API and UI) |

```
Browser (React, :5173) ──/api──► API server (Express, :5000) ──► MySQL
                                   │  └─ AI agent worker (runs every few seconds)
                                   ├──► WhatsApp Cloud API ──► transporters' phones
                                   │◄── webhook /api/whatsapp/webhook (replies, delivery receipts)
                                   └──► AI reader (OpenRouter / Claude)
```

---

## Quick start

**You need:** Node.js 18.18+ and npm, Git, and a MySQL 8 server (local or shared on the office network).

```bash
# 1. Install everything (root + server + client)
npm run install:all

# 2. Create the server config, then fill it in (see the next section)
cp server/.env.example server/.env          # PowerShell: Copy-Item server/.env.example server/.env

# 3. Create the tables and the first users (safe to run again)
npm run db:setup

# 4. Start the API (http://localhost:5000) and the web app (http://localhost:5173)
npm run dev
```

Open **http://localhost:5173** and sign in as `admin`. The first passwords for `admin` and `md`
come from `SEED_ADMIN_PASSWORD` / `SEED_MD_PASSWORD` in `server/.env` when `db:setup` first creates
the users. Re-running the seed never resets an existing password.

The server refuses to start, with a clear message, if a required setting is missing or the database
cannot be reached. Check it is up at **http://localhost:5000/api/health**.

### Using a shared MySQL server

The whole team can use one database. Each developer gets their own MySQL login; run this once as
a MySQL admin on the server (replace the user, the password and the address range):

```sql
CREATE DATABASE IF NOT EXISTS claritas_transport CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'dev_name'@'192.168.1.%' IDENTIFIED BY 'choose-a-strong-password';
GRANT ALL PRIVILEGES ON claritas_transport.* TO 'dev_name'@'192.168.1.%';
FLUSH PRIVILEGES;
```

The server must accept remote connections on port 3306 (firewall rule for the local network). Every
developer must also use the **same `JWT_SECRET`**, shared privately.

---

## Configuration (`server/.env`)

`server/.env.example` lists every setting with comments. The API reads `.env` **only when it starts**,
so restart it after any change. Never commit `.env`.

| Group | Settings | Notes |
| --- | --- | --- |
| Database | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Required |
| Sign-in | `JWT_SECRET`, `JWT_EXPIRES_IN` | Required secret; sessions last 8 h by default |
| First users | `SEED_ADMIN_PASSWORD`, `SEED_MD_PASSWORD` | Used only by `npm run db:seed` |
| WhatsApp | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_COUNTRY_CODE` | Leave the token and phone number ID empty for **test mode** |
| Templates | `WHATSAPP_TEMPLATE_ENQUIRY`, `…_REMINDER`, `…_TRIP_DETAILS`, `…_POD_REQUEST`, `WHATSAPP_TEMPLATE_LANGUAGE` | Names of Meta-approved templates |
| AI reader | `OPENROUTER_API_KEY` + `OPENROUTER_MODEL`, or `ANTHROPIC_API_KEY` + `AGENT_LLM_MODEL` | OpenRouter wins if both are set |
| Agent rules | `AGENT_MIN_TRANSPORTERS`, `AGENT_MAX_TRANSPORTERS`, `AGENT_QUOTE_WINDOW_MINUTES`, `AGENT_REMINDER_AFTER_MINUTES`, `AGENT_MAX_REMINDERS`, `AGENT_TRIP_REMINDER_AFTER_MINUTES`, `AGENT_AUTO_BOOK_DELAY_MINUTES`, `AGENT_MIN_QUOTE_AMOUNT`, `AGENT_HIGH_QUOTE_FACTOR`, `AGENT_MANAGER_NAME`, `AGENT_MANAGER_MOBILE` | Defaults are sensible; see the comments in `.env.example` |

**Test mode:** with `WHATSAPP_PHONE_NUMBER_ID` empty, nothing is sent to WhatsApp. Messages are
still stored, and the AI agent panel on each requirement lets you type a transporter's reply or
attach a POD as if it came from WhatsApp.

---

## Connecting WhatsApp

1. In **developers.facebook.com** open the app → WhatsApp → **API Setup**. Copy the *Phone number ID*
   and create a permanent System User token with `whatsapp_business_messaging` and
   `whatsapp_business_management`.
2. Copy the **App secret** from App settings → Basic.
3. Give the API a public HTTPS address. For testing:
   ```bash
   cloudflared tunnel --url http://localhost:5000
   ```
   This prints a **new** `https://….trycloudflare.com` address every time it starts. In production,
   use the server's own domain.
4. In WhatsApp → **Configuration**, set
   - **Callback URL:** `https://<public address>/api/whatsapp/webhook`
   - **Verify token:** the value of `WHATSAPP_WEBHOOK_VERIFY_TOKEN`

   Click **Verify and save**, then subscribe the **messages** field.
5. Subscribe the app to the WhatsApp Business Account that owns the number, and publish the app.
6. Before messaging real transporters: get the display name approved, complete business
   verification and get the four message templates approved. Until then, Meta's test number only
   sends to up to 5 numbers added under API Setup → To.

---

## Scripts

Run from the project root:

| Command | What it does |
| --- | --- |
| `npm run install:all` | Install dependencies for root, server and client |
| `npm run dev` | Start API and web app together |
| `npm run db:setup` | `db:migrate` + `db:seed` |
| `npm run db:migrate` | Apply new SQL files from `server/database/migrations/` |
| `npm run db:seed` | Create roles and the `admin` / `md` users if missing |
| `npm run build` | Production build of the web app (`client/dist`) |
| `npm run test:e2e` | Playwright end-to-end tests |

Run one side only: `npm run dev --prefix server` or `npm run dev --prefix client`.

---

## Project structure

```
claritus-transport/
├── client/                         React web app (Vite)
│   ├── public/brand/               Logo files
│   └── src/
│       ├── config/menu.js          The one list of modules → sidebar and routes
│       ├── config/roles.js         Role codes, labels and home page per role
│       ├── styles/theme.css        ALL colours, fonts, spacing, shadows
│       ├── components/ui-kit/      Shared components (Button, Card, Table, Modal…)
│       ├── components/layout/      App layout, sidebar, top bar
│       ├── services/api.js         Axios instance with the sign-in token
│       └── modules/                One folder per module (dashboard, transporters, requirements,
│                                   agent, agent-workflow, success-rate, audit-logs, settings)
├── server/                         Express API
│   ├── database/
│   │   ├── migrations/             Numbered .sql files
│   │   ├── migrate.js              Runs new migrations and records them
│   │   └── seed.js                 Roles and first users (safe to re-run)
│   └── src/
│       ├── app.js                  Middleware and route registration
│       ├── server.js               Checks the database, then starts listening
│       ├── middleware/             authenticate, authorize, error handler
│       └── modules/                routes → controller → service per module, incl. agent/
├── tests/e2e/                      Playwright tests
└── docs/                           User guide, reports, WhatsApp templates
```

**API:** every response has the shape `{ "success": boolean, "message": string, "data": any }`.
Sign in with `POST /api/auth/login` (`{ username, password }` → `{ token, user }`) and send the token
as `Authorization: Bearer <token>`.

---

## Roles

| Role | Username | Lands on | Can open |
| --- | --- | --- | --- |
| Administrator | `admin` | Dashboard | Everything |
| Managing Director | `md` | Agent workflow | Agent workflow and Success rate (view only) |

Usernames are not case-sensitive. Every sign-in, successful or not, goes to the audit log.

---

## Testing

The end-to-end tests run against a **test-mode** setup so no real WhatsApp message is sent:

1. Start a second API with WhatsApp switched off, for example on port 5001
   (`WHATSAPP_ACCESS_TOKEN=` and `WHATSAPP_PHONE_NUMBER_ID=` empty), and a web app pointing at it.
2. Run:
   ```bash
   npx playwright install chromium    # first time only
   npm run test:e2e                   # E2E_API_URL / E2E_WEB_URL override the defaults
   npx playwright show-report         # HTML report
   ```

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Transporter replied but nothing appears | Meta can't reach the webhook. Check the tunnel is running, the Callback URL in Meta matches it, the app is published and subscribed to **messages**. |
| Webhook stopped after restarting `cloudflared` | The tunnel address changed. Put the new address in Meta → WhatsApp → Configuration. |
| Message failed: "more than 24 hours have passed…" | Templates aren't approved yet; ask the transporter to message the number first, or get the templates approved. |
| `.env` change has no effect | Restart the API. |
| "Malformed access token" | The WhatsApp token was pasted wrongly in `server/.env`. Paste it once and restart. |
| Server won't start | Read the message: a required setting is missing or MySQL is unreachable. |
| A colleague can't reach the shared database | Create their MySQL user for the LAN range and allow port 3306 through the firewall. |
| Dashboard shows 0 everywhere | The period is "This month" and the data is older. Pick "Last 30 days" or "All time". |

---

## Team rules

**UI**
- Use only the CSS variables in `client/src/styles/theme.css`. Never hard-code a colour; add a variable first.
- Use the ui-kit components (`import { Button, Card } from '../../components/ui-kit'`). Anything used
  in more than one place becomes a ui-kit component.
- Sentence-case text, a label on every input, `aria-label` on icon-only buttons.

**Adding a module**
1. **Client:** build the page in `client/src/modules/<name>/` and add it to `client/src/config/menu.js`
   (label, path, icon, roles). The sidebar and route update automatically.
2. **Server:** create `server/src/modules/<name>/` with `.routes.js`, `.controller.js`, `.service.js`;
   protect routes with `authenticate, authorize(ROLES.ADMIN)`; register the router in `server/src/app.js`.
3. **Database:** add a new numbered migration in `server/database/migrations/`, then `npm run db:migrate`.

**Database**
- Never edit a migration that has already run; add a new numbered file. Agree on numbers with the team first.
- Always use `?` parameters in SQL. Never build SQL by joining strings with user input.

**Git**
- One branch per feature, merged into `dev` by pull request; `dev` → `main` for releases.
- Never commit `.env`, passwords or tokens. Share secrets privately.
