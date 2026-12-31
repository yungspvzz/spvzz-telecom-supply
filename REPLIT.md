# Run the app on Replit (free trial) — iPhone

This guide uses **Replit** (replit.com). You only need your iPhone with Safari.

**Cost:** This guide uses the Replit free trial. If Replit asks you to choose a plan or add a card, look for the free option or the trial. **Do not pay now.** For paid, always-on hosting later, see [DEPLOY.md](DEPLOY.md) (Render).

**Before you start:** the app must be in your GitHub repository `yungspvzz/spvzz-telecom-supply`. It is already there.

---

## What you need

- Your iPhone and Safari
- Your GitHub account (it can open the repository)
- A Replit account (free to create)
- A password you choose for the app. Use 12 or more characters with letters and numbers. Save it in Notes. Name it: **Spvzz app password**.
- About 10 minutes. No computer needed.

---

## Step 1 — Make a Replit account

1. Open Safari. Go to **replit.com**.
2. Tap **Sign up**. Use **GitHub** (or Google).
3. If Replit asks questions or shows a tour, skip them. You do not need the Agent.

## Step 2 — Import the app from GitHub

1. Go to **replit.com/import**.
2. Tap **GitHub**.
3. Tap **Connect your GitHub account** → **Authorize**. Sign in if asked. Allow access to the repository.
4. Choose **yungspvzz/spvzz-telecom-supply**, or paste this link:
   `https://github.com/yungspvzz/spvzz-telecom-supply`
5. Tap **Import from GitHub**. Wait 1 or 2 minutes for the project to open.

If the repository is not in the list, see **If something goes wrong** at the end.

## Step 3 — Add your app password (SECRET)

Do this **before** you tap Run. The app needs this password to start and to keep other people out.

1. In the project, open **Tools** (side menu; tap ☰ if you do not see it) → **Secrets**.
2. Tap **New Secret**.
3. Key: `APP_PASSWORD`
   Value: the password you chose. Check for spaces at the start or end.
4. Tap **Add Secret**.
5. Keep the password in your Notes. **Never** put it in a file, a chat or a screenshot.

You do **not** need to add anything else. The project file `.replit` already sets the other values:

| Name | Value | Where |
| --- | --- | --- |
| `APP_PASSWORD` | Your password | Replit → Secrets. **SECRET — never share.** |
| `NODE_ENV` | `production` | `.replit` (already set) |
| `DATABASE_PATH` | `data/app.db` | `.replit` (already set). This is inside your Repl workspace. |
| `PORT` | `3000` | `.replit` (already set). The Replit preview uses this port. |
| `APP_URL` | Leave it unset | The app uses the address in your browser for links and sign-in. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional, later | Replit → Secrets, only if you want the app to send Gmail. |

## Step 4 — Tap Run

1. Tap the green **Run** button.
2. The first run installs the app. Wait about 1 minute.
3. The Console should show:
   `Spvzz Telecom Supply running on http://0.0.0.0:3000`
4. If the Console says `APP_PASSWORD must be set`, do Step 3 again, then tap **Stop** and **Run**.

## Step 5 — Open the web preview

1. The **Preview** pane opens on the right or below. If you do not see it, tap **Preview**.
2. Tap the link that ends in **.replit.dev**, then **Open in new tab**. If you cannot find it, copy the link and open it in Safari.
   **Tip:** open the `.replit.dev` link directly in Safari. Sign-in can fail inside the small editor pane on iPhone.
3. Type your app password → **Sign in**.
4. Check that **Suppliers** shows **50 of 50 suppliers**. That means it works.
5. Optional: tap **Share** → **Add to Home Screen**.

## Step 6 — Test it

1. Add a test supplier, order or note in the app. Change something you can see again.
2. Tap **Stop**, then **Run** again. Open the `.replit.dev` link and sign in again.
3. Your test change must still be there. The data file is `data/app.db` inside your Repl workspace, so it survives Stop and Run.
4. Do **not** tap **Publish** for this test. Publish is a separate step; a published app can have a fresh file system. If you want always-on hosting later, use Render ([DEPLOY.md](DEPLOY.md)).

---

## If something goes wrong

- **"Application failed to respond":** wait 30 seconds and reload. Open the Console and check for red errors. Tap Stop, then Run.
- **The repository is not in the import list:** open your Replit account settings → **Git Providers** → disconnect GitHub → reconnect GitHub. Then go to **replit.com/import** again, or paste the repository link.
- **"APP_PASSWORD must be set":** add the secret in Step 3, then tap Stop and Run.
- **"Wrong password":** open Secrets, tap the eye icon, and copy `APP_PASSWORD` again. Check for spaces.
- **Sign-in sends you back to the sign-in page:** open the `.replit.dev` link in Safari directly, not inside the editor pane. Check the link starts with `https://`.
- **The map has no state outlines:** the state map file did not download. The app still works. Tap Stop and Run again later to retry.
- **Replit asks for money or a plan:** choose the free option or the trial. Do not pay. If the free trial ends, use Render ([DEPLOY.md](DEPLOY.md)) or tell me what Replit shows.

## What to send back

1. Your app link (the `https://...replit.dev` address).
2. One line: "It opened and shows 50 suppliers." Or tell me what you see instead.
3. A screenshot, if something looks wrong.

**Do not send** your app password, `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` in chat.
