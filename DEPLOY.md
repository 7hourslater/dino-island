# FIRST: if sign-in says "could not reach the server" or the leaderboard says "error 404"

That means the site was published as plain files, so the server part never started. This is the
single most common problem. Check it in 10 seconds:

1. Open `https://YOURSITE.netlify.app/api/health` in your browser.
2. You should see a short list with `"functions": true` and `"storage": true`.
   - You see your game, "Page not found" or a 404: the functions are NOT deployed. Do the steps below.
   - You see `"storage": false`: the functions are running but storage is not. Send me the
     `storageError` line.

## How to deploy so the server part runs
Dragging `index.html` (or the folder or the zip) onto Netlify only publishes static files and does
NOT run the functions. It must be deployed from GitHub or with the Netlify command line.

### GitHub (no command line)
1. UNZIP the download first.
2. Make a free GitHub repository. Click "uploading an existing file".
3. Open the unzipped folder and drag its CONTENTS into GitHub (not the zip, not the outer folder):
   `index.html`, `package.json`, `netlify.toml`, `DEPLOY.md` and the `netlify` folder.
   Check afterwards that `netlify` is at the top level of the repository, so the path is
   `netlify/functions/account.mjs`, NOT `dino-backend/netlify/functions/account.mjs`.
   If you did upload it inside a folder, either move it, or in Netlify go to Site configuration,
   Build and deploy, Continuous deployment, Build settings, and set "Base directory" to that
   folder name.
4. In Netlify: Add new site, Import an existing project, GitHub, pick the repository, Deploy.
   If your old drag-and-drop site is already using your address, delete it or use the new site.
5. After the deploy finishes, open `/api/health` as described above.
6. In Netlify, check Logs, Functions. You should see account, health, leaderboard, stripe-webhook
   and verify listed.

### Command line instead
Install Node.js, then run `npm install -g netlify-cli`. In the unzipped folder run
`npm install`, `netlify login`, `netlify link` (pick your site) and `netlify deploy --prod`.

---

# Setting up the leaderboard and shop on Netlify

The game file alone cannot store scores or purchases. The `netlify` folder does that, and it only
runs when the site is deployed from Git or the Netlify CLI (not plain drag-and-drop).

## 1. Deploy the site (GitHub, no command line)
1. Create a free GitHub repository and upload EVERYTHING from this folder, keeping the structure:
   `index.html`, `package.json`, `netlify.toml`, and the whole `netlify` folder
   (it has `functions` and `lib` inside).
2. In Netlify: Add new site, Import an existing project, pick the repository, Deploy.
3. Check `https://YOURSITE.netlify.app/api/leaderboard` shows `[]`. The leaderboard is now live.

(Command line alternative: install Node.js, run `npm install -g netlify-cli`, then in this folder
run `npm install`, `netlify login`, `netlify deploy --prod`.)

## 2. Make purchases arrive automatically (Stripe webhook)
1. Stripe dashboard, Developers, Webhooks, Add endpoint.
2. Endpoint URL: `https://YOURSITE.netlify.app/api/stripe-webhook`
3. Events to send: `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
4. Copy the signing secret (starts with `whsec_`).
5. In Netlify: Site settings, Environment variables, add `STRIPE_WEBHOOK_SECRET` with that value.
6. Redeploy the site (Deploys, Trigger deploy) so it picks up the variable.

## 3. Optional backup: confirm on return from Stripe
Add `STRIPE_SECRET_KEY` (a restricted key with read access to Checkout Sessions) in the same place,
and set each Payment Link's after-payment redirect to
`https://YOURSITE.netlify.app/?session_id={CHECKOUT_SESSION_ID}`.
The webhook is the main method; this only helps if a webhook is ever late.

## 4. Payment Link settings (every link)
- Quantity: 1, not adjustable.
- Live-mode links charge real money. Test-mode links contain `test_`.

## 5. Test a purchase
1. Open the game, Shop tab, tap Buy on the cheapest item and pay.
2. Within a few seconds the game shows "Purchase received!" and the card updates.
3. In Stripe, Developers, Webhooks, your endpoint should show a 200 response.
   Refund your test payment in the Stripe dashboard.

## If something does not work
- Leaderboard says "error 404": the functions were not deployed. Use GitHub or the CLI.
- Webhook shows 400 in Stripe: the `STRIPE_WEBHOOK_SECRET` does not match this endpoint, or the site was not redeployed after adding it.
- Webhook shows 500: `STRIPE_WEBHOOK_SECRET` is missing.
- Purchase paid but nothing unlocked: open the webhook's recent deliveries in Stripe and tell me the response.

## Accounts (username and password)
Nothing extra to set up. The `account.mjs` function deploys with the rest and stores accounts in
Netlify's built-in storage. Passwords are hashed (never stored as text) and an account locks for
15 minutes after 8 wrong tries. There is no password reset, so tell players to remember their password.

## Admin panel (owner only)
Open `https://YOURSITE.netlify.app/admin.html`. It does nothing without your admin password.

Set it up:
1. Make a long password (16+ characters, a few random words is fine). Do not reuse another password.
2. In Netlify: Site configuration, Environment variables, add `ADMIN_PASSWORD` with that value.
   Tick the Functions scope. Never put it in the code or paste it into chat.
3. Upload the new/changed files to GitHub (or just replace everything with this folder):
   `admin.html`, `netlify.toml`, `index.html`, and in `netlify/functions`: `admin.mjs`, `config.mjs`,
   `account.mjs`, `leaderboard.mjs`, `verify.mjs`, `health.mjs`, and in `netlify/lib`: `config.mjs`, `grant.mjs`.
4. Redeploy. Open `/api/health`: `"adminConfigured"` should say `true`.
5. Open `/admin.html` and sign in. You stay signed in for 2 hours.

What it can do: see accounts and devices, ban and unban, set or remove a player's items,
remove or rename leaderboard entries, undo a purchase after a Stripe refund, post announcements,
run XP events, switch online play off, and block words. Every action is logged in the Log tab.

Safety: five wrong passwords lock sign-in for 15 minutes. The panel never receives players' secret
codes. Anyone can open the page, but only your password gets in.

## If an announcement or XP event does not show in the game
1. Open `/admin.html`, go to Game settings and read the card "What players receive right now". It tells you which file is missing.
2. The two usual causes:
   - The game page on your site is old. Upload the newest `index.html` (it must say version 33 or higher).
   - The server files are old. Upload the whole `netlify` folder again and redeploy.
3. The game checks for new settings every 30 seconds and when you switch back to its tab, so a change can take up to half a minute.

## Chat
Chat works between players in the same online server and needs a signed-in account. It runs player to player,
so messages are not saved anywhere and you cannot read them. You can switch chat off, and set blocked words,
in the admin panel under Game settings. Players can hide someone with /mute Name.

Files that changed for this update: `index.html`, `admin.html`, and in `netlify/functions`: `admin.mjs`,
`config.mjs`, `verify.mjs`; in `netlify/lib`: `config.mjs`. Upload them (or the whole folder) and redeploy.

## Rebirth (Update 34)
At level 100 players can Rebirth. Their rebirth count is saved in the leaderboard store, so it follows the
account (or the browser, for guests) and the all-time leaderboard ranks by rebirths first, then XP.
Rules enforced on the server: level 100 must have been reached, at most 10 rebirths, and at least
20 minutes between rebirths.

Files that changed: `index.html`, `admin.html`, and in `netlify/functions`: `leaderboard.mjs`, `verify.mjs`,
`admin.mjs`. Upload them (or the whole folder) and redeploy. The game page must say version 34 or higher.
