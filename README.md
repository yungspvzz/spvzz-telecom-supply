# Spvzz Telecom Supply

A web app for Yung Spvzz's telecom hardware and materials supply business. It keeps a researched list of US suppliers and buyer leads, and runs each order from request to payment through a simple pipeline.

- **Suppliers tab** — searchable, filterable table and US map of telecom hardware and materials suppliers (cable, fiber, connectors, enclosures, antennas, racks, power, tools, test equipment, broadband supplies). Each supplier has a detail page with contact info, website, capability tags, notes and a source link.
- **Buyers tab** — carriers, ISPs, tower companies, utilities, data centers, contractors and government programs with active contracts or upcoming projects. Each lead has a project name, estimated need, timeline, status and a source link to the public announcement.
- **Orders tab** — the pipeline: `Request → BOM received → Supplier matched → Supplier confirmed → Quote sent → Buyer accepted → Payment confirmed`. Each order keeps its BOM, supplier matches, drafts, quote and a full activity log.
- **Outbox tab** — every email the app drafts (supplier outreach and buyer quote emails). Drafts wait for review. Sending needs your explicit approval, per message. You can also mark a message as sent manually if you sent it from your own email.
- **Settings tab** — business details, quote defaults (markup, tax, shipping, validity, terms), draft/send behavior and the Gmail connection.

Mobile friendly: on phones the tabs move to a bottom bar and tables become cards.

## Tech stack

- Node.js 22.13+ (uses the built-in `node:sqlite` module, so there is no database server and no native build step)
- Express 5 (server + JSON API)
- SQLite database file at `data/app.db`
- Plain HTML/CSS/JS front end in `public/` (no build step)

## Quick start

```bash
npm install
npm start
# open http://localhost:3000
```

On first start the database is created and seeded from `seed/suppliers.json` (50 suppliers) and `seed/buyers.json` (29 buyer leads). The seed data came from live web research; every record has a source URL.

Useful commands:

| Command | What it does |
| --- | --- |
| `npm start` | Prepare `public/app.js` and `public/us-states.json` if missing, then start the server on port 3000 (or `PORT`) |
| `npm run dev` | Start with auto-restart on file changes |
| `node scripts/smoke.mjs [url]` | End-to-end API check of the full pipeline (creates and deletes its own test order) |
| `TEST_PASSWORD=<pw> node scripts/prod-check.mjs full` | Production-mode checks against a running `NODE_ENV=production` server: health check, password gate, secure cookie, data write. Then restart the server on the same `DATABASE_PATH` and run `... after-restart` to prove the data persisted |
| `npm run geocode` | Re-run map geocoding for suppliers that have no coordinates yet |

## Configuration (environment variables)

Copy `.env.example` to `.env` and fill in what you need. On a hosting provider, set the same names as environment variables (on Freebuff Sites, put them in Settings → Project settings → Secrets).

| Variable | Required | What it is |
| --- | --- | --- |
| `PORT` | No | Port to listen on. Default `3000`. Most hosts set this for you. |
| `APP_URL` | Recommended in production | Public base URL of the app, e.g. `https://supply.example.com`. Used to build the Gmail redirect URI. |
| `APP_PASSWORD` | Recommended in production | App password / gate. When set, the app shows a sign-in page first and the API requires the session cookie. **Set this whenever the app has a public URL** — the app holds supplier contacts and can send email from your Gmail. |
| `DATABASE_PATH` | No | Where the SQLite file lives. Default `data/app.db`. On hosts with ephemeral disks, point this at a persistent volume. |
| `GOOGLE_CLIENT_ID` | Only for Gmail sending | OAuth client ID from Google Cloud Console. |
| `GOOGLE_CLIENT_SECRET` | Only for Gmail sending | OAuth client secret from Google Cloud Console. |
| `GOOGLE_REDIRECT_URI` | No | Only if the redirect URI differs from `APP_URL + /auth/google/callback`. |

There are no other passwords or keys. Sign-in passwords are never stored in the app database; the Gmail refresh token is stored in the `settings` table in `data/app.db`.

## Connecting Gmail (for real sending)

The app sends email through Google's Gmail API with the **`gmail.send`** scope only. It cannot read your inbox.

1. Go to [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. **APIs & Services → Library**: enable **Gmail API**.
3. **OAuth consent screen**: choose External, fill in the app name and emails. While the app is in **Testing** mode, add the Gmail address that will send emails as a **test user**. (Google restricts `gmail.send`; for a one-person business, Testing mode with your own account as test user is the usual setup. Google may show an "unverified app" warning — click Advanced → continue.)
4. **Credentials → Create credentials → OAuth client ID → Web application**.
5. Add the **Authorized redirect URI**. Open the app → **Settings → Gmail** and copy the exact URI shown there. It is normally:
   - Local: `http://localhost:3000/auth/google/callback`
   - Deployed: `https://your-app-url/auth/google/callback`
6. Put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the server environment and restart the app.
7. In the app: **Settings → Gmail → Connect Gmail**, sign in, and approve sending.
8. Check the sender's **Reply-to email** in Settings → Business details so replies reach you.

### How drafting and sending works

- New supplier outreach emails and the buyer quote email are always created as **drafts** first.
- Default mode is **Review first**: nothing is sent until you queue a message and click **Approve & send** (the app asks you to confirm each send). **Approve & send N queued** sends all queued messages after one confirmation.
- **Automatic** mode (Settings → Draft & send behavior) queues new emails and sends them through Gmail immediately, without approval. Leave it off until you trust the flow. With Gmail disconnected, nothing is sent in either mode; messages stay queued.
- No Gmail yet? Use **Mark as sent manually** after sending from your own email or phone. The order still moves forward (a sent quote email or a manual "Mark quote as sent" moves the order to Quote sent).

## The order pipeline

1. **Create an order** from the Orders tab or from a buyer's page. Paste the BOM (or attach a `.txt`/`.csv` file). One item per line:
   ```
   10 x 144F single-mode outdoor fiber cable (OSP)
   40 x SC/APC fast connector
   12 | 24-port fiber splice closure | Enclosures
   5000 ft | 1.25" HDPE conduit
   ```
   Each line is parsed into quantity, unit, description and a guessed category.
2. **Match suppliers & draft outreach** — the app scores every supplier on category fit, capability tags, keyword overlap and same-state location. The top matches (default 3, configurable) get a supplier outreach draft.
3. **Confirm supplier** — when a supplier replies that they can fill the order, click Confirm supplier on their row.
4. **Enter prices and build the quote** — type the supplier's unit cost per item. The quote price fills in with your markup (default 25%) unless you type your own quote price. The app assigns a quote number, sets the validity date and drafts the buyer email.
5. **Review and send** the buyer email in the Outbox (or mark the quote as sent manually). The order moves to Quote sent.
6. **Buyer accepted** — log the buyer's PO or reference.
7. **Payment** — mark payment pending with method/reference, then confirm payment received. The order moves to Payment confirmed and is complete.

Every step writes to the order's activity log.

## Data and backups

- Database file: `data/app.db` (SQLite). Back it up by copying that file while the app is idle. All app data — suppliers, buyers, orders, messages, settings, activity — lives there.
- To reset to fresh seed data, stop the app, delete `data/app.db*`, and start it again. This deletes all orders and edits.
- Seed sources: `seed/suppliers.json` and `seed/buyers.json` (generated from web research by `scripts/prep-seed.mjs`; coordinates added by `scripts/geocode.mjs` via OpenStreetMap Nominatim). Map markers are approximate. Public supplier emails exist for about 20 of the 50 suppliers; for the rest, the outreach draft flags "no email on file" and you can add one by editing the supplier.
- Buyer entries are public project leads (announcements and grant awards), not confirmed purchase orders. Some buyer contacts are not public; add a contact email on the buyer before sending a quote email.

## Deploying

The app is one Node process plus a SQLite file. It runs on any host that gives you a persistent disk.

**Replit (free trial, phone-only)** — import the repo at replit.com/import. `.replit` runs `npm start`; `prestart` joins `public/app.js` from `build/parts/` and downloads `public/us-states.json` (empty-map fallback if offline). Set `APP_PASSWORD` in Replit Secrets. The SQLite file stays at `data/app.db` inside the Repl workspace. For the exact phone steps, read [REPLIT.md](REPLIT.md).

**Render (paid, always-on, phone-only)** — `render.yaml` in this repo is a Render Blueprint that creates one Docker web service, a `/api/health` check, HTTPS, a generated `APP_PASSWORD` and a 1 GB persistent disk mounted at `/app/data` (database file `/app/data/app.db`). The Starter plan costs about $7/month plus $0.25/GB disk. For the exact phone steps, read [DEPLOY.md](DEPLOY.md).

- Production is locked down by default: with `NODE_ENV=production` the app will not start unless `APP_PASSWORD` is set, and the session cookie is `HttpOnly`, `SameSite=Lax` and `Secure` behind HTTPS (the host's proxy sets `X-Forwarded-Proto`; the app trusts one proxy hop).
- Render sets `PORT` (10000) itself; the Dockerfile sets `PORT=3000` for other hosts. The app listens on `process.env.PORT` on `0.0.0.0`.
- After the first deploy, set `APP_URL` to the service URL in Render → Environment. Add `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` there only when you want Gmail sending.

**Docker (any other host)**

```bash
docker build -t spvzz-supply .
docker run -d --name spvzz-supply -p 3000:3000 \
  -v spvzz-data:/app/data \
  -e APP_PASSWORD='choose-a-strong-password' \
  -e APP_URL='https://your-domain.example' \
  spvzz-supply
```

**Any Node host**

- Install: `npm ci --omit=dev` (no compile step)
- Start: `npm start` (runs `prestart` to prepare `public/app.js` and `public/us-states.json` if they are missing; `npm run build` does the same alone)
- Persistent disk: mount it at `data/` or set `DATABASE_PATH` to a path on it. A relative `DATABASE_PATH` is resolved from the project root.
- Set `APP_PASSWORD`, `APP_URL`, and (for Gmail) `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
- Put HTTPS in front (most hosts do this). Secure cookies and the Google redirect URI expect HTTPS in production. If the app sits behind a reverse proxy, forward `X-Forwarded-Proto` (the app trusts one proxy hop).

The preview in this chat runs the same `npm start` server; it is not a permanent host. To keep it online for the owner, deploy it to one of the options above.

## API summary

All write requests must include the header `X-Requested-With: fetch` (CSRF guard). When `APP_PASSWORD` is set, all `/api/*` routes need the session cookie from `POST /api/login`.

| Method & path | Purpose |
| --- | --- |
| `GET /api/meta` | Categories, states, statuses, counts |
| `GET/POST /api/suppliers`, `PUT/DELETE /api/suppliers/:id` | Suppliers |
| `GET/POST /api/buyers`, `PUT/DELETE /api/buyers/:id` | Buyers |
| `GET/POST /api/orders`, `GET/PUT/DELETE /api/orders/:id` | Orders |
| `POST /api/orders/:id/bom` | Parse and save BOM text |
| `PUT /api/orders/:id/items` | Save quantities and prices |
| `POST /api/orders/:id/match` | Match suppliers and draft outreach |
| `POST /api/orders/:id/suppliers/:supplierId/confirm` | Confirm the supplier |
| `POST /api/orders/:id/quote` | Build the quote and draft the buyer email |
| `POST /api/orders/:id/quote/sent` | Mark the quote as sent manually |
| `POST /api/orders/:id/buyer-accepted` | Log buyer acceptance |
| `POST /api/orders/:id/payment` | `{action:"pending"\|"confirm"}` |
| `GET /api/messages`, `PUT /api/messages/:id` | Outbox list, edit a draft |
| `POST /api/messages/:id/queue\|send\|mark-sent\|discard\|restore` | Message actions |
| `POST /api/messages/send-queued` | Send all queued messages (explicit approval) |
| `GET/PUT /api/settings`, `POST /api/gmail/disconnect` | Settings and Gmail status |
| `GET /auth/google`, `GET /auth/google/callback` | Gmail OAuth connect flow |

## Known limits

- Draft text comes from clear templates filled with order, supplier and buyer data. There is no AI writer; edit any draft in the Outbox before queueing.
- The app sends plain-text email only and does not read replies. Record supplier confirmations, buyer acceptance and payments with the buttons on the order.
- Quote prices in the BOM editor preview with your markup, but the saved quote only changes when you click **Build quote** / **Rebuild quote**.
- The map shows suppliers only, at the coordinates found for their public address or city.
