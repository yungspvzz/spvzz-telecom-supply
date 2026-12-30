# Going live — Spvzz Telecom Supply on your iPhone

This guide uses **Render** (render.com). You only need your iPhone with Safari.

**Why Render:** one file in the project (`render.yaml`) sets up the web address, security (HTTPS), the sign-in password and a saved disk for your data. You sign in, tap a few buttons, and Render does the rest.

**Cost:** Render needs a paid "Starter" web service for a saved disk. It is about **$7 a month**, plus about $0.25 a month for the 1 GB disk. Render asks for a bank card once.

**Before you start:** the app code must be in a GitHub repository first. Ask for the repository link. You do not need to create it.

---

## What you need

- Your iPhone and Safari
- A GitHub account (free) — the code is stored there
- A Render account — you sign in with GitHub or Google (free to create)
- A bank card for Render (about $7 a month)
- About 10 minutes. No computer needed.

---

## Step 1 — Sign in to Render

1. Open Safari. Go to **dashboard.render.com**
2. Tap **Sign In** → **GitHub** (or **Google**).
3. If Render asks to connect GitHub, tap **Authorize** / **Allow** and give it access to the repository with the app code.

## Step 2 — Create the app from the Blueprint

1. Tap **+ New** → **Blueprint**.
2. Find the repository (name: `spvzz-telecom-supply`) → tap **Connect**.
3. Render reads `render.yaml` and shows one Web Service, one Disk and the environment variables. **Do not change anything.**
4. If Render asks for a payment method or plan, add your card and keep the **Starter** plan.
5. Tap **Apply** (or **Deploy Blueprint**).

## Step 3 — Wait for "Live"

- Wait 3 to 5 minutes. Render builds the app. The Logs tab shows progress.
- When the service shows a green **Live**, tap the service name (`spvzz-telecom-supply`).

## Step 4 — Copy your app link and set APP_URL

1. At the top of the service page, copy the address that ends in **.onrender.com**.
   Example: `https://spvzz-telecom-supply.onrender.com`
   If that name was already taken, Render adds letters or numbers to the end. **Use exactly the address Render shows you.**
2. Open the **Environment** tab (on iPhone: tap the menu ☰ first if you do not see it).
3. Find **APP_URL**, paste your address, tap **Save Changes**.
4. Wait about 1 minute for the app to restart.

## Step 5 — Get your password (SECRET — do not share)

1. On the same **Environment** page, find **APP_PASSWORD**.
2. Tap the eye icon to show it, then copy it.
3. Save it in your Notes app. Name it: **Spvzz app password**.
4. Never send this password in a chat or text. Render made it strong for you.
5. You can change it later on this same page to something you remember. Use 12 or more characters with letters and numbers. If you change it, all devices are signed out.

## Step 6 — Open the app on your iPhone

1. Open your app address (from Step 4) in Safari.
2. Type your app password → **Sign in**. Safari can save the password for you.
3. Tap **Share** → **Add to Home Screen**. Now the app opens like a normal app.
4. Check that **Suppliers** shows **50 of 50 suppliers**. That means it works.

Your data (suppliers, buyers, orders, settings) is saved on the Render disk at `/app/data`. It stays when Render restarts or updates the app. If you delete the service in Render, the disk and all data are deleted too.

The preview link inside the chat is not your live app. Use your new `.onrender.com` link.

---

## Values to set

| Name | Where | Value | Secret? |
| --- | --- | --- | --- |
| `APP_URL` | Render → Environment | Your app link from Step 4, e.g. `https://spvzz-telecom-supply.onrender.com` | No |
| `APP_PASSWORD` | Render → Environment | Made by Render. Copy it with the eye icon. | **YES — never share** |
| `DATABASE_PATH` | Already set in `render.yaml` | `/app/data/app.db` (on the saved disk) | No |
| `NODE_ENV` | Already set in `render.yaml` | `production` | No |
| `PORT` | Set by Render automatically | `10000` (the app follows it) | No |
| `GOOGLE_CLIENT_ID` | Render → Environment (optional, later) | From Google Cloud | **YES — never share** |
| `GOOGLE_CLIENT_SECRET` | Render → Environment (optional, later) | From Google Cloud | **YES — never share** |

---

## Optional, later: let the app send email from your Gmail

You do not need this to start. Without it, the app still drafts every email. You send from your own email and tap **Mark as sent manually** in the app.

When you want the app to send emails:

1. This part is easier with a computer. Full steps are in `README.md`, section **Connecting Gmail**.
2. In Google Cloud, add this **Authorized redirect URI**:
   `https://<your app address>/auth/google/callback`
   Example: `https://spvzz-telecom-supply.onrender.com/auth/google/callback`
3. In Render → **Environment**, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` → **Save Changes**.
4. Open the app → **Settings** → **Gmail** → **Connect Gmail** and approve.

---

## What to send back

1. Your app link (the `https://...onrender.com` address).
2. One line: "It opened and shows 50 suppliers." Or tell me what you see instead.
3. A screenshot, if something looks wrong.

**Do not send** the app password, `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` in chat. Put the Google keys straight into Render → Environment.

---

## If something goes wrong

- **Build failed / not Live after 10 minutes:** open **Logs** and send a screenshot.
- **"Wrong password":** go to Environment → eye icon → copy `APP_PASSWORD` again. Check for a space at the start or end.
- **"Not Found" on your link:** wait 1 minute and reload. Check the address is exactly the one Render shows.
- **Google says "redirect_uri_mismatch" (only for Gmail later):** `APP_URL` in Render must match your app link exactly, with no slash at the end. The Google redirect URI must be `APP_URL` + `/auth/google/callback`.
- **Want to start over:** in Render, delete the `spvzz-data` disk and the `spvzz-telecom-supply` service, then repeat Step 2. This deletes all app data.
