# Google Sheets import and write-back

Users can connect their Google account, choose a sheet from Google Drive, verify
it, and get the results written back into that sheet. Three columns are added
after their data: **Verification status**, **Verification reason** and
**Checked at**. Their existing cells aren't changed.

The app asks only for the `drive.file` permission. With it, the app can open only
the files the user picks in the Google Picker, and no other files in their Drive.
Google classes it as non-sensitive, so the app doesn't need Google's security review.

Pasting a public sheet link (the **Paste sheet link** button) works without any of
this setup. It imports the sheet but can't write results back.

## How it works

1. **Connect:** the user clicks **Connect Google Sheets** (Bulk page) or **Connect
   Google** (Account page). Google shows its consent screen. The app stores a refresh
   token, encrypted with a key derived from `BETTER_AUTH_SECRET`, in the
   `google_connection` table. This is separate from Google sign-in and works for
   password accounts too.
2. **Choose:** **Choose from Google Drive** opens the Google Picker. The first tab is
   read and parsed like a CSV: the email column is found automatically and other
   columns are kept. If the sheet has several tabs, the user can switch tabs.
3. **Verify:** with **Write results back to this sheet** ticked, the job stores the
   sheet, tab, email column and each contact's row.
4. **Write back:** the dispatcher checks every 30 seconds (`SHEETS_SYNC_MS`) for
   newly finished rows and writes them in batches. It widens the sheet if needed
   and colours Safe, Risky and Invalid cells. Rows are matched by email, so the
   results still land in the right rows if the user inserts, deletes or sorts rows
   during the job. Addresses that are no longer in the sheet are counted and shown
   on the results page. They're still in the CSV download.

If the sheet or tab is deleted, or the user disconnects Google or removes access at
myaccount.google.com, the job keeps running. The results page shows the problem,
and the dispatcher retries every 10 minutes, or straight away after the user
reconnects Google. Write-back stops for jobs older than 30 days.

## 1. Google Cloud setup

Use the same Google Cloud project as [Google sign-in](google-sign-in.md).

1. **APIs & Services → Library:** enable **Google Sheets API** and **Google Picker API**.
2. **Google Auth Platform → Data Access → Add or remove scopes:** add
   `https://www.googleapis.com/auth/drive.file` (listed as *See, edit, create, and
   delete only the specific Google Drive files you use with this app*). Keep
   `openid` and `email`.
3. **Google Auth Platform → Clients →** your Web client: add the authorized redirect URI
   `https://verifier-app.iqonicdesign.net/api/google/callback`. Keep the existing
   `/api/auth/callback/google` URI for sign-in. If the client lists authorized
   JavaScript origins, make sure `https://verifier-app.iqonicdesign.net` is one of them.
4. **APIs & Services → Credentials → Create credentials → API key:** this key is used
   in the browser for the Picker. Restrict it:
   - Application restrictions: **Websites**, `https://verifier-app.iqonicdesign.net/*`
   - API restrictions: **Google Picker API** only
5. Find the **project number**, not the project ID, on the Cloud console
   dashboard or under **IAM & Admin → Settings**.

**Testing vs. production:** while the app's audience is *Testing*, only listed test
users can connect, and Google expires their refresh tokens after 7 days. After that,
sheets stop updating until the user reconnects. For real users, set the audience to
**In production**. With only non-sensitive scopes this doesn't need Google's review,
though Google may ask you to verify the branding.

## 2. Server configuration

Add these to the env file the website and the dispatcher share (on the VPS:
`/srv/http/verifier-app/.env`):

```bash
GOOGLE_PICKER_API_KEY=AIza...        # the restricted key from step 4
GOOGLE_PROJECT_NUMBER=123456789012   # from step 5
```

The feature also uses the existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`BETTER_AUTH_URL` and `BETTER_AUTH_SECRET`. If any of these are missing, the Google
buttons stay hidden. The dispatcher needs the same `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET` and `BETTER_AUTH_SECRET`. Changing `BETTER_AUTH_SECRET` makes
stored Google connections unreadable, and users then have to reconnect.

## 3. Deploy

This release adds migration `0008_google_sheets`. Stop the dispatcher, migrate,
build, then start both processes:

```bash
cd /srv/http/verifier-app
sudo systemctl stop verifier-dispatcher
pm2 stop verifier-web
git pull
npm install --no-audit --no-fund && git checkout -- package-lock.json
DOTENV_PATH=/srv/http/verifier-app/.env npm run db:migrate
rm -rf .next && npm run build
pm2 restart verifier-web --update-env
sudo systemctl start verifier-dispatcher
journalctl -u verifier-dispatcher -n 20 --no-pager | grep -i sheets
```

The dispatcher log should show `Google Sheets write-back every 30s`. If it shows
`Google Sheets write-back off`, its env file is missing one of the values above.

## 4. Check it

1. Open **Account** and click **Connect Google**. You should come back with "Google connected".
2. On **Bulk check**, click **Choose from Google Drive** and pick a sheet with a few addresses.
3. Start the check. The results page shows "Results are written to *sheet › tab*".
   The new columns appear in the sheet within about 30 seconds of the first finished rows.
