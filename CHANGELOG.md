# Changelog

## Unreleased

- Money still to come: the estimate now takes off what TikTok kept back of the newest settled orders, usually tax. It was
  read from orders paid before the deduction started on 2026-12-06, which made it about a tenth too high.
- Received money: each month and the whole year show the commission before the deduction, what TikTok kept and what
  arrived, and the year can be saved as an Excel file per month and account.
- Race: in the first days of a month the name of the lower runner no longer covers the day numbers, and in January the
  month it races against no longer sticks out of a phone with large text.
- Year recap: once a year is over, the monthly recap has a button for the whole year: commission, best month and day, top
  product, longest streak and money received, as short panels and as a picture to share. In the first week of January the
  Share menu invites you to it.
- LIVE reminders are kept with your account: set, move or switch one off on one phone and the others follow as soon as the
  app is open there. Each phone has to allow notifications once. Signing out silences that phone only, and signing in
  brings its reminders back.
- Dashboard: the sentence under the month-end forecast has the full width of its panel.
- The cloud data page is gone, with its backup file, restore and erase: everything entered in the app is saved to the
  cloud and reaches the other devices by itself. Undo a wrong import from Imports.
- For developers: `pnpm report` and its MCP server are gone too, because they could only read that backup file.

## v3.12.0 - 2027-01-01

**Large files import with far shorter pauses, names are found without typing the marks, and large text fits the phone.**

- Imports: a large TikTok export holds the page up far less. With 20,000 rows on a machine slowed down four times, the
  longest pause while the file is checked and its rows are prepared for saving went from about one second to under a
  tenth, and reading the rows takes about 30% less time. Adding up the totals afterwards can still pause the page briefly.
- Search: quick search, orders and samples find Vietnamese names typed without their marks. A query typed with marks
  still asks for exactly those. In quick search, Enter opens the page whose name matches before it runs an action.
- Targets: the progress shows 100% only once the target is reached, and a covered amount is no longer in warning colours.
- Large text: at twice the text size, amounts on every page and in the product details no longer overlap, break or get
  cut, the chosen date range and analytics tab are in full view, and the hour and minute of a sample stay readable.
- Samples: in the calendar for a deadline, the number of samples due on a day no longer covers the day. It sits beside the
  day, or under it on a narrow phone and with large text.
- Samples: saving without a deadline shows the message right above the calendar. On a phone, the message and the day in
  focus are now on screen together in the first days of a month too.
- Phone: product rankings show two lines of a name, and the import history shows the whole file name.
- Laptop screens: search and account controls stay on the line of the page title, which leaves more room for the figures.
- Undoing an import names only what will change, without a "0 rows" part.
- For developers: `pnpm report` answers nine reports from a downloaded backup file, on the command line or over MCP. It
  only reads the file. See the README.
- Dependencies: no known advisory is open in what the app ships. In the development tools, only glob still has some.
- Known limits: the large text layout was checked on an Android 16 emulator, not yet on a real phone.

## v3.11.0 - 2026-12-28

**A word when a commission rate moves, figures that agree with each other, and forms that say what is wrong.**

- Dashboard: an alert names a product still selling whose commission rate dropped by at least 15%, with both rates, the
  day it started and the orders it was counted on. A rate that rose is pointed out too, after the warnings.
- Today card: today's money counts every account you are looking at, not only those with a target. The daily need says
  how many accounts it is about, and what they earned.
- Targets: when only some accounts have a target, the month forecast covers those accounts, like the amount still missing.
- Final received: says how much is still waiting for settlement, instead of reading as if TikTok had paid too little.
- Orders: the search field is on the page, above the list. When the orders found lie outside the viewed dates, the page
  names the days and opens them with one tap.
- Samples: a form that cannot be saved shows the reason and moves to the field at fault. The video link, which fills in
  the posting time, comes before the calendar.
- Imports: a damaged Excel file gets a plain message that says to download it again. The import history refreshes by
  itself after an import or an undo.
- Several devices: after all data is erased on one device, the others no longer bring back erased orders or keep listing
  erased samples. Update every device before erasing: an older version can still bring erased orders back.
- Appearance: button text stays readable on hover and after a tap, and the race and import pages fit the screen at twice
  the text size.
- Windows: Pillow is no longer part of the app; the tray icon looks the same.
- Known limits: a rate change under 15% is not reported, and after erasing and restoring the same backup, another device
  may list erased samples for up to a day.

## v3.10.0 - 2026-12-27

**What to film again, what a sample is worth before you ask for it, and imports that no longer freeze the page.**

- Film again (new, on the today card and the Products tab): a product that sold well for you, still gets orders and has
  had no new selling video for two weeks, with a link to its best video. It looks back; it is not a forecast.
- Adding samples: while you paste names, each one shows its own history: mostly cancelled or refunded, returned without
  an order, or already selling. It never blocks saving.
- Targets: the gap is also said in videos, from what your videos usually bring. The sentence stays away when a day is
  not imported yet.
- Targets and forecast: today counts as a day you still have, and a day that has only begun no longer lowers the pace.
- Dashboard alert for refused orders: every product is judged, not only the 20 that earn most, on decided orders only.
- Imports: a large file no longer freezes the page. With 5,000 rows the longest pause went from about 1.5 seconds to
  under 0.1. Coming back to the page while an import runs no longer lets a second one start.
- Imports: an amount with a fraction was read ten or a hundred times too large; it is now rounded, and an amount that
  cannot be read rejects its row with a reason. A cancelled status in its other spelling no longer counts as earning.
- Imports: the receipt warns when an older file was imported after a newer one, and files picked together are ordered
  by what they contain.
- Rankings: a product or shop renamed during the range is ranked once, under its latest name.
- Pages: the chosen tab and sample view stay in the address, so Back returns to them. Videos open on TikTok from the
  samples and analytics pages. Undoing an import takes the phrase in any letter case.
- Phone and laptop: order details, amounts and large text no longer overflow, and the import button is on the first
  screen. Closing a dialog returns to the button that opened it without moving the page.
- Known limits: rows stored earlier with a status the app did not know are corrected only by importing a newer export,
  and commission of fully refunded orders is still part of actual commission until TikTok removes it.

## v3.9.0 - 2026-12-27

**A look back at the week every Sunday, the race on your home screen, and a clean start to the new year.**

- Weekly recap (new, on the Race page): one thing that went well this week and one thing to do next. On Android it can
  also come as a notification on Sunday at 20:00; the switch is on the Samples page and is off by default.
- Android widget: a line says how this month stands against your best month so far. It stays hidden while missing files
  could turn the answer round, and on widgets that are too low for it.
- New month: before its first file is imported, the dashboard and analytics no longer show a fall against last month, a
  forecast of zero, a target at 0% or a slow pace. They say what is not imported yet, and for which account.
- Comparison: an account with a fresh file but no orders for a few days no longer counts as not imported.
- Android: Back closes the open dialog, menu, sheet or filter panel before it leaves the page. Escape closes the filter
  panel as well, and no longer closes a dialog that is still saving.
- Imports: an old file imported again can be undone for 90 days, like any other import.

## v3.8.0 - 2026-12-27

**A race against your own best month, and a dashboard that starts with what to do today.**

- Race (new page): this month runs against your own best or last month, day by day, with orders still waiting counted at
  the share of older orders you kept. It also shows what one video is usually worth, the orders placed while you sleep,
  a dream fund that settled commission fills, and milestones; an import that passes one says so.
- Streaks: one day off in any seven days no longer ends a streak.
- Dashboard: a card at the top says what to do today: samples to return, the last day against what the month needs per
  day, and the part of the day that sells best.
- Dashboard: without a common target, what is left is counted from the accounts that have their own. A surplus on one
  account no longer hides the shortfall of another, and the slow-pace alert covers this case too.
- Dashboard: copying the summary, saving its image and the month recap are in one share menu.
- Phone: Samples is in the bottom bar with its urgent count. The headline figures of the dashboard, the first sample and
  the first order fit the first screen.
- Imports: files picked together are imported oldest export first; an undone file imported again keeps its place, so
  newer figures win; the receipt counts only the lines the upload changed.
- Imports: a stalled import ends with a message, and one that was committed before the connection dropped counts as done.
- Several devices: a device whose clock is slow can edit and undo samples, waiting writes are checked again when the
  connection returns, and backdated returns show everywhere.
- Saved views: an overwritten or deleted view can be taken back.
- Restore: says which undone imports and deleted samples it leaves out.
- Android: a running LIVE counts down to its ten minutes in a notification, so TikTok can stay in front, and says when
  the time is up and how many samples are not pinned yet.
- Android: each home screen widget can show one account or all of them, and is drawn again as soon as the font size or
  the dark mode changes.
- Android: a long press on the app's icon opens Samples or Imports directly.
- Android: Analytics can remind the seller every day, 15 minutes before the hour an account sells best.
- Samples: a sample deleted by mistake during a timed LIVE goes back into it with its minutes and pin when undone.
- Samples: a sample of an archived account says so. It still counts, because it may still have to be returned.
- Sign-in: when the session ends while the app restarts after the daily quota, the page goes to the login page instead of
  showing an error.

## v3.7.0 - 2026-12-26

**Returned samples are back, and every step on the Samples page can be undone.**

- Samples: returned samples load again. The live project lacked the index their query needs, so a sample left the list
  as soon as it was marked returned and correcting or undoing it said it was not found.
- Samples: adding, editing, returning, moving back to unreturned and deleting can each be undone from the message, which
  now stays in view at the bottom of the screen. Undoing the end of a timed LIVE starts it again with its minutes and pins.
- Samples: a list that stops loading says so instead of leaving samples out silently.
- Samples and LIVE: a shop or product whose lines sometimes lack its id counts once, under its name.
- Imports: the record day and month shown after an import look at active accounts only, like the dashboard.
- Dashboard: the target of an archived account no longer completes the setup step.
- Sign-in: when the session ends elsewhere, an open page goes to the login page or loads again for the new user; the
  figures, samples, notices and the running LIVE of the previous user no longer show to the next one on the same device.
- Search: orders, samples and the command palette find names typed with separate tone marks.
- Speed: analytics, forecasts and LIVE sessions are worked out once until the data changes.
- Android: tapping the samples part of the home screen widget opens the Samples page; tapping elsewhere still opens the
  app.
- Android: at larger system font sizes the widget keeps the amounts, the sample counts and the deadline whole; a widget
  too low for every line leaves out the product name.

## v3.6.0 - 2026-12-25

**LIVE sessions now count, the samples page says whether samples pay, and Android gets a home screen widget.**

- Android: a home screen widget shows the commission of the latest day with orders and of its month, how many samples
  are overdue or due within 3 days and the nearest deadline; hidden amounts stay hidden, and signing out clears it.
- Samples: a LIVE that already sold the product of an open sample is offered as its return, with the LIVE method
  and the time of its first order filled in; nothing is saved until you confirm.
- Samples: the returned list opens with what those videos earned: how many sold, settled and pending commission,
  the average per sample and the best three. A video that returned several samples counts once; LIVE returns,
  incomplete links and videos without imported orders are named as left out.
- Analytics: a LIVE section lists the latest ten sessions of the viewed range with their orders, commission,
  number of products and best product.
- Analytics: below the LIVE sessions, products sold through both LIVEs and videos show which way earned more per
  session or video with orders, for up to five products with at least three orders each way.
- Samples: under the returned results, up to three shops whose samples paid best per sample, with other products of
  each shop that already earned and have no sample of that name.

## v3.5.0 - 2026-12-25

**A year at a glance, reminders outside the app, and pages that say what to do next.**

- Dashboard: a calendar shows the commission of every day since the first import (up to twelve months; a narrow
  screen shows the latest weeks), with your record day marked. The target card says about how many orders a day
  the target still needs, the action center names a product whose orders are refused far more often than the
  rest, and pending commission gets an estimated arrival.
- Dashboard: a month recap tells a finished month in six short panels (commission, target, best day, product,
  longest run, money received) and saves it as a portrait image, with amounts or account names left out if you
  want. The first week of a month invites you to it.
- Analytics: a new section shows which videos still earn, how long a video keeps earning and which weekdays
  and hours did better. A product of the ranking opens with its figures, days, videos and samples.
- Samples: a sample can be returned on LIVE. It meets the criteria at once, with no three days to keep a video up,
  and one LIVE returns several samples together. While you are LIVE the page times ten minutes in the bag for each
  product and marks the ones that qualify. A sample can be planned for a LIVE, and a return can be undone.
- Samples: when a video that went up in the sample's own days already sold the same product, the sample says it looks
  returned and one tap fills in the video and its time. Nothing is saved before you agree.
- Trend chart: when the period before is fully imported, a dotted line shows the same days of it behind the
  current one, for all four figures, and the tooltip names the matching day.
- Trend chart: a day can carry a short note (a campaign, a live session, a price cut). It is marked on the chart,
  shown in the tooltip and listed under it, synced to your devices and shared by all accounts.
- Restoring a backup compares each remembered column match by its own edit time, so a newer one in the cloud is
  no longer replaced.
- Trend chart: the mark of a missed day no longer disappears from the first day at some screen widths.
- Samples: a full TikTok video link fills in the posting time.
- Samples: the Android app can remind you once a morning about samples that are due soon or late but can still
  be posted (off until you turn it on; it plans 14 days ahead, so open the app now and then). The Windows app and
  the browser can save the open deadlines as a calendar file with alarms. A posted sample shows what its video
  earned.
- Samples: next to what to post first, one line names the part of the day whose videos sold better for that
  account. It needs at least ten videos on each side and a difference beyond chance; otherwise it stays hidden.
- Analytics: products and shops that rose or fell are ranked, the product and shop tables show the commission
  rate each one really paid, and money received is listed by settlement month.
- One switch hides every amount on screen, for recordings and screenshots.
- Imports ask for the account, accept dropped files and let a failed file be sent again. Each file lists its new
  and updated lines, status changes and the commission they moved; the whole upload sums them up in orders.
- Orders: long names no longer push the money out of view, the toolbar takes one row and the first order starts
  on the first phone screen.
- KPI editing keeps typed values, groups digits, saves on Enter and can remove a KPI. A single account's own
  KPI now drives the dashboard.
- A running period is compared with the same days of the period before, and the share of refused orders no
  longer counts refunds twice.
- Faster: changing the period no longer recomputes twelve months of history, saving a KPI no longer reloads
  the order history, and imported data is unpacked in about half the time.
- The app says when it is offline, waits for the first answer instead of offering a new setup, and offers a
  retry when a page fails to load.
- Android: opening a page from the More sheet no longer leaves an empty screen; the data of a page, asked for ahead of
  the tap, was not found in the app.
- Voice control and screen readers: quick search, account links and the days of the sample calendar carry the words
  shown on them in their spoken name.

## v3.4.0 - 2026-12-18

**Streaks and personal records, renamed TikTok columns you can match yourself, and smoother page changes.**

- Dashboard: a new "streaks and records" card shows the current and longest run of days with orders and
  your best commission day, best month and best order day, with a "new record" badge when the latest day or
  month beats them. A month record is only claimed against earlier months that are complete. Hide it or move
  it in the dashboard settings like any other card; older app versions keep your existing layout.
- Imports: when TikTok renames a column of the export, the app asks which column holds that field instead of
  refusing the file. Money columns are always chosen by you, and a match you confirm is remembered for the
  next export with the same header.
- Pages fade in briefly after you move to another page (off when the system asks for reduced motion).
- CI: the Android runtime smoke waits for the app page instead of reading its address once.

## v3.3.2 - 2026-12-18

**Security fixes and a polish pass.**

- Security: Capacitor 8.7.1 on Android for
  [GHSA-7h4g-wwcm-g79w](https://github.com/ionic-team/capacitor/security/advisories/GHSA-7h4g-wwcm-g79w)
  (critical; the app embeds no frames, so it was not reachable in practice), and Next.js 16.5.3 for
  [GHSA-v7pf-f7p7-pj9g](https://github.com/vercel/next.js/security/advisories/GHSA-v7pf-f7p7-pj9g).
- Sign-in stays signed in more reliably: Firebase 13.5.1 keeps refreshing the session after a temporary
  server error instead of dropping it.
- Android: an update download now gives up after 20 minutes instead of hanging on a stalled connection.
- Orders keep the toolbar and the current rows on screen while the next page or sort loads; pages that
  fail to load offer a retry and keep showing the data they already had.
- The orders CSV opens correctly in Excel with Vietnamese text, and cells that look like formulas are
  neutralized.
- Easier to see and read: stronger input borders and chart colors (WCAG 3:1), status bars colored by
  status, a title per page, a skip link, percentages written the Vietnamese way (41,2%), a tidier
  sign-in form and a "refreshing" hint on the dashboard.
- The Windows local server drops the Android paths it no longer serves since v3.3.

## v3.3.1 - 2026-12-18

**Ships the v3.3.0 changes.** v3.3.0 was never published: its release check of the Windows in-app
update read the new version a moment before the page showed it, so the release rolled itself back.
The app itself was fine. This release fixes that check and carries every v3.3.0 change below.

## v3.3.0 - 2026-12-18

**The Android app no longer carries a Python runtime.** It serves its own pages from `https://localhost`
and checks updates in the page.

- Android: the built-in Python server (Chaquopy) is gone, which makes the APK smaller.
  Because the app's web address changed, sign in once more after this update; the app downloads its
  web files and your cloud data again. Make sure the phone is online when it updates, so any change
  made offline reaches the cloud first.
- Android updates are checked in the page against the same signed feed and pinned Ed25519 keys as
  before. The app accepts only this repository's release asset for that version, and checks its size,
  SHA-256 and package name again before Android's installer opens.
- A phone that still holds v2.x data that never moved keeps the file untouched and keeps showing the
  "do not uninstall" notice, also when the file is damaged.
- Windows is unchanged.

## v3.2.0 - 2026-12-18

**The app is cloud-only now.** Reports, imports, samples, targets and settings come only from the
cloud; the local server keeps just the app shell, health, version info and updates.

- Removed local mode, the local data API and the move-to-cloud flow. A Windows device that still
  holds v2.x data that never moved shows a notice with the steps: install
  [v3.1.0](https://github.com/huuhungn/affiliate-report/releases/tag/v3.1.0), sign in, move the data,
  then update again. On a phone the notice says not to uninstall the app, because Android deletes the
  local database with it. Devices that do not need the old data can hide the notice.
- The old database file is opened read-only to detect this and is never modified, moved or deleted.
- The update page works without signing in, so a sign-in or cloud problem never blocks installing a
  fix.
- Removed the Python report engine and its pandas, openpyxl and SQLAlchemy dependencies, which makes
  the installer and the APK smaller.

## v3.1.0 - 2026-12-18

**The old device-to-device tools are gone now that data lives in the cloud.**

- Removed `.affsync` sync packages, sending Excel files from the phone through pairing (same Wi-Fi or
  the Cloudflare relay), the shared-server mode (OIDC sign-in with PostgreSQL), and Reset Data with
  backup restore, together with the Data, Devices and sync, and Users settings pages. Cloud backup,
  restore and delete-my-data on the cloud settings page replace them.
- A device that still holds old local data can move it to the cloud exactly as in v3.0.0. The data it
  exports is now protected by a CSRF token as well as the loopback check.
- The local server no longer accepts cross-origin requests unless a developer turns them on.
- The offline cache and the Windows and Android release checks now cover the sign-in and cloud pages.

## v3.0.0 - 2026-12-18

**Sign in once and see the same data on the computer and the phone.** Data now lives in the cloud
(Firebase Auth and Cloud Firestore on the free plan) instead of a separate SQLite file on each device.

- The app opens on a sign-in page: Google, or email and password with a verified email. Only emails
  on the allowlist can sign in, and each account sees only its own data, enforced by Firestore
  Security Rules.
- A device that already holds data moves it to the cloud on first sign-in: it writes a safety copy to
  `data\pre-migration` first, uploads every import, sample, account, target and preference, then
  replays the reports with the old code and compares them month by month and sample by sample before
  it calls the move finished. Running it again is safe; it never uploads a file twice.
- Imports, undo, samples, targets and settings sync between devices within seconds and keep working
  offline; edits made offline go up when the connection returns.
- Settings has a cloud page to download a full backup file, restore it, and delete all of your cloud
  data after typing a confirmation phrase.
- When the free daily quota runs out, the app keeps showing what it already has, says when the quota
  resets (15:00 Vietnam time, 14:00 while the US is on daylight saving time) and resumes by itself.
- Android signs in with Google through the system account picker and downloads Excel reports through
  the system save dialog.
- After a finished move the old local database is frozen and stays on disk untouched. Local mode is
  still reachable from the sign-in page in this release; v3.1.0 removes `.affsync` sync, phone pairing
  and data reset.

## v2.9.1 - 2026-12-17

**Sample reminders follow your data at once.**

- The sample count on the menu updates right after a data reset or restore, a sync import or an account change,
  instead of on the next page change.
- The dashboard's sample alert, when the dashboard is scoped to one account, opens the sample board
  already filtered to that account.
- Opening the sample board asks the server for the list once instead of twice, and the dashboard
  redraws only its to-do list, not every chart, when the sample countdown ticks each minute.

## v2.9.0 - 2026-12-17

**Free samples sync between devices and remind you outside their page.**

- `.affsync` packages now carry the sample board. Samples merge on their own: the newer edit or
  deletion wins, with no conflict to choose, and a deleted sample does not come back from an older
  package. A package that carries samples needs v2.9.0 or later on the receiving device; a device
  with no samples still writes packages older versions can open. A sample edited while a device's
  clock ran more than a day ahead is pulled back to the real time on that device's next export.
- The "Hàng mẫu" menu entry shows a red count of samples overdue or due within 3 days, in the
  sidebar, the collapsed rail and the phone bar, and the dashboard lists them first among the
  things to do, naming the sample to post first.
- Overdue samples show how long is left of the 28 days TikTok allows for posting late; past that
  window they stop counting as urgent.
- An account with 5 or more open samples, none posted and at least one overdue is flagged, since
  TikTok may block it from requesting new samples until it posts.
- Deleting an account through a sync package now also removes that account's samples.

## v2.8.0 - 2026-12-17

**Free samples: posted or not, with the time it went up.** The sample board is reworked around what
matters when many samples across several accounts are due:

- Samples are either not posted or posted; the "filmed" step is gone, and samples marked filmed
  before read as not posted.
- Marking a sample posted asks when the video went up (now by default, never in the future), with
  an optional video link. The board then says whether it went up on time or how late, and shows a
  progress bar for the 3 days the video must stay up (day 1/3, time left) before it counts as done.
  The posting time can be corrected later, or the sample moved back to not posted.
- A priority panel at the top names how many videos are urgent (overdue, 3 days or less, 4 to 5
  days), the sample to do first with a one-click posted button, the daily pace to keep, and ranks
  accounts by risk; clicking an account filters the board to it.
- Deadlines are picked on a month calendar instead of the browser's date field. Days that would be
  red or amber are tinted and each day shows how many open samples are already due then, so new
  deadlines can be spread out. The time is two 24-hour selects (no AM/PM). The +7, +14 and +21 day
  shortcuts are gone, and no date is preselected.
- One color scale across the page: solid red for overdue, red for 3 days or less, amber for 4 to 5
  days, blue while a posted video must stay up, green once done; every color comes with a label.

## v2.7.2 - 2026-12-17

**TikTok exports import again.** Exports downloaded from TikTok since mid-December 2026 were
rejected with "file is missing 4 required columns", because TikTok renamed its estimated and final
income tax and VAT columns. The renamed columns are now read under their old names, so orders
already imported keep matching. A tax column that goes missing in a later export is read as empty
instead of rejecting the file, since no report uses those columns.

## v2.7.1 - 2026-12-16

v2.7.0 was tagged but never published: a security advisory for a web build dependency
(semver, GHSA-rfgr-cjwv-66j6) appeared while it was being released. This release pins the patched
versions and is otherwise the same.

**Free sample deadlines.** A new page, Hàng mẫu (in the sidebar under Vận hành, and under Thêm on a
phone), tracks the products you received as free samples and the deadline for posting a video
about each one.

- Add samples for an account with a deadline date and time. Paste a whole list, one product per
  line, to add them all with the same deadline; +7, +14 and +21 day shortcuts fill in the date.
- The list is ordered by deadline: overdue samples first, then one group per day (today, tomorrow,
  then the weekday and date). Each sample shows a countdown such as "2 days 13 hours left" that
  follows the device clock and updates on its own while the page is open.
- A sample turns red when 3 calendar days or fewer are left (or it is overdue) and amber at 4 to 5
  days, always with a text label next to the color. The counts at the top also filter the list.
- Mark each sample not filmed, filmed or posted. Posted samples move to their own list with the
  posting time, whether it was on time, the video link and how long the video should stay up
  (3 days). Edit a sample to rename it, move it to another account, change or extend the deadline
  by 7 days, add a note or delete it.
- The page shows how many videos a day you need to keep every open deadline, and how many posted
  videos were on time.
- Owners and operators can add and change samples; viewers see the samples of their accounts.
  Deleting an account deletes its samples, and the delete preview counts them.
- Samples live on the device where you enter them: they are not part of the `.affsync` package yet.
  Restoring a backup made before this version keeps the samples you have for the accounts that
  backup contains.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.

## v2.6.6 - 2026-12-06

**Overview page.** The overview page shows its figures sooner. It used to wait about 0.3 seconds
after the page frame appeared before it even started loading them, and since v2.6.3 often about
0.6 seconds. It now starts right away. On a clean Windows machine, opening the overview page again
now shows the figures in about 0.4 seconds instead of 0.9, and the first open takes about 0.6
seconds instead of 0.8. Nothing on screen changes.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.
- A source install whose Python packages were installed between 17:20 and 21:25 UTC on 2026-12-04
  (00:20 to 04:25 on 2026-12-05, Vietnam time), when FastAPI 0.165.1 and opentelemetry-api 1.46.0
  were both the newest versions, has failed every request since, and installing the requirements
  again no longer repairs it: run `.\.venv\Scripts\python.exe -m pip install -U fastapi` once.

## v2.6.5 - 2026-12-06

**Maintenance.**

- The page shown for an address that does not exist, such as a mistyped one, no longer sends the
  three early requests that v2.6.3 added to speed up the first load (the signed-in user, the app
  information and the display settings). That page never starts the app, so it never used the
  answers. Nothing on screen changes, and every other page still sends them early.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.
- A source install whose Python packages were installed between 17:20 and 21:25 UTC on 2026-12-04
  (00:20 to 04:25 on 2026-12-05, Vietnam time), when FastAPI 0.165.1 and opentelemetry-api 1.46.0
  were both the newest versions, has failed every request since, and installing the requirements
  again no longer repairs it: run `.\.venv\Scripts\python.exe -m pip install -U fastapi` once.

## v2.6.4 - 2026-12-06

**Orders page.** Since v2.6.3, a link past the last page moves to the last page. If, in the same
window, you had opened a page while it was past the end, for example from an old link, and orders
were then added on another device, the next-page button could open that page and jump straight back
once, because the move used the order count from that earlier look; only a second click worked. The
page now waits for the current order count before it moves. If that check fails, the error now
shows and the page stays where it is, instead of moving on the older count.

**Under the hood.** In the Windows builds, FastAPI is updated to 0.165.2 and opentelemetry-api to
1.46.1; the Android app is unchanged. Both projects fixed the problem that made v2.5.0 hold
opentelemetry-api below 1.46, so that hold is lifted. The Windows builds still install the exact,
hash-checked packages that CI tested.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.
- A source install whose Python packages were installed between 17:20 and 21:25 UTC on 2026-12-04
  (00:20 to 04:25 on 2026-12-05, Vietnam time), when FastAPI 0.165.1 and opentelemetry-api 1.46.0
  were both the newest versions, has failed every request since, and installing the requirements
  again no longer repairs it: run `.\.venv\Scripts\python.exe -m pip install -U fastapi` once.

## v2.6.3 - 2026-12-05

**Faster first load over slow connections.** As soon as the first screen is drawn, the page now asks
for the signed-in user, the app information and the display settings while the app code is still
downloading, and the app uses those answers instead of asking again once it starts. In the same lab
test as v2.6.2 (processor slowed 4x, slow 4G network), the dashboard, orders and analytics content
appeared earlier in every run, typically by about 0.4 to 1.1 seconds (single runs ranged from 0.2 to
2.0 seconds earlier), and the first screen appeared at about the same time as before. On a slow
connection the app's loading card is now often skipped. As with v2.6.2, this helps when the page is
opened over a network, such as the optional shared web on a phone. On a fast computer the same test
showed no clear gain, and the Windows and Android apps, which load the page from the same device,
were not measured. If one of these early requests fails, for example because the sign-in has
expired, the app asks again as it did before.

**Repeat visits.** The app's script, style and font files now stay in the browser cache without being
checked again on every load. A file that changes in a new version gets a new name, and the pages
themselves are still checked on every load, so an update still shows at once. The saving was not
measured.

**Orders page.** A link to a page number past the last page, such as an old bookmark or a page that
an undo emptied, now opens the last page with its orders instead of an empty page. Back then returns
to where you came from. This replaces the last sentence of the v2.6.2 orders note: the button that
downloads the page as CSV now says why it does nothing only when the filter has no orders at all.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.

## v2.6.2 - 2026-12-05

**Faster first load over slow connections.** The first screen now preloads only the one bold font
weight it uses (2 font files instead of 10), so the page styles finish loading sooner and the app
code can start sooner. In a lab test that emulates a slow phone (processor slowed 4x, slow 4G
network), the first screen and the dashboard, orders and analytics content appeared about 0.7 to
0.9 seconds earlier. This helps most when the page is opened over a network, such as the optional
shared web on a phone; the Windows and Android apps load the page from the same device, where the
gain was not measured. The other font weights load when they are first needed, shown in a similar
stand-in font until then; the measured layout shift stayed as small as before.

**Orders page.** On a page with no rows, the button that downloads the page as CSV is now reachable
by keyboard and screen readers and says why it does nothing, like the Excel export and copy order
ids buttons above it. This also covers a page number past the last page.

**Windows updates.** The app now waits up to 60 seconds, not 30, for the update helper to confirm
that it started, so a slow machine is less likely to stop the update at that step. If the helper
really does not start, the error now appears after about a minute instead of 30 seconds. The wait
runs in the version being replaced, so it applies when the machine is already on v2.6.2 or later;
the update to v2.6.2 itself still waits 30 seconds.

**Maintenance.**

- The app information the page loads at start no longer includes two internal fields behind the
  KPI help text that were never shown. Nothing on screen changes.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.

## v2.6.1 - 2026-12-05

**Target pace counts the right days and the right target.**

- A range that starts later this month now counts its first day among the days left, so the
  amount needed per day is no longer too high (10 to 20 December viewed on 2 December: 11 days,
  not 10).
- When the only active account is picked in the account filter, the pace rows, the trend's daily
  target and the daily report export now use that account's own target in every month where it
  has one, instead of the all-accounts target. In months where it has no target of its own the
  all-accounts target stays, and the dashboard ring, the copied summary and the summary image now
  show that target too instead of none. Results for all accounts, for several accounts and for one
  account among several are unchanged.

**Safer undo.**

- Undo now checks that it removes exactly the import you previewed. If another tab or device
  undid it and a new import took its number in the meantime, the undo is refused, nothing
  changes and the import history refreshes. A page still open from an older version asks to be
  reloaded before it can undo.
- An undo or its preview can no longer remove or show another account's import that took over
  the number of an undone import.

**Import history.**

- Open change summaries keep their numbers on screen while they refresh after an import or an
  undo, instead of flashing a loading line that screen readers announced again. They now also
  refresh when a new import reuses the number of an undone one.
- Keyboard focus moves to the import history heading instead of being lost when the list stops
  scrolling or an undo removes the focused row.
- The undo message wraps long file names on phones.

**Summary image.**

- On Android the page says the share sheet is open only after it has really opened, and shows an
  error if Android cannot open it. A share no longer waits behind an app update download.
- When the browser refuses to share, a separate message says so instead of reporting that the
  image could not be created.
- The save and share buttons keep keyboard focus while they work.
- Expired shared images are removed when the Android app starts.

**Trend chart and tiles.**

- The selected tile series stays when the filters change.
- A day with data between days that were not imported is drawn above the target line. Its
  received dot no longer covers the commission dot, and on a missed day the missed marker takes
  the place of the commission dot, with the received dot visible on it.

**Faster on large data.** An import's change summary and its undo preview open faster on large
databases (after 40 imports of 1,500 lines: 111 to 66 ms and 79 to 24 ms). The database is
updated automatically the first time the new version starts.

**Maintenance.**

- Build tools only: minimatch 11.0.10 (GHSA-3924-r96c-gp9w). Nothing in the installed app changes.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.

## v2.6.0 - 2026-12-05

**Switch the trend chart from its tiles.** Above the commission trend on the dashboard and on
Analytics, four tiles (actual commission, actual GMV, orders and received) show the totals of the
viewed range, the same numbers as the KPI cards, and switch the chart to that series. Actual
commission keeps the received line, the daily target and the missed-day markers; the other
series draw only their own line. Days that were not imported stay gaps on every series. When the
range is longer than the 30 periods the chart draws, a note says so, because the tiles still total
the whole range. The tiles are a tab list: the arrow keys, Home and End move between them, and the
selected tile is marked by a bar, not by color alone.

**Actions and order ids in quick search.** Quick search (Ctrl+K, or the search button in the
header) now lists actions above the pages: open the import page with the file picker ready (for
users who can import) and, on the dashboard, Analytics and Orders, export the orders of the
current filter to Excel or move to this month or the previous month while keeping the other
filters. On the dashboard, while the summary block is shown, it can also copy the summary.
Pasting an order or SKU id (15 to 20 digits, spaces ignored) offers to open Orders searching for
it: the viewed period is kept, but account and status filters are not, so the order is found in
any account. The arrow keys move through the search box and the results, once you type Enter runs
the first result, and closing returns focus to where quick search was opened.

**When buyers order.** Analytics has a new order time tab: a grid of the hour of day by weekday
with the number of orders or the actual commission in each cell, darker for more, and the busiest
weekday and hour named above it. It follows the page's account, date and status filters. Times
are the export's own local time, with no time zone conversion, and orders without a time are
counted below the grid. When the grid is wider than the screen it scrolls sideways inside its
frame and says so.

**Share the summary as an image.** Next to copy summary, the dashboard can save the summary as a
PNG card to post in a chat group, or share it from the browser's share sheet where the browser
supports sharing files. In the Android app the button opens the Android share sheet. The card
shows the four headline figures, the target when one is set and the same coverage warnings as the
copied summary.
An option replaces the account names in the image with numbered accounts.

**Fixes.**

- The Windows build ships cryptography 50, which closes three security advisories in that library
  (X.509 certificate checks and PKCS#7 decryption). The app does not use those parts of it. The
  Android app keeps the version its Python runtime provides.
- The screen-reader table behind the dashboard trend chart gains the orders and GMV columns, so it
  covers every series the chart can show.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.

## v2.5.0 - 2026-12-05

**Days without an import are shown as such.** The daily commission trend now shows a day with no
imported file as "not imported", as a gap in the chart and a marked row in the table, instead of a
misleading zero. A day where only some accounts were imported says which accounts are missing.
Coverage is estimated from the first and last order date of each import. Accounts that never
imported a file are named once instead of making every day partial.

**Know when a range is fully imported.** The data trust widget on the dashboard now names the
accounts whose imports do not cover the viewed dates, with the days that are not covered, and
counts them among the accounts that need a new import. The copied summary states the same. For a
range that ended before today, an account whose imports cover it and whose lines in it are all
final (settled or ineligible) is no longer called stale in the summary.

**A daily target on the commission trend.** When the month has a daily commission target, the
commission trend draws it as a step line. Each day that missed it gets a down-pointing triangle
on its commission point, explained in the legend, and the tooltip says the daily target was not
met and by how much. The day table
gets daily target and result columns. Only fully imported, closed days are judged: a partial,
not-imported or still-open day is never called a miss, nor is any day while an account in the
scope has never imported a file. With a status filter there is no target to compare with, so none
is shown. Chart dates now read day/month on the axis and the full date in the tooltip.

**What each import changed.** After an import, and for every file in the import history, a
"view changes" panel lists the new lines and their money, the updated lines with the change
against their previous version, status changes, duplicates and lines replaced by a later import.
The numbers use the same calculation as the KPI cards.

**How the main numbers are calculated.** The main KPI cards on the dashboard and on Analytics
(actual commission, actual GMV, orders, final received and the commission rate) and the month
forecast, remaining and per-day rows have a small info button that opens a plain-language
definition and formula.

**Orders page.** The page now shows the totals of the whole filter (actual commission, actual GMV,
units sold and ineligible lines), not only of the visible page, and a button copies the filtered
order ids (up to 500, newest first) to paste elsewhere. Product and shop rows in Analytics open
their orders by exact product or shop id, so similar names no longer mix in, and each id filter
shows as a chip you can remove.

**Keyboard and accessibility.** On the trend chart, the arrow keys choose a day and Enter opens
its orders. The Excel export
button stays reachable by keyboard when the filter has no orders and says why it is unavailable.
The import history list gets a tab stop only while it scrolls.

**Fixes.**

- From this version on, the Windows update page keeps following an update when the app closes
  for the installer right after the download, instead of showing a connection error, and after a
  crash in the middle of a download it offers a retry instead of waiting forever. The update to
  this version still runs on the old page, which can show that error even though the update
  installs.
- The trend chart tooltip names the commission and the received amount separately; it used to
  label both as received.
- The dashboard no longer loads daily rows it never used, so a failing daily request can no longer
  break the whole dashboard.
- The Windows builds install the exact, hash-checked Python packages that CI tested.
- A new release of a FastAPI dependency (opentelemetry-api 1.46) made every request fail in
  builds and source installs made after it came out; it is held below that version until FastAPI
  supports it. The v2.4.0 installers were built before it and are not affected.
- Recharts, the Radix UI packages and Authlib are updated.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.

## v2.4.0 - 2026-12-02

**A fair comparison with the previous period.** The change against the previous period is now
shown only when the imports of every account in the viewed scope cover that whole period.
Coverage is estimated from the first and last order date of each import. When some accounts are
not covered, the dashboard and Analytics say the previous period was not fully imported, in a
neutral tone, instead of showing a misleading rise or drop. The dashboard names the accounts with
a gap, and when at least one account was fully imported, a link next to them compares only the
fully imported accounts with the same dates and filters in one click. On a computer the list of
accounts stays on one line with the full list in a tooltip; on a touch screen it wraps in full.

**Targets across several months.** When the viewed dates cross a month boundary, for example the
30-day quick range, the dashboard shows the progress of the whole range's target, labelled with
the number of months it covers, and the copied summary states the same target. The progress
appears once every month of the range has a target. Until then, people who can set targets get a
link for each month of the range, or one link to the first month when the range has more than
three months. The month-end forecast and pace rows are shown only when the dates stay inside one
month.

**Summaries that say what is missing.** When the scope has imported data, the copied summary also
names the accounts in scope that were never imported, and the accounts whose last import is more
than three days old, with the time of that import.

**Update channel.** Updates now come from `huuhungn/affiliate-report`, where the project lives
now. The previous addresses are kept as fallbacks for reading the update feed. A feed from any
address must carry a valid signature from the pinned key, and a downloaded file must match the
checksum in that feed. The release process confirms that the old addresses serve the same signed
files before it promotes a release.

**Fixes.**

- Import times are stored as UTC on every path (files, phone imports and data received by sync),
  also on PostgreSQL with another session time zone, and the API returns them with an explicit
  offset, including in upload and undo results.
- A range with no target and no orders in one of its months no longer reports only the other
  months' target as the whole range's target.
- Selecting some accounts now counts a month where all of them have a target but none has an
  order yet.

**Before you update.**

- Machines on v2.0.25 or older cannot update themselves to this version: install it by hand once.
  Their data stays in place. Machines on v2.0.26 and later update as usual.
- On servers that use PostgreSQL with a session time zone other than UTC, imports recorded before
  this version keep the time they were stored with; they are not converted.

## v2.3.0 - 2026-12-02

**Click a number to see the orders behind it.** Every period on the commission trend chart
(click the chart or the period link in its data table), every product and shop row of the
analytics rankings, every status in the status breakdown and every account row on the
dashboard and in analytics now opens the Orders page filtered to those orders. Product and
shop rows search by name, so a name contained in another name can bring extra orders.

**Copy summary.** A dashboard button copies a short plain-text report of the current scope
(accounts, date range, the main KPIs and when the data was last updated), ready to paste into
Zalo or any chat. When the browser blocks the clipboard, the text is shown so it can be copied
by hand.

**Data freshness per account.** The dashboard lists when each account was last imported and
the newest order date it holds, and flags accounts that have not been imported for more than
three days or never at all. The Imports page shows the same line for the selected account.

**Honest empty states.** Numbers that were never imported no longer look like zero:

- No "vs previous period" change is shown when the previous range was never imported.
- Without a target, the target block shows a neutral line (with a link to set one for owners
  and operators) instead of a 0 % ring.
- When the viewed range has no orders, the dashboard and Orders page show the range that does
  have imported orders, with one click to switch to it; Excel export is disabled at 0 rows.
- Date ranges that span several months, including the 30-day quick range, can now be applied
  from the filter form.

**Import guidance.** The Imports page explains in three steps how to export the order file
from TikTok (open by default for an account that has never been imported), and after an
import shows a notice with a link to that account's overview. When a single new file was
imported, owners and operators also get an undo button there, which still asks for
confirmation. Pairing options are explained in plain words.

**Accessibility and polish.** Account names and codes are shown on separate lines again,
touch targets are at least 42 px, success text and the quick search button meet WCAG AA
contrast and label rules, the Orders page loads 50 orders per page on phones, and the confirm
button of destructive dialogs is styled as a danger action.

**Fixes.**

- Two imports started at the same moment no longer fail with a server error the first time
  the app reads an Excel file.
- Import times are shown in local time instead of UTC (they read seven hours early in Vietnam).

## v2.2.1 - 2026-12-02

**Fresh TikTok exports import again.** TikTok's December 2026 export changed two things
at once, and both blocked imports: downloads are now named with a random ID in front
(`<uuid>_affiliate_orders_<id>.xlsx`), so the import queue skipped them, and the
personal income tax estimate column (`PIT ước tính`) was renamed, so the server rejected
the whole file as missing a column. Both formats are now accepted. Order lines that were
already imported from an older export are recognised as unchanged, so re-importing an
overlapping period does not create duplicate history.

**Security updates.**

- Android: `python-multipart` 0.0.32 and Capacitor 8.5.2.
- Web: Next.js 16.4.5, covering the critical and moderate advisories raised against 16.3.x.
- Patched transitive `glob`, `cross-spawn`, `minimatch`, `brace-expansion`,
  `@xmldom/xmldom`, `undici`, `sharp` and `zod` advisories in the Android, web and pairing
  relay toolchains.

- Internal: `.affsync` files are now round-trip tested between Android and desktop.

## v2.2.0 - 2026-08-17

**Commerce OS interface.** The whole app was redesigned for desktop, tablet and phone:
an adaptive app shell, a dashboard that leads with performance and target progress, and
task-focused Orders, Imports, Targets, Accounts and Settings pages. KPI formulas,
de-duplication, permissions and the API are unchanged. Pages load faster on phones thanks
to lazy-loaded routes and charts and compressed responses.

**Cross-account overlap warning.** When a file shares order and SKU lines with another
affiliate account, the import result now warns about it, which usually means the wrong
account was selected. The file is still imported so no data is lost.

## v2.1.4 - 2026-08-15

**The import page only accepts TikTok exports.** Files must be `.xlsx` and named
`affiliate_orders*`, checked both in the browser and on the server, so a wrong file is
caught with a clear reason instead of a confusing column error.

- Consistent Vietnamese wording across the app, and technical error details are no longer
  shown to users.
- Touch targets raised to 44 px where they were still too small.
- Targets no longer show "not set" right after saving.
- Account creation shows the real error and accepts more characters in TikTok usernames.
- Losing the connection is shown separately from needing to sign in again.
- Caches are cleared after an update on both desktop and Android.
- The experimental Android folder auto-sync was removed: choosing a folder and an
  account was more trouble than picking files by hand.

## v2.1.3 - 2026-08-15

**Biểu tượng ứng dụng mới, dùng chung cho cả máy tính và điện thoại.** Trước đây bản
Windows và bản Android mang hai icon khác hẳn nhau vì Android vẫn giữ nguyên icon mặc
định của bộ công cụ. Nay cả hai vẽ từ cùng một bản thiết kế: ba cột biểu đồ tăng dần và
một đồng xu, theo đúng màu của ứng dụng.

**Bản cài trên máy không còn bày những thứ không dùng tới.** Máy cá nhân chỉ có một người
dùng nên nút Đăng xuất không đăng xuất được gì, trang Người dùng không có ai để phân vai,
còn ô hiển thị vai trò chỉ lặp lại điều đã biết. Ba mục đó được ẩn đi. Bản triển khai dùng
chung nhiều người vẫn giữ đầy đủ.

**Dễ bấm hơn trên điện thoại.** Dòng "Chi tiết" của mỗi đơn hàng trước đây chỉ cao 24 px,
thấp hơn nhiều so với ngưỡng chạm thoải mái; mỗi trang đơn hàng có khoảng 92 chỗ như vậy.
Nút trong phần tuỳ chỉnh trang chủ và ô chọn số dòng cũng bị hụt tương tự. Tất cả đã được
nâng lên 44 px.

- Sửa lỗi thanh tiến độ tải bản cập nhật bị một luật CSS khác cắt cụt còn 8 px, khiến nhãn
  và số byte bị che mất.
- Nội bộ: phiên bản nay chỉ khai ở một nơi và các chỗ còn lại được sinh tự động, nên không
  còn cảnh sót một file khi phát hành.

## v2.1.2 - 2026-08-14

**Trang Cập nhật ứng dụng nói đúng chuyện đang xảy ra.** Trước đây tiến trình của lần cập
nhật trước còn sót lại trên đĩa vẫn được vẽ ra như đang chạy, nên máy đã ở bản mới nhất mà
vẫn thấy timeline và thanh tiến độ 100% của một phiên bản cũ hơn. Nay phiên bản đang chạy
là nguồn thông tin chính; tiến trình cũ chỉ còn là dự phòng và chỉ hiện khi thật sự liên quan.

Mỗi trạng thái có đúng một hành động chính: đang kiểm tra, đã mới nhất, có bản mới, cần cài
thủ công, đang cập nhật, đang kết nối lại, vừa hoàn tất, lỗi và mất kết nối. Timeline chỉ
hiện khi đang cập nhật hoặc vừa xong, thanh tiến độ chỉ hiện lúc đang tải.

- Sửa lỗi thanh tiến độ tải bị cắt cụt còn 8 px: một luật CSS của biểu đồ trang chủ vô tình
  áp lên hộp tiến độ của trang cập nhật, khiến nhãn và số byte bị che, còn dòng đếm byte bị
  tô thành một thanh màu. Đã tách riêng và bổ sung kiểm thử chống tái diễn.
- Bổ sung dung lượng gói cài vào thông tin bản phát hành, kèm ghi chú phiên bản và chi tiết
  xác minh Ed25519/SHA-256 thu gọn.
- Máy Android được gate riêng, không còn lộ điều khiển cập nhật dành cho Windows.

## v2.1.1 - 2026-08-14

- Bỏ gate điện thoại Android vật lý theo xác nhận của chủ dự án; vẫn giữ emulator API 24/36, APK signing và synthetic same-key upgrade.
- Sửa race thay `update-status.json` trên Windows khiến updater bootstrap đôi lúc không kịp ghi handshake khi giao diện đang poll trạng thái.
- Người dùng đang ở v2.0.25 phải tải `AffiliateReportSetup-v2.1.1.exe` và cài đè thủ công. Auto-update thật từ v2.0.29 lên v2.1.1 đã đạt 5/5; direct installer upgrade từ v2.0.25 vẫn được kiểm tra giữ dữ liệu.
- Giữ `v2.1.0` ở draft sau khi gate auto-update thật phát hiện lỗi, không di chuyển hoặc tái sử dụng tag đã tạo.

## v2.1.0 - 2026-08-14

**Gửi tệp từ điện thoại ngay cả khi không cùng Wi-Fi.** Trang Nhập dữ liệu nay có hai
lựa chọn rõ ràng: **Cùng Wi-Fi** tiếp tục dùng listener LAN ngắn hạn như trước, còn
**Khác mạng** dùng Cloud Pairing Relay tại `aff-report.huuhungn.io.vn`. Bạn bè cài app
không cần tài khoản Cloudflare, không phải mở port và không phải cấu hình Cloudflare
Tunnel.

Với Cloud Pairing, trình duyệt điện thoại mã hóa tệp bằng AES-256-GCM trước khi gửi.
Cloudflare chỉ giữ bản mã hóa tạm thời trong R2; khóa giải mã nằm trong mã QR và bộ nhớ
của ứng dụng desktop. Phiên chỉ dùng một lần, tự hết hạn sau 5 phút và bản mã hóa được
xóa ngay khi nhập xong hoặc bằng tác vụ dọn quá hạn.

Đường LAN và đường cloud đều đưa tệp qua đúng pipeline nhập hiện có, nên giới hạn tệp,
kiểm tra định dạng, chống trùng, lịch sử lần nhập và versioning không đổi. Khi custom
domain tạm thời không khả dụng, ứng dụng tự thử endpoint `workers.dev` dự phòng của cùng
Worker.

## v2.0.29 - 2026-08-13

**Ứng dụng đổi tên thành Affiliate Report.** Tên cũ chứa nhãn hiệu TikTok nên đổi sang tên trung tính. Ứng dụng vẫn đọc đúng tệp Excel TikTok Shop xuất ra như trước — không đổi gì về cách dùng.

Thư mục cài, tên tệp cài đặt và tên tệp dữ liệu đều đổi theo. Dữ liệu của bạn được chuyển sang chỗ mới tự động khi mở app lần đầu, và bản cũ vẫn được giữ lại nguyên vẹn làm dự phòng — không xoá gì.

Tệp Excel xuất ra từ trang Đơn hàng và Tổng quan cũng đổi tên tương ứng.

## v2.0.25 - 2026-08-13

**Cảnh báo “110 vấn đề” thật ra không có vấn đề nào.** Trang Phân tích lâu nay đếm mọi đơn chưa được TikTok quyết toán là “vấn đề dữ liệu”. Đó là tình trạng bình thường — TikTok để trống ngày quyết toán cho tới khi trả tiền. Kiểm trên toàn bộ dữ liệu của bạn: cả 1.171 dòng bị cảnh báo đều thuộc loại này, không có lỗi thật nào.

Nay ô Chất lượng dữ liệu chỉ đếm những thứ thật sự bất thường, còn số đơn đang chờ hiện riêng như một thông tin. Con số ở đầu trang cũng bằng đúng tổng các mục liệt kê bên dưới — trước đây hai chỗ tính theo hai cách khác nhau nên không bao giờ khớp.

**Chuẩn bị đổi tên ứng dụng.** Bản này chưa đổi gì bạn nhìn thấy, nhưng nó dạy ứng dụng cách nhận ra chính mình sau khi đổi tên, và tự chuyển dữ liệu sang chỗ mới khi cần. Cần cài bản này trước khi bản đổi tên đến, nếu không máy sẽ không cập nhật được nữa.

## v2.0.24 - 2026-08-13

**Bảng nội dung giờ mới dùng được.** Bảng “Nội dung chuyển đổi” ở trang Phân tích trước đây hiện 20 dòng đều ghi “Video”, không phân biệt được dòng nào với dòng nào. Nay mỗi dòng hiện đúng ID nội dung, đối chiếu được với TikTok.

**Thấy ngay đâu là nguồn thu chính.** Ba bảng xếp hạng sản phẩm, cửa hàng và nội dung nay ghi rõ nhóm dẫn đầu chiếm bao nhiêu phần trăm hoa hồng, và mỗi dòng có tỷ trọng riêng. Trên dữ liệu của bạn, 3 sản phẩm đầu chiếm 62% — con số đó trước đây phải tự nhẩm.

**Trang Tổng quan và Phân tích dễ đọc hơn.** Mỗi trang nay có một chỉ số chính nổi bật thay vì bốn ô ngang hàng, phần mục tiêu gộp lại thành một khối liền mạch, và biểu đồ có chú giải. Các nhãn tiếng Anh còn sót ở trang Phân tích đã chuyển hết sang tiếng Việt.

**Mã QR gửi tệp hiện nhanh hơn.** Phần hiển thị mã nhẹ đi đáng kể, không ảnh hưởng cách dùng.

## v2.0.23 - 2026-08-13

**Gửi tệp từ điện thoại xong, máy tính tự hiện ngay.** Trước đây phải tự tải lại trang mới thấy lần nhập vừa rồi trong danh sách. Nay trang Nhập dữ liệu tự cập nhật trong vòng vài giây sau khi điện thoại gửi xong.

**Sửa lỗi hộp xác nhận nằm lệch góc.** Hộp hỏi trước khi cài bản cập nhật hiện ở góc trái trên màn hình thay vì giữa. Nay căn giữa đúng, và có phép kiểm tự động canh chừng để không lệch lại.

## v2.0.22 - 2026-08-13

**Sửa lỗi: mã QR không quét được.** Ảnh mã QR bị cắt mất phần rìa phải và rìa dưới, trong đó có những ô vuông định vị mà camera dựa vào để nhận ra đây là mã QR. Nhìn bằng mắt vẫn giống một mã QR bình thường nên rất khó nhận ra, nhưng điện thoại quét mãi không lên.

Nay ảnh hiển thị đầy đủ và to hơn cho dễ quét. Nếu vẫn không quét được, bạn có thể gõ tay địa chỉ hiện ngay dưới mã.

## v2.0.21 - 2026-08-13

**Sửa lỗi: cổng ghép cặp không tự đóng.** Ở v2.0.20, khi mã QR hết hạn, đường nhận tệp chỉ được đóng vào lúc bạn mở lại trang Nhập dữ liệu. Đóng tab trình duyệt là không còn gì kích hoạt việc dọn, nên cổng đó nằm mở trên mạng cho tới khi tắt ứng dụng — trái với điều bản trước mô tả.

Không rò rỉ dữ liệu: mã đã hết hạn nên mọi yêu cầu gửi tới đều bị từ chối, cổng chỉ trả về lỗi. Nhưng để một cổng nằm mở mà không có lý do là sai, nên nay nó tự đóng đúng lúc mã hết hạn, không phụ thuộc vào việc bạn có mở trang hay không.

## v2.0.20 - 2026-08-13

**Gửi tệp từ điện thoại bằng mã QR.** Bản trước đã có thư mục nhập tự động; bản này giải quyết nốt trường hợp không dùng dịch vụ đồng bộ nào. Vào trang **Nhập dữ liệu**, bật **Gửi tệp từ điện thoại**, quét mã QR, chọn tệp Excel — tệp đi thẳng vào máy tính, không phải chép qua cáp hay gửi qua Zalo.

Mặc định tắt, và tắt nghĩa là không có cổng nào mở trên mạng. Khi bật, ứng dụng dựng một đường nhận tệp riêng, tách khỏi ứng dụng chính: mã QR chứa vé dùng **một lần**, sống **5 phút**, và ngoài đường nhận tệp thì không có gì khác lộ ra mạng. Tệp gửi lên đi qua đúng đường nhập cũ nên vẫn giới hạn 20 MB, vẫn chặn tệp trùng.

Điện thoại cần cùng mạng Wi-Fi với máy tính.

**Database nhẹ đi 41%.** Mỗi đơn hàng trước đây được lưu nguyên chuỗi dữ liệu gốc ở hai nơi khác nhau, giống hệt nhau từng ký tự. Nay chỉ giữ một bản. Database 45,7 MB rút còn 26,3 MB mà không mất gì: số đơn, doanh thu, hoa hồng, lịch sử phiên bản và chức năng hoàn tác lần nhập đều nguyên vẹn. Ứng dụng tự dọn khi mở lần đầu sau khi cập nhật.

## v2.0.19 - 2026-08-13

**Thả tệp vào thư mục, ứng dụng tự nhập.** Bạn xuất tệp TikTok trên điện thoại rồi phải chuyển sang máy tính mới nhập được — đó là bước cực nhất trong cả quy trình. Nay có thêm một thư mục nhập tự động:

```
...\AffiliateReport\data\inbox\<MÃ ACCOUNT>```

Chép tệp `.xlsx` vào thư mục con mang tên account là xong. Ứng dụng quét mỗi 15 giây, nhập rồi dời tệp sang `.done`; tệp lỗi sang `.failed` kèm ghi chú lý do. Đường dẫn thật hiện ngay trên trang **Nhập dữ liệu**.

Cách dùng đáng giá nhất: cắm thư mục đó vào Google Drive, OneDrive hoặc Syncthing. Điện thoại lưu tệp xong là máy tính tự nhập, không phải chuyển tệp thủ công nữa.

Thả lại đúng tệp cũ không làm dữ liệu nhân đôi — ứng dụng vẫn nhận ra tệp đã nhập như khi tải lên bằng trình duyệt. Tệp đang được đồng bộ dở sẽ được để nguyên chờ lượt sau, không bị đọc nửa chừng.

## v2.0.18 - 2026-08-13

Các bản từ 2.0.12 đến 2.0.17 đều không phát hành được nên chưa từng tới máy nào; toàn bộ nội dung của chúng nằm trong bản này.

**Tải gói cập nhật không còn hỏng vì một cú rớt mạng.** Gói cài nặng khoảng 46 MB; trước đây chỉ cần một lần đứt kết nối là cả bản cập nhật dừng lại và bạn phải tự bấm **Thử lại**. Giờ ứng dụng tự tải lại vài lần trước khi báo hỏng. Nếu thật sự không tải được thì vẫn báo như cũ.

**Mọi thứ về một kho duy nhất.** Trước đây bản cài và thông tin cập nhật nằm ở một kho riêng, tách khỏi mã nguồn. Từ bản này chỉ còn một nơi. Bạn không phải làm gì; chữ ký vẫn được kiểm tra y như cũ.

**Tổng quan gọn lại một phần ba.** Những khối gần như luôn im lặng co lại còn một dòng có số tóm tắt, bấm vào mở ra đầy đủ như cũ — trung tâm hành động khi không có cảnh báo, dòng tiền đối soát khi không còn dòng chờ, độ tin cậy dữ liệu khi mọi chỉ số bằng 0, đóng góp theo tài khoản khi bạn chỉ có một tài khoản.

Nhắc thiết lập khi chỉ còn sót một bước nay là một dòng, thay vì cả khung ba bước với hai dấu "Hoàn tất". Biểu đồ xu hướng dùng hết chiều ngang.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%.

## v2.0.17 - 2026-08-13

Các bản từ 2.0.12 đến 2.0.16 đều không phát hành được nên chưa từng tới máy nào; toàn bộ nội dung của chúng nằm trong bản này.

**Tải gói cập nhật không còn hỏng vì một cú rớt mạng.** Gói cài nặng khoảng 46 MB; trước đây chỉ cần một lần đứt kết nối là cả bản cập nhật dừng lại và bạn phải tự bấm **Thử lại**. Giờ ứng dụng tự tải lại vài lần trước khi báo hỏng. Nếu thật sự không tải được thì vẫn báo như cũ — thử lại là để vượt sự cố thoáng qua, không phải để giấu lỗi.

**Mọi thứ về một kho duy nhất.** Trước đây bản cài và thông tin cập nhật nằm ở một kho riêng, tách khỏi mã nguồn. Từ bản này chỉ còn một nơi. Bạn không phải làm gì; chữ ký vẫn được kiểm tra y như cũ.

**Tổng quan gọn lại một phần ba.** Những khối gần như luôn im lặng co lại còn một dòng có số tóm tắt, bấm vào mở ra đầy đủ như cũ — trung tâm hành động khi không có cảnh báo, dòng tiền đối soát khi không còn dòng chờ, độ tin cậy dữ liệu khi mọi chỉ số bằng 0, đóng góp theo tài khoản khi bạn chỉ có một tài khoản.

Nhắc thiết lập khi chỉ còn sót một bước nay là một dòng, thay vì cả khung ba bước với hai dấu "Hoàn tất". Biểu đồ xu hướng dùng hết chiều ngang.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%.

## v2.0.16 - 2026-08-13

Các bản từ 2.0.12 đến 2.0.15 đều không phát hành được nên chưa từng tới máy nào; toàn bộ nội dung của chúng nằm trong bản này.

**Mọi thứ về một kho duy nhất.** Trước đây bản cài và thông tin cập nhật nằm ở một kho riêng, tách khỏi mã nguồn. Từ bản này chỉ còn một nơi. Bạn không phải làm gì — bấm cập nhật như thường lệ, chữ ký vẫn được kiểm tra y như cũ.

**Tổng quan gọn lại một phần ba.** Những khối gần như luôn im lặng co lại còn một dòng có số tóm tắt, bấm vào mở ra đầy đủ như cũ — trung tâm hành động khi không có cảnh báo, dòng tiền đối soát khi không còn dòng chờ, độ tin cậy dữ liệu khi mọi chỉ số bằng 0, đóng góp theo tài khoản khi bạn chỉ có một tài khoản.

Nhắc thiết lập khi chỉ còn sót một bước nay là một dòng, thay vì cả khung ba bước với hai dấu "Hoàn tất". Biểu đồ xu hướng dùng hết chiều ngang.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%. Không thông tin nào bị xoá, không khối nào đổi chỗ, màu sắc giữ nguyên.

## v2.0.15 - 2026-08-13

Các bản 2.0.12, 2.0.13 và 2.0.14 đều không phát hành được nên chưa từng tới máy nào; toàn bộ nội dung của chúng nằm trong bản này.

**Mọi thứ về một kho duy nhất.** Trước đây bản cài và thông tin cập nhật nằm ở một kho riêng, tách khỏi mã nguồn. Từ bản này chỉ còn một nơi. Bạn không phải làm gì — bấm cập nhật như thường lệ, chữ ký vẫn được kiểm tra y như cũ.

**Tổng quan gọn lại một phần ba.** Những khối gần như luôn im lặng co lại còn một dòng có số tóm tắt, bấm vào mở ra đầy đủ như cũ — trung tâm hành động khi không có cảnh báo, dòng tiền đối soát khi không còn dòng chờ, độ tin cậy dữ liệu khi mọi chỉ số bằng 0, đóng góp theo tài khoản khi bạn chỉ có một tài khoản.

Nhắc thiết lập khi chỉ còn sót một bước nay là một dòng, thay vì cả khung ba bước với hai dấu "Hoàn tất". Biểu đồ xu hướng dùng hết chiều ngang.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%. Không thông tin nào bị xoá, không khối nào đổi chỗ, màu sắc giữ nguyên.

## v2.0.14 - 2026-08-13

Các bản v2.0.12 và v2.0.13 không phát hành được nên chưa từng tới máy nào; toàn bộ nội dung của chúng nằm trong bản này.

**Mọi thứ về một kho duy nhất.** Trước đây bản cài và thông tin cập nhật nằm ở một kho riêng, tách khỏi mã nguồn. Từ bản này chỉ còn một nơi. Bạn không phải làm gì — bấm cập nhật như thường lệ, chữ ký vẫn được kiểm tra y như cũ.

Hai bản trước dừng lại vì cùng một lý do: quy trình phát hành còn dùng khoá truy cập của kho cũ, nên mọi thao tác trên kho mới đều bị từ chối. Nay không còn khoá chéo nào; quy trình dùng khoá của chính nó và tự khai quyền ghi.

**Tổng quan gọn lại một phần ba.** Những khối gần như luôn im lặng co lại còn một dòng có số tóm tắt, bấm vào mở ra đầy đủ như cũ — trung tâm hành động khi không có cảnh báo, dòng tiền đối soát khi không còn dòng chờ, độ tin cậy dữ liệu khi mọi chỉ số bằng 0, đóng góp theo tài khoản khi bạn chỉ có một tài khoản.

Nhắc thiết lập khi chỉ còn sót một bước nay là một dòng, thay vì cả khung ba bước với hai dấu "Hoàn tất". Biểu đồ xu hướng dùng hết chiều ngang.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%. Không thông tin nào bị xoá, không khối nào đổi chỗ, màu sắc giữ nguyên.

## v2.0.13 - 2026-08-13

Bản v2.0.12 không phát hành được nên chưa từng tới máy nào; toàn bộ nội dung của nó nằm trong bản này.

**Mọi thứ về một kho duy nhất.** Trước đây bản cài và thông tin cập nhật nằm ở một kho riêng, tách khỏi mã nguồn. Từ bản này chỉ còn một nơi: mã nguồn, bản cài và nguồn cập nhật cùng chỗ. Bạn không phải làm gì — bấm cập nhật như thường lệ, và cách kiểm tra chữ ký vẫn y như cũ.

Đây cũng là nguyên nhân v2.0.12 dừng lại: quy trình phát hành dùng khoá truy cập của kho cũ nên không ghi được sang kho mới. Gộp về một kho thì không còn phải mượn khoá chéo nữa.

**Tổng quan gọn lại một phần ba** (nội dung chuyển từ v2.0.12): những khối gần như luôn im lặng co lại còn một dòng có số tóm tắt, bấm vào mở ra đầy đủ như cũ — trung tâm hành động khi không có cảnh báo, dòng tiền đối soát khi không còn dòng chờ, độ tin cậy dữ liệu khi mọi chỉ số bằng 0, đóng góp theo tài khoản khi bạn chỉ có một tài khoản.

Nhắc thiết lập khi chỉ còn sót một bước nay là một dòng thay vì cả khung ba bước với hai dấu "Hoàn tất". Biểu đồ xu hướng dùng hết chiều ngang.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%. Không thông tin nào bị xoá, không khối nào đổi chỗ, màu sắc giữ nguyên.

## v2.0.12 - 2026-08-13

**Tổng quan gọn lại một phần ba.** Những khối gần như luôn im lặng giờ co lại còn một dòng có số tóm tắt, bấm vào là mở ra đầy đủ như cũ:

- **Trung tâm hành động** khi không có cảnh báo nào
- **Dòng tiền đối soát** khi không còn dòng chờ
- **Độ tin cậy dữ liệu** khi cả bốn chỉ số cảnh báo bằng 0
- **Đóng góp theo tài khoản** khi bạn chỉ có một tài khoản — biểu đồ một thanh chỉ nói được "100%"

**Nhắc thiết lập không còn chiếm cả khung.** Khi ứng dụng đã chạy được và chỉ sót một bước chưa làm, trước đây vẫn hiện đủ ba bước giữa trang, trong đó hai bước chỉ để khoe dấu "Hoàn tất". Giờ còn một dòng nhắc đúng việc chưa xong. Lần đầu dùng thật thì vẫn hiện đủ ba bước như cũ.

**Biểu đồ xu hướng dùng hết chiều ngang** thay vì bỏ trống hơn một phần ba khung bên phải.

Đo trên cùng dữ liệu: trang Tổng quan cao **3.308 điểm ảnh xuống còn 2.166**, giảm 35%. Không thông tin nào bị xoá, không khối nào đổi chỗ, màu sắc giữ nguyên.

**Bên trong:** nguồn cập nhật hoàn tất chuyển về kho mã nguồn chính — từ bản này, thông tin bản mới được ghi thẳng ở đó.

## v2.0.11 - 2026-08-13

**Nguồn cập nhật chuyển về kho mã nguồn chính.** Trước đây ứng dụng đọc thông tin bản mới từ một kho lưu trữ riêng; nay kho mã nguồn đã công khai nên gộp về một chỗ, bớt một nơi phải trông coi.

Bản này là bước chuyển tiếp: nó vẫn được phát hành qua nguồn cũ để máy đang chạy 2.0.10 nhận được, nhưng bản thân nó đọc nguồn mới. Bạn không phải làm gì — bấm cập nhật như mọi lần.

Chữ ký Ed25519 và khoá xác thực **không đổi**, nên cách kiểm tra an toàn của bản cập nhật vẫn y như cũ.

## v2.0.10 - 2026-08-12

Bản v2.0.8 và v2.0.9 đều không phát hành được nên chưa từng tới máy nào. Toàn bộ nội dung của chúng nằm trong bản này.

Thay đổi duy nhất so với v2.0.9 nằm ở bộ kiểm thử nội bộ, không đụng tới ứng dụng: bài kiểm tra sau phát hành từng báo hỏng khi tiến trình cài đặt chưa kịp tự thoát, dù bản cập nhật đã cài xong và dữ liệu còn nguyên. Giờ nó chờ tối đa 30 giây thay vì kết luận ngay.

## v2.0.9 - 2026-08-12

Bản v2.0.8 không phát hành được nên chưa từng tới máy nào — toàn bộ nội dung của nó nằm trong bản này, cộng thêm hai bản sửa bên dưới.

**Sửa lỗi cập nhật thỉnh thoảng hỏng ngay từ đầu.** Cứ 5 lần cài thì khoảng 2 lần dừng lại với thông báo "Không thể hoàn tất cài đặt bản cập nhật", ngay trước khi bắt đầu tải gói. Nguyên nhân: ứng dụng ghi tệp trạng thái cập nhật bằng cách thay nguyên tệp, mà trên Windows thao tác này bị từ chối nếu đúng lúc đó có ai đang mở tệp để đọc — và chính màn hình tiến độ đang đọc tệp đó mỗi 0,75 giây. Giờ ứng dụng thử lại trong 2 giây thay vì bỏ cuộc ngay; nếu thật sự không ghi được thì vẫn báo lỗi như cũ.

Lỗi này có từ các bản trước, không phải mới xuất hiện.

**Kiểm thử sau phát hành chạy đúng cặp phiên bản.** Quy trình phát hành ghim cứng số phiên bản cũ nên bài kiểm tra tự động sau khi phát hành đi qua nhánh cài đặt cũ thay vì nhánh mới. Không có gì phát hiện ra điều đó. Giờ nó lấy số phiên bản từ đúng một nguồn và có kiểm tra chặn việc ghim cứng trở lại.

## v2.0.8 - 2026-08-12

> Canary: đây là bản đầu tiên được cài bằng **bootstrap độc lập đã ký** của v2.0.7. Bước v2.0.7 → v2.0.8 chứng minh end-to-end rằng logic cài đặt không còn sinh ra từ mã nguồn đang chạy.

**Mở ứng dụng là biết ngay có bản mới.** Trước đây chỉ trang **Cài đặt → Cập nhật** mới biết, nên bạn phải tự nhớ đi tìm. Giờ mọi trang đều hiện một dòng nhắc khi có bản mới, kèm hai lựa chọn: **Cập nhật ngay** hoặc **Để sau**.

**Cập nhật ngay** đưa thẳng tới hộp xác nhận, không phải tự tìm lại nút Cài. **Để sau** thì im hẳn cho tới khi có bản mới hơn nữa — không nhắc lại cùng một bản.

Ứng dụng chỉ hỏi nguồn cập nhật **một lần cho mỗi lần mở**; chuyển trang qua lại không gọi lại. Không có mạng thì dòng nhắc lặng lẽ không hiện, không chen ngang việc bạn đang làm.

**Cài xong thì giao diện tự tải lại.** Trước đây sau khi cài xong, tab trình duyệt vẫn đang chạy giao diện của bản cũ — mọi thay đổi của bản mới nằm im cho tới khi bạn tự bấm tải lại trang, mà không có gì nói cho bạn biết. Không API nào thay được phần giao diện đã tải; chỉ nạp lại trang mới làm được, và lúc đó ứng dụng vừa khởi động lại bên dưới nên cũng không còn gì để mất.

**Kết nối lại sau khi cài nhanh hơn khoảng 2–4,5 giây.** Đo trên Windows: gọi tới cổng đã đóng mất **~2,03 giây** mới báo lỗi chứ không báo ngay, nên phần lớn thời gian mỗi vòng chờ là chờ mạng chứ không phải khoảng nghỉ. Từ bản này mỗi lần hỏi bị cắt sau 1,5 giây và khoảng nghỉ rút xuống 0,5–1 giây.

Thời gian chết tệ nhất giữa lúc ứng dụng sống lại và lúc màn hình nhận ra: **4,03 → 2,00 giây** khi mở ấm, **7,03 → 2,50 giây** khi mở nguội.

## v2.0.7 - 2026-08-12

**Tách updater bootstrap khỏi phiên bản source đang chạy.** Public signed feed bổ sung asset `TikTokAffiliateUpdater-v1.0.0.ps1`; ứng dụng xác minh Ed25519 manifest, filename, protocol, kích thước và SHA-256 trước khi tải và kiểm tra lại hash ngay trước khi chạy. Logic đợi app thoát, cài Inno, khởi động lại và health handshake từ đây được phân phối độc lập theo release thay vì sinh từ Python source cũ.

- Thêm handshake theo `attempt_id`, protocol, bootstrap version và target version; status cũ hoặc ACK của lần thử khác không thể làm app đóng nhầm.
- `instance.json` ghi `app_version`; bootstrap chỉ báo thành công khi đúng target version phản hồi `/health`.
- Giữ nguyên feed schema v1, Ed25519 key, AppId, installer filename, data path và restart contract để v2.0.6 vẫn nâng cấp được lên v2.0.7 bằng helper legacy.
- Candidate/release allowlist, `SHA256SUMS.txt` và anonymous release verification bao gồm cả bootstrap độc lập.
- Thêm tài liệu threat model, protocol và release gates tại `docs/V2.0.7-INDEPENDENT-UPDATER.md`.

## v2.0.6 - 2026-08-12

> Recovery boundary: the v2.0.5 app still owns the bootstrap for the one-time
> v2.0.5 → v2.0.6 hop. Exact-head Windows tests protect the new helper, while
> the public transition is verified after release. Manual install remains the
> fallback if an older helper is delayed by antivirus on an end-user machine.

### Fixed

- Nới thời gian chờ handshake của updater helper từ 5 lên 30 giây để PowerShell cold-start hoặc antivirus không tạo lỗi giả trước khi helper kịp báo sẵn sàng.
- Dừng helper an toàn nếu handshake thật sự thất bại, tránh để tiến trình nền cũ tiếp tục chờ và tranh chấp với lần thử sau.
- Smoke updater qua UI giờ phát hiện backend `failed` ngay, đồng thời lưu trạng thái và log helper/installer đã scrub để chẩn đoán lỗi Windows mà không lộ đường dẫn máy runner.

## v2.0.5 - 2026-08-12

**Account thân thiện nhưng định danh vẫn ổn định.** Tên hiển thị account giờ là nhãn chính và code bất biến là thông tin phụ trên Dashboard, Analytics, Orders, Imports, Targets và Users. Thêm, đổi tên, lưu trữ, kích hoạt lại hoặc xóa account cập nhật metadata đang hiển thị ngay trong App Shell; nếu đồng bộ lại lỗi, ứng dụng giữ dữ liệu đã xác minh gần nhất và cho phép thử lại thay vì reload mất trạng thái.

**Luồng bắt đầu rõ hơn cho người dùng mới.** Dashboard hướng dẫn theo đúng quyền, account, lịch sử import và target tháng hiện tại. Trang Import khóa thao tác khi chưa có account, giải thích bước cần làm và sau khi upload thành công đưa hành động trực tiếp sang Dashboard hoặc Mục tiêu.

**Release candidate được cài thử trước khi merge.** Pull request cùng repo thay đổi runtime hoặc installer sẽ build đúng PR merge SHA, chỉ lưu installer cùng SHA256SUMS và chạy fresh smoke lẫn nâng cấp `2.0.4 -> 2.0.5` bằng cùng oracle Windows hiện hữu. Fork không được cấp quyền chạy artifact/install và phải chuyển commit đã review sang branch cùng repo trước merge.

**Updater có smoke qua đúng giao diện thật.** Workflow thủ công sau release cài bản cũ, tạo marker, dùng Playwright bấm **Kiểm tra lại** và **Cài bản cập nhật**, chờ ứng dụng reconnect rồi xác minh phiên bản, trạng thái `installed` và dữ liệu marker còn nguyên. Workflow không dùng token ghi feed, không chạy installer mới trực tiếp và chỉ lưu screenshot/summary đã scrub.

## v2.0.4 - 2026-08-12

**Điều hướng static export và cache sau cập nhật ổn định hơn.** Backend phục vụ đúng các RSC payload do Next.js static export tạo ra thay vì để client nhận `404`; resolver chỉ ánh xạ file hợp lệ trong static root. Service worker dùng cache namespace theo phiên bản ứng dụng, bao phủ đủ route Settings và hiển thị trang kết nối lại riêng khi offline thay vì trả nhầm Dashboard.

**Accessibility được khóa bằng regression thực tế.** Focus ring và chữ phụ đạt ngưỡng tương phản ở chế độ sáng/tối; các summary dùng semantic HTML; command palette, bottom sheet và dialogs giữ luồng focus bàn phím đúng. Axe chạy trên 10 route ở 320, 390, 768 và 1440 px không còn violation; reduced-motion và capability states cũng được kiểm tra.

**Dashboard mobile gọn nhưng không mất dữ liệu.** Today Pulse, mục tiêu và cảnh báo hành động được ưu tiên; sáu khối phân tích thứ cấp thu gọn bằng disclosure có vùng chạm tối thiểu 44 px, hỗ trợ bàn phím và không tràn ngang ở 320 px. Desktop tiếp tục hiển thị đầy đủ và tùy chỉnh widget vẫn được giữ.

**Updater có trạng thái kết thúc rõ ràng.** Helper ghi `installed` sau health handshake thành công, tương thích trạng thái legacy và dùng thời gian reconnect 90 giây nhất quán. API/UI không hiển thị path, exit code hoặc log nội bộ; thay vào đó đưa thông báo tiếng Việt cùng hành động tiếp theo.

## v2.0.3 - 2026-08-12

**Loại bỏ điều hướng Cài đặt bị trùng.** Các trang Giao diện, Dữ liệu, Cập nhật và Người dùng giờ chỉ dùng một nguồn điều hướng: sidebar trên desktop và menu **Thêm** trên mobile. Trạng thái active giữ đúng ở mọi route, kể cả khi thu gọn hoặc mở rộng sidebar.

**Sidebar gọn và hướng tới người dùng cuối.** Bỏ hoàn toàn khối kỹ thuật “API hoạt động / Nội bộ ứng dụng”; tài khoản local được hiển thị là **Chế độ cục bộ** thay cho email giả `local-owner@localhost`. Đăng xuất và Thoát vẫn được ghim ở đáy và tự giãn đúng khi chỉ có một hành động.

**Thiết kế lại trang Cập nhật ứng dụng.** Trạng thái phiên bản, bản đang dùng, bản mới nhất và hành động chính được gom thành một hierarchy rõ ràng. Timeline đủ năm bước luôn nằm một hàng trên desktop và chuyển thành một cột trên mobile, không còn bước “Khởi động lại” bị rớt dòng. Tiến độ tải chỉ xuất hiện khi cần; ghi chú phát hành thu gọn; chữ ký và SHA-256 vẫn được xác minh như trước.

Đợt audit chạy trên toàn bộ 10 route ở 320, 390, 768 và 1440 px, cả sáng/tối. Regression kiểm tra overflow, duplicate ID, active navigation, touch target, accessibility và static production build.

## v2.0.2 - 2026-08-11

**Làm rõ quyền truy cập và ranh giới vận hành của bản dùng chung.** OIDC allowlist giờ áp dụng nhất quán cho user mới, user hiện hữu và session đang hoạt động; email bị loại khỏi cấu hình sẽ mất quyền ở request tiếp theo thay vì tiếp tục dùng session cũ. Trang **Người dùng** giải thích rõ `active` không thể vượt qua `AUTH_ALLOWED_EMAILS`.

API meta công bố capability theo runtime/database. Trên PostgreSQL hoặc OIDC dùng chung, trang **Dữ liệu** và **Cập nhật** chuyển sang trạng thái do hạ tầng quản lý, không gọi endpoint Reset/Restore hoặc trình cài Windows local-only. Bản local SQLite/Windows giữ nguyên đầy đủ backup, restore và auto-update hiện có.

**Hoàn thiện responsive sau audit toàn bộ ứng dụng.** Tất cả route được kiểm tra ở 320, 390, 768 và 1440 px. Import không còn tạo overflow ngang do file input ẩn; tab Phân tích mobile tự dàn thành lưới đọc được đầy đủ; các điều khiển quan trọng đạt vùng chạm tối thiểu 44 px và có khoảng cuộn an toàn phía trên bottom navigation.

**Giảm trùng lặp và làm rõ thông tin.** Navigation Settings theo chiều ngang chỉ xuất hiện trên mobile, nơi sidebar không có mặt. Orders đổi nhãn thành **Bộ lọc đang áp dụng**; ngày giờ luôn hiển thị năm bốn chữ số để tránh hiểu nhầm.

## v2.0.0 - 2026-08-11

**Momentum Canvas thay toàn bộ lớp trải nghiệm, giữ nguyên lõi dữ liệu đã đối soát.** App có hệ thống thiết kế mới cho vận hành và tăng trưởng: Today Pulse, tiến độ mục tiêu, cảnh báo hành động, biểu đồ xu hướng, đóng góp theo tài khoản, đối soát và sức khỏe dữ liệu. Navigation desktop hỗ trợ thu gọn và tìm nhanh `Ctrl/Cmd + K`; mobile có bottom navigation, action sheet và filter bottom sheet thay vì nhồi toàn bộ điều khiển lên đầu trang.

**Mobile không còn là bản desktop co nhỏ.** Dashboard, Đơn hàng, Nhập dữ liệu và các trang quản trị có bố cục riêng cho màn hình 320–390 px, card list, thao tác chạm đủ lớn, safe-area và trạng thái loading/empty/error rõ ràng. Biểu đồ Recharts có bảng dữ liệu thay thế cho trình đọc màn hình.

**Chế độ sáng/tối được đưa về đúng Cài đặt → Giao diện.** Tuỳ chọn `Theo hệ thống / Sáng / Tối`, trạng thái thu gọn sidebar, thứ tự/ẩn widget Dashboard và chế độ xem báo cáo được lưu riêng theo người dùng trong database. Reset Data không xoá các tuỳ chọn này; full backup/restore có thể khôi phục chúng.

**Operations và Finance workflows được tổ chức lại.** Analytics chia theo tài chính, account, sản phẩm/nội dung, đối soát và chất lượng dữ liệu. Orders có chế độ xem lưu sẵn, cột tuỳ chọn và mobile cards. Imports thành quy trình Account → Files → Queue → Upload. Targets, Accounts, Data, Updates và Users được làm rõ quyền, preview ảnh hưởng và thao tác xác nhận.

Python/FastAPI, SQLite/PostgreSQL, công thức KPI, deduplication theo snapshot/version, dữ liệu người dùng và signed public updater vẫn được giữ nguyên. Migration mới chỉ bổ sung bảng cá nhân hoá và tự chạy khi mở database cũ.

## v1.4.3 - 2026-08-11

**Sang tháng mới không phải gõ lại KPI cho từng tài khoản.** Trang **Mục tiêu** có thêm nút **Chép KPI tháng trước**: một lần bấm là chép KPI/ngày của tháng liền trước sang tháng đang xem.

Nút này **không ghi đè** tài khoản nào đã có KPI cho tháng đích. Nếu bạn đã chỉnh một vài tài khoản rồi mới bấm, những con số đó được giữ nguyên và hệ thống báo rõ đã chép bao nhiêu, giữ nguyên bao nhiêu. Bấm nhầm lần nữa cũng không hỏng gì. Việc chép chạy trong một lần ghi duy nhất nên không có chuyện chép được nửa chừng.

Chỉ tài khoản bạn có quyền mới được chép; người chỉ có quyền xem không bấm được.

**Tháng KPI bám theo phạm vi đang lọc.** Trước đây nếu bạn mở trang Mục tiêu bằng đường dẫn có sẵn khoảng ngày (ví dụ tháng 3) thì ô nhập vẫn sửa KPI của tháng hiện tại — sửa nhầm tháng mà không có gì báo. Giờ tháng KPI lấy theo ngày bắt đầu của phạm vi.

## v1.4.2 - 2026-08-11

**Sửa lỗi tiến độ mục tiêu sai khi khoảng ngày bắc qua hai tháng.**

KPI được đặt riêng cho từng tháng. Khi bạn chọn "30 ngày qua" gần đầu tháng, khoảng đó nằm vắt qua hai tháng — nhưng ô **Tiến độ mục tiêu** chỉ tính phần thuộc tháng hiện tại, trong khi ô **Hoa hồng thực tế** ngay cạnh nó tính đủ cả 30 ngày. Hai con số nằm cạnh nhau trên cùng một màn hình nhưng đo hai khoảng thời gian khác nhau, mà không có gì báo cho bạn biết.

Ví dụ đo được: khoảng 13/07–11/08 với KPI 1.000 ₫/ngày và hoa hồng 80.000 ₫. Hệ thống báo tiến độ **181,8%** (chỉ lấy 20.000 ₫ của 11 ngày tháng 8 chia cho mục tiêu 11 ngày). Con số đúng cho cả 30 ngày là **266,7%** — 80.000 ₫ chia cho mục tiêu 30.000 ₫.

Từ bản này, mục tiêu của cả phạm vi là tổng KPI/ngày nhân số ngày của từng tháng trong phạm vi đó, đúng theo cách hệ thống vẫn tính khi bạn chọn một phần của tháng. Nếu có tháng nào trong phạm vi chưa đặt KPI, hệ thống báo "chưa xác định" thay vì cộng các tháng còn lại rồi báo vượt mục tiêu một cách giả tạo.

Lỗi này chỉ ảnh hưởng phần hiển thị tiến độ; hoa hồng, GMV và số đơn luôn đúng.

**Trang Mục tiêu nói rõ đang tính trên khoảng nào**, thay vì chỉ ghi tên tháng trong khi tiến độ lại tính theo phạm vi lọc. Thông báo lỗi khi lưu cũng được đọc lên cho trình đọc màn hình đúng cách.

## v1.4.1 - 2026-08-11

Đợt chỉnh giao diện thứ hai, lần này dựa trên ảnh chụp thật của OmniRoute chứ không phải suy đoán từ mã nguồn.

**Menu trái chia thành ba nhóm** — Báo cáo, Dữ liệu, Hệ thống — và mỗi mục có thêm một dòng mô tả. Bảy mục xếp phẳng bắt bạn phải nhớ "Mục tiêu" khác "Tài khoản" chỗ nào; giờ đọc là biết.

**Số phiên bản hiện ngay dưới tên ứng dụng.** Trước đây nó nằm sâu trong Cài đặt và chỉ chủ sở hữu xem được, nên lúc báo lỗi thường không ai biết mình đang chạy bản nào.

**Nút Đăng xuất và Thoát ứng dụng chuyển xuống đáy menu trái.** Trước đây "Thoát ứng dụng" nằm ngay cạnh email của bạn ở đầu trang — đúng chỗ dễ bấm nhầm nhất cho thao tác nguy hiểm nhất.

**Chọn khoảng thời gian không cần mở bộ lọc nữa.** 7 ngày / 30 ngày / Tháng này / Tháng trước giờ là một cụm nút liền khối luôn hiện, khoảng đang xem được tô đặc. Trước đây bốn nút này nằm bên trong phần thu gọn và trông giống hệt nhau nên không biết đang ở khoảng nào.

**Tổng quan gọn hơn một màn hình:**
- Tiêu đề trang dời lên cùng hàng với email và nút đổi màu, thay vì chiếm riêng một hàng trong khi nửa hàng trên bỏ trống.
- Nút **Xuất báo cáo ngày** về nằm cạnh dòng phạm vi mà nó xuất, không còn đứng một mình một hàng.
- Bốn thẻ lớn và dải năm chỉ số phụ gộp thành **một lưới đều chín ô**: cùng cỡ chữ, cùng cách trình bày nên quét mắt một lượt là đọc hết.
- Nhãn mỗi ô chuyển thành chữ nhỏ in hoa để con số là thứ duy nhất bắt mắt.
- Bỏ ô trống lớn cạnh "Các lần nhập gần đây".

Đã đo tương phản cho toàn bộ màu mới ở cả hai chế độ: thấp nhất 4,87:1, trên ngưỡng WCAG AA cho chữ nhỏ.

## v1.4.0 - 2026-08-11

Đợt chỉnh giao diện theo hướng bảng điều khiển kỹ thuật: dày thông tin hơn, ít chữ thừa hơn, số dễ so hơn.

**Bộ lọc không còn chiếm nửa màn hình.** Trước đây phần chọn tháng, ngày, tài khoản và trạng thái luôn mở sẵn, ngốn gần 300 điểm ảnh chiều cao và đẩy số liệu xuống dưới. Giờ nó thu lại thành một dòng cho biết đang xem phạm vi nào, bấm **Chỉnh sửa** mới mở ra.

**Số liệu thẳng cột.** Toàn bộ con số trong bảng và thẻ dùng chữ số đều nhau, nên nhìn dọc là so được ngay thay vì phải đọc từng dòng. Mã đơn và mã SKU chuyển sang phông đơn cách vì chúng được đọc theo từng ký tự, không phải theo từ.

**Menu bên trái có biểu tượng** cho từng mục, nhận ra bằng hình nhanh hơn đọc chữ.

**Bớt lặp và bớt ồn:**
- Bỏ khối "Phạm vi báo cáo" hiện hai lần cạnh nhau trên Tổng quan.
- Dòng thông tin chất lượng dữ liệu chỉ tô màu cảnh báo khi thật sự có vấn đề; không có gì bất thường thì nó im lặng.
- Nút **Thoát ứng dụng** không còn là thứ nổi bật nhất màn hình dù là thao tác nguy hiểm nhất; nó chỉ chuyển đỏ khi bạn rê chuột vào.
- Ngày trong bảng Đơn hàng hiển thị theo định dạng Việt Nam thay vì dạng máy `2026-03-10T08:00:00`.

**Lúc chờ tải, màn hình giữ nguyên khung** thay vì hiện một dòng chữ rồi nhảy layout khi dữ liệu về.

## v1.3.4 - 2026-08-11

**Cập nhật xong không còn mở thêm tab trình duyệt trùng.** Trước đây mỗi lần mở app lại chọn một cổng ngẫu nhiên mới, nên tab bạn đang xem tiến độ cập nhật trỏ vào một địa chỉ đã chết và app buộc phải mở tab thứ hai — bạn còn lại hai tab, một cái hỏng. Giờ app dùng lại đúng cổng của lần chạy trước nếu còn trống, nên chính tab đang mở tự kết nối lại và hiện bản mới, không mở thêm gì. Nếu cổng cũ đã bị chương trình khác chiếm thì app vẫn mở tab mới như trước, vì lúc đó tab cũ chắc chắn không dùng được nữa.

**Bản sao lưu chỉ giữ 3 bản gần nhất.** Mỗi lần xoá dữ liệu, khôi phục, xoá tài khoản hay hoàn tác lần nhập, hệ thống đều chép nguyên database ra một bản sao lưu — không dọn thì thư mục phình mãi, với database 25 MB thì vài chục thao tác là hàng trăm MB nằm chết. Giờ hệ thống tự xoá các bản cũ hơn và luôn chừa lại bản bạn đang khôi phục.

## v1.3.3 - 2026-08-11

**Khi app đã đóng, màn hình không còn hiện "Failed to fetch".** Nếu bạn chọn Thoát ứng dụng từ biểu tượng khay hệ thống mà vẫn còn tab trình duyệt đang mở, tab đó mất kết nối và trước đây hiện đúng dòng chữ tiếng Anh của trình duyệt, không nói được phải làm gì. Giờ nó nói thẳng: hãy mở lại Affiliate Report từ Desktop hoặc Start Menu rồi tải lại trang.

**Chờ app mở lại sau khi cập nhật lâu hơn trước khi báo lỗi.** Đo trên máy thật: mở app ngay sau khi cài mất 2-4 giây, nhưng mở nguội (máy nghỉ lâu, phần mềm diệt virus quét lại gần 1.800 file) có lần mất tới 35 giây. Ngưỡng cũ 45 giây quá sát con số đó nên máy chậm hơn một chút là bị báo nhầm "chưa tự mở lại được" dù app vẫn đang khởi động bình thường. Nâng lên 90 giây; chờ lâu không còn gây hại gì kể từ khi bỏ việc mở app lần thứ hai ở v1.3.2.

## v1.3.2 - 2026-08-11

**Sửa lỗi cập nhật báo "Failed to load Python DLL".** Sau khi cài xong bản mới, app không tự mở lại được và hiện hộp lỗi đỏ về `python312.dll`. Nguyên nhân: mỗi lần chạy, app phải tự bung toàn bộ 59 MB thư viện Python ra thư mục tạm của Windows. Ngay sau khi cài, file vừa ghi xuống đĩa còn đang bị phần mềm diệt virus quét, nên bước bung này hỏng giữa chừng. Tệ hơn, khi chờ quá lâu app lại được mở thêm lần thứ hai, hai lần bung chạy song song tranh nhau ổ đĩa và làm hỏng chắc chắn hơn.

Từ bản này, thư viện Python nằm sẵn cạnh file chạy và được cài một lần lúc cài đặt, app không bung gì nữa khi mở. Đo trên máy: **mở app mất 2,4 giây** thay vì 12–60 giây ở lần đầu sau cập nhật, và không còn để lại rác trong thư mục tạm. App cũng chỉ còn một tiến trình thay vì hai — trước đây tắt app đôi khi chỉ tắt được một nửa, khiến lần cài đè sau đó báo lỗi "Installer exited with code 5".

Nếu app vẫn không tự mở lại được, phần cập nhật giờ nói thẳng "đã cài xong nhưng chưa tự mở lại được, hãy mở từ Desktop" thay vì báo thành công rồi im lặng.

**Xoá dữ liệu xong thì file cũng nhỏ lại.** Trước đây bấm Xoá dữ liệu hay Khôi phục xong, file database vẫn giữ nguyên kích thước cũ vì chỗ trống không được thu hồi — có máy còn 25 MB trong khi bên trong không còn dòng nào. Giờ hệ thống tự thu gọn ngay sau đó và báo đã giải phóng bao nhiêu.

## v1.3.1 - 2026-08-11

Không có thay đổi tính năng so với v1.3.0 — toàn bộ nội dung bên dưới vẫn là của bản này. Bản v1.3.0 không phát hành được: bước kiểm tra bảo mật phụ thuộc khi dựng bản cài báo một lỗ hổng trong `nanoid`, một thư viện đi kèm công cụ dựng giao diện. Đã ghim lên bản đã vá rồi dựng lại; lỗ hổng đó nằm ở khâu dựng ứng dụng, không nằm trong bản chạy trên máy bạn.

## v1.3.0 - 2026-08-11

**Nhập dữ liệu không còn mất trắng vì một dòng hỏng.** Trước đây chỉ cần một dòng có ngày sai định dạng hoặc thiếu ID SKU là cả file bị từ chối, dù 5.000 dòng còn lại hoàn toàn bình thường. Giờ app chỉ loại đúng dòng đọc không được, báo rõ dòng số mấy và sai ở đâu, phần còn lại vẫn vào bình thường. Cùng lý do đó, file chỉ cần có đủ 47 cột TikTok là nhập được — thứ tự cột không còn quan trọng và cột lạ TikTok thêm về sau chỉ bị bỏ qua chứ không làm hỏng cả lần nhập.

**Hoàn tác được một lần nhập.** Nhập nhầm file vào sai tài khoản là chuyện sẽ xảy ra, mà trước đây cách duy nhất để sửa là xoá sạch dữ liệu báo cáo hoặc xoá cả tài khoản. Giờ trong **Nhập dữ liệu** mỗi lần nhập có nút **Hoàn tác lần nhập này**: app cho xem trước sẽ gỡ bao nhiêu dòng, bao nhiêu dòng quay về phiên bản trước, bắt gõ cụm xác nhận rồi mới làm, và tự sao lưu trước khi động vào dữ liệu. Nếu lần nhập đó không phải lần mới nhất, app nói rõ điều này thay vì lặng lẽ làm sai số liệu hiện tại.

**Xem được lịch sử của từng dòng đơn.** App vẫn luôn lưu mọi phiên bản của mỗi dòng đơn qua các lần nhập, nhưng chưa có chỗ nào xem. Giờ mở **Chi tiết** một đơn trong bảng Đơn hàng sẽ thấy dòng đó đã đổi gì, ở lần nhập nào và lúc nào.

**App không còn đứng hình trong lúc nhập file lớn.** Trước đây suốt thời gian nhập, mọi thứ khác đều phải chờ — tab khác không tải được, biểu tượng tray không phản hồi. Giờ việc nhập chạy nền, phần còn lại của app vẫn dùng được. Nhập nhanh hơn khoảng 7 lần (5.000 dòng: 4,1 giây xuống 0,5 giây) và mở dashboard nhanh hơn khoảng 3 lần (1,4 giây xuống 0,5 giây), do app không còn kéo toàn bộ dữ liệu thô lên mỗi lần xem báo cáo.

**Chế độ tối.** Có nút chuyển ở góc trên bên phải với ba lựa chọn: theo hệ thống, sáng, tối. Lựa chọn được nhớ cho lần mở sau.

**Giao diện gọn lại và làm được nhiều việc hơn:**

- Dashboard giữ 4 chỉ số chính ở trên, các chỉ số phụ dồn xuống một dải nhỏ bên dưới thay vì bảy thẻ ngang hàng nhau.
- Máy mới cài, chưa nhập gì thì Dashboard chỉ ba bước cần làm thay vì hiện một dàn thẻ 0 đồng.
- Bảng Đơn hàng sắp xếp được bằng cách bấm tên cột và chọn được 50/100/200 dòng mỗi trang; lựa chọn nằm trong địa chỉ trang nên copy link gửi đi vẫn giữ nguyên.
- Bộ lọc thêm nút bấm nhanh: 7 ngày qua, 30 ngày qua, tháng này, tháng trước.
- Nhập nhiều file cùng lúc giờ hiện kết quả riêng từng file kèm trạng thái, thay vì nối tất cả thành một dòng chữ dài.
- Các thao tác nguy hiểm (xoá dữ liệu, khôi phục, xoá tài khoản, hoàn tác, thoát app, cài cập nhật) dùng chung một hộp xác nhận trong app, gộp phần xem trước ảnh hưởng và ô gõ cụm xác nhận vào một chỗ.
- Biểu đồ xu hướng không còn méo khi đổi kích thước cửa sổ, có thêm trục giá trị và lưới mờ để ước lượng.
- Tìm kiếm đơn hàng giờ tìm đúng cả khi gõ không dấu hoa-thường tiếng Việt (gõ "áo thun" ra "Áo Thun").

**Bên trong:** cột `target_commission` trong database được đổi tên thành `daily_target_commission` cho đúng nghĩa (nó luôn là KPI mỗi ngày, không phải tổng tháng) — database cũ tự động chuyển khi mở app, không cần làm gì. Test giao diện giờ chạy trong CI (trước đây có viết nhưng chưa bao giờ được chạy), và có thêm một kịch bản chạy thật qua trình duyệt cho luồng tạo tài khoản → nhập file → đọc số liệu → hoàn tác.

## v1.2.13 - 2026-08-05

- Tăng thời gian chờ app tự mở lại sau khi cài cập nhật (v1.2.12) từ 12 giây lên 60 giây trước khi thử mở lại lần nữa. Lý do: bản .exe vừa cài là file hoàn toàn mới trên đĩa — lần chạy đầu tiên phải giải nén lại runtime bên trong (chưa có cache), có thể chậm hơn hẳn các lần chạy sau tuỳ tải hệ thống lúc đó. Mở lại quá sớm khi lần đầu chỉ đang chậm (chứ không phải bị treo) sẽ tạo thêm 1 lần giải nén thứ hai chạy song song, tranh chấp đĩa và làm chậm thêm — nên ưu tiên chờ đủ lâu cho lần đầu trước khi thử lại.

## v1.2.12 - 2026-08-05

- Sửa lỗi app đôi khi không tự mở lại sau khi cài xong bản cập nhật (đứng ở "Đang chờ kết nối lại…" dù bản cài đã thành công). Nguyên nhân nghi vấn nhiều khả năng nhất: phần mềm diệt virus quét file .exe mới cài trước khi cho chạy, khiến bước tự mở lại app bị treo vài giây tới cả chục giây. Updater giờ chờ xác nhận app thật sự phản hồi (gọi `/health`) sau khi mở lại, và tự thử mở lại thêm 1 lần nếu chưa thấy phản hồi trong 12 giây, thay vì coi "đã gọi lệnh mở" là xong việc.
- Bản cập nhật (file cài đè, thay thế .exe) vẫn thành công như trước — đây chỉ là bước "mở lại app cho người dùng thấy" sau khi cài xong, không ảnh hưởng tới việc cài đặt có thành công hay không.

## v1.2.11 - 2026-08-05

- Thêm thẻ KPI mới trên Dashboard: **"Tiến độ gộp (kể cả Không đủ điều kiện)"** — hoa hồng ước tính của mọi đơn kể cả bị loại, hiện cạnh thẻ "Tiến độ mục tiêu" chính thức (không đổi, vẫn chỉ tính tiền thật sẽ nhận). Thẻ mới kèm dòng "mất X đ (Y%) do không đủ điều kiện" để thấy ngay đang hao hụt bao nhiêu doanh số.
- Đây là lớp xem bổ sung cho việc theo dõi sức bán, tách biệt hoàn toàn khỏi số liệu chính thức dùng để đánh giá đã đạt mục tiêu tháng hay chưa — tránh báo "đạt 100%" trong khi một phần tiền đó chắc chắn không về.

## v1.2.10 - 2026-08-05

- Trang Tài khoản chỉ còn một định danh — Mã tài khoản (đã bỏ "Tên hiển thị" riêng, dùng chung một giá trị duy nhất).
- Sửa lỗi hiển thị 0đ ở các đơn "Không đủ điều kiện": cột "Hoa hồng ước tính" trong bảng Đơn hàng và bảng "Theo trạng thái" trong Phân tích giờ hiện đúng số ước tính từ file gốc thay vì luôn là 0 (0đ vẫn đúng cho "Hoa hồng thực tế" tổng — đơn ineligible không tính vào tổng thực nhận, nhưng số ước tính của từng đơn không được phép biến mất khỏi màn hình).
- Thêm cột "Số món bán ra" vào bảng Đơn hàng và bảng So sánh hiệu suất (Dashboard), khớp với chỉ số REPORT_AFF.xlsx người dùng đang theo dõi thủ công.
- Bộ lọc Tài khoản/Trạng thái giờ giới hạn chiều cao ~3 hàng và cuộn nội bộ khi có nhiều lựa chọn, không còn đẩy cả trang xuống dài dằng dặc.

## v1.2.9 - 2026-08-05

- Không có thay đổi tính năng. Bản này chỉ để xác nhận thật bản vá "Installer exited with code 5" ở v1.2.8: cài v1.2.8 trực tiếp (không qua auto-update, do máy đang mắc kẹt ở bản lỗi cũ), rồi từ đó bấm cập nhật thật lên v1.2.9 qua đúng luồng trong app để chứng minh `Wait-FileUnlocked` hoạt động khi bên thực hiện cập nhật đã có bản vá.

## v1.2.8 - 2026-08-05

- Sửa lỗi cập nhật thất bại với "Installer exited with code 5" (Setup tự huỷ vì cho rằng ứng dụng còn đang chạy). Nguyên nhân: bước tự đóng app trước khi cài chỉ theo dõi đúng 1 tiến trình con, trong khi tiến trình cha của gói .exe onefile có thể còn giữ file .exe thêm vài trăm mili-giây để dọn dẹp thư mục tạm — installer chạy `/CLOSEAPPLICATIONS` đúng lúc đó, thấy file "đang bận" và Huỷ luôn vì chạy ở chế độ im lặng (không có hộp thoại để bấm Thử lại). Giờ updater chờ chắc chắn file .exe được nhả hoàn toàn (thử mở độc quyền, tối đa 15 giây) trước khi gọi installer, thay vì chỉ chờ đúng 1 tiến trình.

## v1.2.7 - 2026-08-05

- Chuẩn hoá màu tiến độ mục tiêu (Dashboard, So sánh hiệu suất, Mục tiêu) theo kiểu đèn giao thông: xanh khi đạt (≥100%), vàng khi còn 50–99%, đỏ khi dưới 50% — dùng lại đúng bộ màu trạng thái sẵn có của app, không thêm màu mới.
- Sửa hình dạng cột trong biểu đồ xu hướng Phân tích: bo góc trên, đáy phẳng neo vào trục — thay vì bo tròn đều 4 góc trông lơ lửng, đồng bộ với biểu đồ cột ở Dashboard.

## v1.2.6 - 2026-08-04

- Sửa lỗi tự đóng ứng dụng để cài bản cập nhật có thể treo ở popup Windows "Failed to remove temporary directory" (cảnh báo gốc từ PyInstaller khi không xoá được thư mục tạm `_MEI...` do vẫn còn thư viện đang được nạp). App giờ thoát tiến trình ngay sau khi đã dọn dẹp xong (tắt tray, lưu trạng thái, nhả khoá single-instance) thay vì để trình bao bọc PyInstaller tự dọn dẹp và có thể treo — updater không còn bị timeout chờ app đóng.

## v1.2.5 - 2026-08-04

- Trang Tài khoản chỉ còn CRUD tài khoản (thêm/sửa/lưu trữ/xóa); bảng so sánh hiệu suất đã dời hẳn về Dashboard, không còn trùng lặp và không còn bộ lọc gây hiểu nhầm phạm vi ảnh hưởng.
- Rút gọn tóm tắt Analytics từ 6 xuống 3 chỉ số không lặp với Dashboard (so kỳ trước, tỷ lệ hoa hồng hiệu dụng, độ mới dữ liệu), nhường trọng tâm cho xu hướng và xếp hạng.
- Thêm dòng chú thích phạm vi ảnh hưởng ngay dưới bộ lọc ở từng trang (Tổng quan, Phân tích, Đơn hàng, Mục tiêu).
- Gộp 3 mục Dữ liệu/Cập nhật/Người dùng thành một mục **Cài đặt** trên sidebar, chuyển sang dạng tab trong trang; URL từng trang không đổi.
- Dashboard dùng biểu đồ cột thật cho nhịp 14 ngày gần nhất thay vì chỉ bảng số; dọn code chết (`ProgressList`) không còn được dùng ở đâu.

## v1.2.4 - 2026-08-04

- Sửa lỗi auto-update trên Windows: helper không còn bị chặn bởi `DETACHED_PROCESS`, chuyển sang API .NET để chờ tiến trình, tính SHA-256 và chạy installer thay vì phụ thuộc `Get-FileHash`.
- App chỉ đóng sau khi helper xác nhận khởi động thành công (handshake); tải installer bằng background worker để không treo API.
- Giao diện Cập nhật hiển thị tiến độ thật theo phase `downloading → verifying → waiting_for_exit → installing → restarting → installed/failed`, kèm số MB và phần trăm.
- Khi cài đặt thất bại, tự khởi động lại phiên bản hiện tại và hiển thị nguyên nhân để thử lại.

## v1.2.3 - 2026-08-04

- Thu gọn bộ lọc trên mobile, hiển thị tóm tắt phạm vi và giữ đầy đủ thao tác khi mở rộng.
- Cải thiện Dashboard với thanh phạm vi báo cáo và nút xuất báo cáo ngày riêng, rõ ràng hơn.
- Liên kết cảnh báo dữ liệu tới đúng đơn hàng/import liên quan và hiển thị chi tiết tối đa 10 dòng nhập bị từ chối.
- Chuẩn hoá smoke installer theo tham số phiên bản để kiểm tra cài mới và nâng cấp cho mọi release tiếp theo.

## v1.2.2 - 2026-08-04

- Việt hoá trạng thái dashboard/analytics/order: Đã quyết toán, Không đủ điều kiện, Đang chờ quyết toán và Chưa xác định.
- Mặc định bộ lọc Account/Trạng thái chọn tất cả; giữ URL gọn khi đang ở scope ALL.
- Nút **Đặt lại bộ lọc** áp dụng canonical query ngay lập tức, không cần refresh.
- Xác minh smoke test nâng cấp Windows giữ nguyên dữ liệu cũ và đủ 9 route desktop/mobile.

## v1.2.1 - 2026-08-04

- Nâng GitHub Actions lên các major chạy Node.js 24 để loại cảnh báo Node.js 20 trong CI/release.
- Thêm smoke test installer trên Windows runner sạch cho cài mới v1.2.0 và nâng cấp v1.1.1 lên v1.2.0 có giữ dữ liệu.
- Khôi phục route **Settings → Data** từng bị rule `.gitignore` loại nhầm khỏi installer v1.2.0.
- Bổ sung hướng dẫn mở, chạy và xử lý lỗi app local cho người dùng cuối.
- Thêm system tray với hành động mở dashboard và thoát ứng dụng; web app cũng có nút **Thoát ứng dụng** chỉ hiện trong bản Windows local.
- Chặn chạy trùng bằng Windows named mutex; mở shortcut lần nữa sẽ mở lại dashboard của instance đang chạy.
- Nâng PostCSS lên 8.5.25 để vá cảnh báo bảo mật GHSA-fxqj-rqcc-2cmp.

## v1.2.0 - 2026-08-03

- Auto-update chuyển sang public signed feed `stable.json` + `stable.json.sig`, không cần token ở máy người dùng.
- App ghim Ed25519 `key_id`, chặn manifest sai chữ ký, downgrade, non-HTTPS, sai tên installer, sai kích thước hoặc sai SHA-256.
- Release workflow tạo private release bốn asset rồi mirror installer, checksum và signed stable feed sang `anhtahaylove/affiliate-report-updates`.

## v1.1.1 - 2026-08-03

- Owner-only Reset Data yêu cầu xác nhận rõ ràng và tự động tạo/kiểm tra backup SQLite trước khi xoá lịch sử.
- Owner có thể xem trước backup, khôi phục riêng dữ liệu báo cáo và hệ thống tự tạo safety backup trước khi restore; user/session hiện tại được giữ nguyên.
- Dashboard tự kiểm tra GitHub Release mới nhất; bản Windows đã cài có thể tải, xác minh GitHub asset digest + `SHA256SUMS.txt`, đóng app, chạy installer qua helper và khởi động lại.
- Tag release tự build/test installer Windows, phát hành đúng hai asset và tải lại để kiểm tra SHA-256 trước khi publish.
- Local installer tiếp tục là chế độ mặc định; shared OIDC/PostgreSQL/domain/HTTPS hoàn toàn tùy chọn.

## v1.1.0 - 2026-08-03

- Operations Cockpit Next.js thay hoàn toàn Streamlit trong local runtime và Windows packaging.
- Editable KPI/ngày theo từng account; owner có thêm target tổng `ALL`.
- Dashboard responsive gồm filter, KPI tháng, daily/account performance, upload và import history.
- Windows EXE phục vụ static Next.js qua FastAPI trên cổng loopback tự chọn; máy người dùng không cần Python/Node/Docker.
- Gate B: OIDC Authorization Code + PKCE, server-side session/CSRF và role/account authorization.
- PostgreSQL shared database support, SQLite → PostgreSQL migration tool và Postgres 16 CI.
- PWA login/logout flow; viewer read-only, operator bị giới hạn account, `ALL` chỉ owner chỉnh sửa.
- Windows packaging mặc định unsigned; SHA-256 là integrity gate miễn phí.
- Chỉ phát hành full installer; portable EXE không còn là release artifact.
- Reinstall/upgrade giữ nguyên database và lịch sử người dùng theo installer contract.

## v1.0.0 - 2026-08-03

- Local Streamlit dashboard và Windows EXE/installer không cần Python.
- Import TikTok `.xlsx`, chống import trùng và version hóa order line overlap.
- Dashboard overview, daily, monthly KPI, orders và import history theo `REPORT AFF.xlsx`.
- Installer cài theo user, tạo Desktop shortcut và giữ nguyên database khi nâng cấp.
- Privacy gate chặn database người dùng bị nhúng vào EXE phát hành.
- Phase 2 foundation: FastAPI `/api/v1` và Next.js PWA responsive.

### Windows status

Artifact có thể unsigned/self-signed và Windows SmartScreen có thể cảnh báo. Private release kèm `SHA256SUMS.txt` để kiểm tra integrity.
