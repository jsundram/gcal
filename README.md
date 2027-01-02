# gcal

A Google Calendar PWA for iPhone with optional event recoloring. The week is a full-width matrix with seven day rows and AM, PM, and EVE columns. Tap an event for its complete details, or use D / W / M / Y to change views. Week and Month scroll on a row at a time, so the screen can show any 7 days or any run of weeks. Swipe Day sideways for the day before or after. Tap the title to refresh.

**[Open gcal](https://jsundram.github.io/gcal/)** · **[Visual reference](docs/visual-reference.md)** · **[Privacy policy](https://jsundram.github.io/gcal/privacy.html)**

## Install

On the iPhone, connect Tailscale and open gcal in Safari. Use **Share → Add to Home Screen** and launch gcal from its icon. Tap **Connect**. If the mini has no Google authorization yet, open **Authorize in browser**, approve access, and return to the app, which picks it up when it resumes. Before connecting, gcal displays a labeled sample calendar.

## Recolor events

Tap an event on a calendar you own, then tap one of that calendar’s saved labels. The first time, select **Enable recoloring** and approve access again in Google. gcal requests the scope for editing events on calendars you own and uses it only to change the selected event’s label. For a recurring event the change applies to the selected occurrence.

## Widget

`widget/` holds **gcal Today**, a Home Screen and Lock Screen widget that runs in the Claude app. It opens on what is left of today, and the arrows go to the days ahead, one day to a page. Tap the date to refresh, which also leads back to today. All events of a page look alike, on a band of their label's exact color that runs to the widget's edges. Together they form 1 shape: round where the day's events begin and end, straight where free time cuts it or where a part of the day is over. All-day events come first and show no time. A band's height follows how long the event lasts, and with room to spare it stands lower the later in the day it is. An event of 2 or more days shows on its first day. While it is under way, today's page shows only its initial, which opens it. Tap an event for its details and its calendar's color labels. iOS cannot open a Home Screen web app from a link, so all of this happens in the widget. It reads `/api/widget` on the mini, so it has the app's label and calendar colors, and needs Tailscale to refresh. It shows the calendars chosen in the app's Settings. Claude widgets can only reach port 443, so the mini also serves the API at `/gcal`:

```sh
tailscale serve --bg --https=443 --set-path=/gcal http://127.0.0.1:8795
```

The widget runtime takes one file with no imports, so `npm run widget` copies the rules it shares with the app from `calendar-model.js` into `widget.js`. `npm test` and CI fail while the copy is out of date. It needs only Node, so it works the same on a Mac and in a cloud session, and the mini is not involved. This directory is the source. To publish a change, ask Claude to update the gcal Today widget from it. GitHub Pages does not serve these files.

## Google OAuth setup

1. In [Google Cloud Console](https://console.cloud.google.com/), enable the **Google Calendar API**. Configure Google Auth Platform with an **Internal** audience if your Workspace supports it, or an **External** audience in **Production** for this single-owner app. External **Testing** issues seven-day refresh tokens for Calendar scopes. Check the publishing status before relying on long-lived access. [Google OAuth token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)
2. On the Branding page, use `https://jsundram.github.io/gcal/` for the homepage and `https://jsundram.github.io/gcal/privacy.html` for the privacy policy. Add `jsundram.github.io` as their authorized domain.
3. Create a **Web application** OAuth client. Set its authorized redirect URI to `https://mini.tail8b0808.ts.net:9443/auth/callback` exactly, including the port. gcal uses a server-side flow and requires no Google JavaScript origin.
4. On the mini, copy the client ID and secret and the permitted Google account email into `~/Library/Application Support/gcal/gcal.env`. Keep that file readable only by the service owner (`chmod 600`). Restart the LaunchAgent with `launchctl kickstart -k "gui/$(id -u)/com.jsundram.gcal"`.
5. Check [API health from the tailnet](https://mini.tail8b0808.ts.net:9443/health) for `"configured":true`. Connect from gcal and use the configured Google account. The app requests Calendar read-only access and the verified Google account identity.

| Variable | Purpose |
| --- | --- |
| `GCAL_OWNER_EMAIL` | Exact Google account email authorized to connect |
| `GCAL_CLIENT_ID`, `GCAL_CLIENT_SECRET` | Web OAuth client credentials |
| `GCAL_REDIRECT_URI` | Exact registered HTTPS callback, default shown above |
| `GCAL_FRONTEND_ORIGIN` | Allowed browser origin, defaults to `https://jsundram.github.io` |
| `GCAL_PORT` | Loopback HTTP port, defaults to `8795` |
| `GCAL_TAILSCALE_LOGIN` | The owner’s Tailscale login, such as `owner@github`, defaults to `GCAL_OWNER_EMAIL` |
| `GCAL_STATE_DIR` | Optional credential directory override, defaults to `~/Library/Application Support/gcal` |

If Google revokes or expires the refresh token, open **Settings → Authorize in browser**. **Log out** clears this device’s private cache. **Settings → Calendars** chooses which calendars show on every device and in the widget. The mini keeps that choice in `calendars.json`, also after a disconnect, and never writes it to Google. Tapping **Connect** brings the calendar back, so remove a lost device from the tailnet. **Disconnect Google** revokes the Google grant for every device. Other devices clear their local data the next time they reach the API. To review or revoke the grant directly, use [Google Account connections](https://myaccount.google.com/connections).

## Deploy and develop

GitHub Pages publishes the static app through `.github/workflows/pages.yml`. The staging script allowlists the browser files and generated assets. The design inputs in the working directory are private. The screenshots and calendar events committed here are synthetic.

The Mac mini runs a Node service on `127.0.0.1:8795`, with Tailscale Serve forwarding private HTTPS on port `9443`. From a checkout on the mini, run `bash deploy/install-mini.sh` under the logged-in service account. The script installs or updates the dedicated LaunchAgent and preserves its OAuth configuration. To check the setup, run `tailscale serve status` and `launchctl print "gui/$(id -u)/com.jsundram.gcal"`.

The API recognizes the owner by Tailscale login, which Serve adds to each request and strips from incoming ones. The app keeps no token. This relies on the service listening only on loopback. Requests from tagged devices carry no login. To check it from an untagged device on the tailnet, expect `{"connected":true}` from:

```sh
curl -H 'Origin: https://jsundram.github.io' https://mini.tail8b0808.ts.net:9443/api/session
```

```sh
git config core.hooksPath .githooks
npm run dev                         # http://127.0.0.1:8000/
npm run widget                      # copy the app's rules into the widget after changing them
npm test                            # model, OAuth/API, install and service-worker tests
npm install --prefix /tmp/gcal-browser playwright-core
GCAL_PLAYWRIGHT=/tmp/gcal-browser/node_modules/playwright-core/index.mjs \
  GCAL_SCREENSHOTS=/tmp/gcal-screenshots node tests/browser.mjs
GCAL_PLAYWRIGHT=/tmp/gcal-browser/node_modules/playwright-core/index.mjs node tests/motion.mjs
GCAL_PLAYWRIGHT=/tmp/gcal-browser/node_modules/playwright-core/index.mjs node tests/settings.mjs
```

`motion.mjs` checks the moves between views: every pair both ways, interruptions, late data, and overlaps at 41 moments of each move. `settings.mjs` runs 2 devices against the real server with a made-up Google. The browser suites use local Chrome on macOS. Set `GCAL_CHROME` to another Chrome or Chromium executable. `browser.mjs` checks all six viewport sizes, theme variants, width and wrapping, D / W / M / Y, event details, offline launch, deletion replacement, and logout cleanup. For local fixture URLs use `?demo=typical`, `?demo=empty`, or `?demo=busy`. OAuth integration tests use fabricated identities and a mocked Google API. The live OAuth flow and Home Screen install need a check on the owner’s iPhone.

## Design and architecture

- gcal uses vanilla HTML, CSS, and JavaScript from [pwa-starter](https://github.com/jsundram/pwa-starter/tree/7774b18). It retains the install hint, theme and safe-area handling, standalone pull-to-refresh, icon scripts, cache repair, version guard, and update notification. Bump the numeric version in both `sw.js` and `app.js` when editing precached files. Analytics is disabled.
- GitHub Pages keeps the installable shell public and available independently of the mini. The Calendar API proxy stays in the tailnet. Interactive OAuth uses an HTTP-only, Secure, SameSite=Lax state cookie, OAuth state, and PKCE. Safari handles sign-in, and the installed app sees the result on its next API request. The mini keeps Google tokens server-side.
- IndexedDB stores fetched days separately from the service worker’s shell. A complete successful fetch replaces each day in the requested window, including empty days. The app prefetches the days that Week, Month, and Day draw beyond the screen, nearest first, and refreshes foreground data every five minutes. API failures preserve earlier results and show availability or freshness.
- The device time zone determines timed events’ day and band. Leading times such as `7 p.m.` or `11am–1:45pm` determine the displayed time for timed events and single-day all-day entries. A title range sets both times. A start-only title keeps the recorded duration of a timed event. The details retain Google’s original times. All-day dates use Google’s exclusive end date. Events continuing past midnight receive a subsequent-day indicator. A timed event occupies its starting band even if it extends into another band.
