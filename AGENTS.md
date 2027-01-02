# gcal project notes

## Product

- This is a small, phone-first calendar PWA. Keep the week compact and preserve Day, Week, Month, and Year navigation. Outlook handles general event edits. gcal's only Google Calendar write is recoloring an existing event on an owned calendar after optional Google consent.
- Show saved named labels such as Music and Social as one-tap choices. Show unnamed colors from the calendar's palette as swatches under **Other colors**. Google stores custom colors as event labels. Use the label's color first, then the legacy event color, then the calendar color.
- A recognizable time at the start of the title wins for display and placement, even when it disagrees with Google. A title range supplies both times. A title with only a start time preserves the recorded duration of a timed event. Keep original Google times in event details and leave ambiguous numbers alone. This display rule never writes times back to Google.
- Year shows a row per week. An event that lasts 2 days or more is a bar with its title. Any other day is a ring split among its events' exact colors, or blank. Birthdays do not count there. Cancelled events disappear while they are still ahead. A hotel booking fills only the days no other bar covers.
- An event entered twice shows once in every view and in the widget, and its details list the copies. Entries are duplicates when they start at the same shown time and share a place or a telling part of the title, or when a flight number, table, stay or trip name matches. `findDuplicates` in `calendar-model.js` holds the rule. Birthdays, online rooms and common words never count.
- The number beside a date counts appointments only, wherever it stands: timed events that are not cancelled, on the day they start (`isAppointment`).
- The background of a day tells time and nothing else, in all 4 views (`timeOf`). Gone is gray, or darker in dark mode. Ahead is plain. Today is as plain as a day ahead and gives off light: a lamp behind its date and a halo past its edges, below every event. Nothing else glows. Weekends, empty hours and headings have no shade of their own. Dates gone by are quiet. Where days are small, today gets 1 more mark in the accent color: a disc in Month, an outline in Year. Weekdays are written alike everywhere, as in Wed. Event colors never change for this.
- Day keeps Month's page: 8 to midnight, with noon and 5 at the same heights every day. Between them the hours stretch. The start of an event is a fact and its length mostly a guess, so an event weighs its length plus a bit over an hour (`elasticDay`). A part of the day grows only when its events could not be read. Events at the same time stand side by side. An event before 8 opens the morning earlier.
- Settings chooses which calendars show, once for every device and the widget. The mini keeps the choice (`calendars.json`) and nothing of it goes to Google. A calendar never changed in gcal follows Google's checkbox. Appearance belongs to the device.
- Details show a description as it was meant to look: text, plain formatting, lists and links, made anew from an allowlist (`describe`). Never put a description into the page as HTML. Anyone who sends an invitation writes it.
- Compact views drop an opening "The", "Stay at" or "Reservation at". Day, details and accessible names keep the whole title.
- Week and Month scroll on and come to rest on a whole row, with their labels on top. The 7 days on screen fill it: a fuller day keeps the height it needs and the others share the rest. The title follows the screen. In Month it names the month that fills most of it, and the dates of other months are gray. The arrows still move by a whole week or month. Day follows the finger sideways to the day before or after. A tap on the title refreshes, because a page without a top has no pull.

## Design

- For a new look or layout, check the technical limits first. Then show about 4 different directions in one picture, with the rule behind each, and build after the owner picks. Small fixes need no sketches.
- Draw the awkward days, with synthetic events: empty, one event at 2pm, two long names, back-to-back, all-day plus evening, a trip under way.
- When the owner reports an odd case, look for the rule it breaks before patching the case. Add no embellishment they did not ask for.
- An empty day is peaceful. Do not fill it. Size, position, color and corners each mean something, so none varies for decoration.

- A label's color shows exactly as chosen in every view and in the widget: flat, never tinted, mixed or dimmed. The words on it turn dark or white (`inkOn`). In the app dark words are only for light colors.

- One sign has 1 meaning in all 4 views, and 1 meaning has 1 sign. Before showing a change, list what each color, line, weight and spelling means in Day, Week, Month and Year, and fix what disagrees.
- Test the edges before the owner does: the first and last day of a year, a week across 2 months or 2 years, an empty day and a very busy day, light and dark.
- Motion between views moves things, it does not fade pictures. Every day, event and word that both views show exists once. A day keeps its color and contains its events. Nothing crosses anything else. A move stops at a pose only where the arrangement itself changes, such as the staircase between Month and Week. It starts and ends exactly on the real views, and a new tap turns it around from where it is.
- All parts of a move start and stop together, at even speeds. Events that must pass each other go around on an arc instead of waiting. Neighbors may brush for a moment.
- Check motion by measuring every frame of every pair of views for overlaps, not by looking at a few frames.

## Code and verification

- Start with the issue and the relevant files. `calendar-model.js` handles time and color rules, `calendar-view.js` handles presentation, `scene.js` draws the moves between views, and `app.js` handles interactions and refresh. `server/google.js` integrates with Google and `server/server.js` handles authorization and API routes.
- The widget's runtime has no imports, so `npm run widget` copies the title-time, birthday and duplicate rules from the `<shared>` blocks of `calendar-model.js` into `widget/widget.js`. Change them only in `calendar-model.js`, then run it. `npm test` and CI fail while the copy is out of date. A rule that both need goes in a `<shared>` block, which may use only what such blocks define. The widget shows every event on a flat band of its label's exact color that runs to the widget's edges, while words and taps keep clear of the corners. The day's events form 1 shape, round only where they begin and end. Do not blend, dim or fade that color. Do not single events out by size or fill. A tap on the date refreshes, on every page and in every size. Today shows no count of events. It ships as a Claude widget artifact, separately from Pages.
- To ship a widget change, use the `iphone-widget-builder` skill on the existing artifact, found by its title, gcal Today. Compare its live `widget.js` with the repo first and never make a second artifact. Keep `widget/` identical to what was published. The skill's "reach" remark about the small sizes is a false alarm: they show a label as a square with 2 letters.
- Run `npm test`. For UI changes, run the browser suites in `README.md`. `scene.js` draws its own copy of each view, so change it together with `styles.css`; `tests/motion.mjs` compares where things stand. Use synthetic data for screenshots and test edits. The browser suites need several browser contexts, so they crash in the macOS sandbox, also with `--single-process`; run them outside it.
- Bump the matching cache version in `app.js` and `sw.js` when changing files cached by the PWA. GitHub Pages publishes frontend changes automatically after a push to `main`. Verify the workflow and served version when deploying.

## Operations

- The public frontend is at https://jsundram.github.io/gcal/. The private API runs on `mini.local` under the `com.jsundram.gcal` LaunchAgent, with Tailscale HTTPS on port 9443. Only changes to `server/` or to `plainText` and `eventColor` in `calendar-model.js`, which the server imports, require a mini deploy. Other changes, the shared rules included, reach the app through Pages and the widget through its artifact, from a local or a cloud session. Prefer a fix that needs no deploy. See `README.md` and `deploy/install-mini.sh`. Preserve the current OAuth configuration and credentials.
- Check the working tree before staging. Keep real calendar data, backup ZIPs, and OAuth secrets out of the public repo. A verified pre-edit Google Calendar snapshot is in the owner's local Downloads under `gcal-backup-*.zip`.
- Batch foreseeable permission requests at the start of the task. Prefer aggregate, read-only checks when diagnosing live calendar behavior.
