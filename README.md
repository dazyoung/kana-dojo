# Kana Dojo かな道場

A small web app for learning to read and write Japanese: hiragana, katakana, the 2,211 JLPT kanji and
about 8,000 JLPT words. Flashcards with spaced repetition, handwriting practice with stroke-order
checking (Apple Pencil, Wacom, mouse or finger), and progress tracked against JLPT N5–N1 and
(approximately) CEFR A1–C1.

## Run it

Needs [Node](https://nodejs.org) 22 or newer and nothing else (no packages to install).

```bash
node server/server.js        # then open http://localhost:8000   (or: npm start)
./serve.sh [port]            # same, and prints the address to use from other devices on your network
```

Other devices on the same network can open `http://<this computer's name or IP>:8000`. To install it as
an app and use it offline, see [Install it and use it offline](#install-it-and-use-it-offline).

Edits to the app's files (html/css/js) show up on the next page reload; edits to `server/` need a
restart. You can also open `index.html` straight from disk: everything works except accounts and
syncing, and progress stays in that browser.

Server options (each can also be set with the environment variable shown):

| Flag | Env | Default | |
| --- | --- | --- | --- |
| `--port` | `PORT` | `8000` | |
| `--host` | `HOST` | all interfaces | e.g. `127.0.0.1` to accept only local connections |
| `--db` | `KANA_DB` | `var/kana-dojo.db` | the database (created on first run) |
| `--base` | `KANA_BASE` | none | also serve the app under a path, e.g. `/kana` when a reverse proxy publishes it at `https://example.com/kana` |
| `--signups` | `KANA_SIGNUPS` | `open` | `closed` stops new accounts |
| `--trust-proxy` | `TRUST_PROXY` | `0` | how many proxies in front of the server add to `X-Forwarded-For` (e.g. `1`); the client's address is taken that many entries from the end. A proxy on the same machine counts as one automatically |
| `--contact` | `KANA_CONTACT` | none | an email address for questions, shown in the privacy note |
| `--log-days` | `KANA_LOG_DAYS` | none | how long the server's logs are kept, shown in the privacy note (set it to match your log rotation) |
| `--donate` | `KANA_DONATE_URL` | none | a page where people can support the site (e.g. `https://buymeacoffee.com/you`); the app links to it from the home page, Settings and About |
| | `KANA_SIGNUPS_PER_DAY` | `200` | new accounts allowed per day in all (and 5 per network address) |
| `--store` | `KANA_STORE` | `sqlite` | `firestore` keeps accounts in Firestore instead of `--db` (see Hosting on Google Cloud) |
| `--project` | `GOOGLE_CLOUD_PROJECT` | none | the Google Cloud project, with `--store firestore` (found automatically on Cloud Run) |
| `--database` | `KANA_FIRESTORE_DB` | `(default)` | which Firestore database in that project |
| `--public-url` | `KANA_PUBLIC_URL` | none | the site's one public address (e.g. `https://kanadojo.web.app`): pages opened at the service's own `*.run.app` address are redirected there |
| `--proxy-nets` | `KANA_PROXY_NETS` | none | networks of proxies in front of the `--trust-proxy` ones (e.g. Firebase Hosting's), comma-separated: when the client address falls in one, the address before it is used instead |
| | `KANA_LOG_FORWARDED` | off | `1` adds each API request's `X-Forwarded-For` and host headers to the log, to check the two settings above |
| `--link` | `KANA_LINK` | `on` | `off` stops accounts here being linked to accounts on another site (see Linking to the public site) |

## Install it and use it offline

- **iPhone and iPad:** in Safari, Share → **Add to Home Screen**. **Mac:** in Safari, File → **Add to Dock**.
  Chrome and Edge offer Install in the address bar. It then opens full-screen, like an app.
- After the first visit it **works offline**: the app's files are kept on the device, and reviews, lessons and
  writing all run without a connection. Stroke data for a JLPT level's kanji is kept once it has been used
  (it's big, so it isn't downloaded up front): practise writing a level once while online to have it offline.
  Progress is saved on the device as you go and syncs when the connection is back. Signing in and syncing
  need a connection; the app shows "Offline" until then.
- **Updates** arrive by themselves: the app checks when it's opened and when it comes back to the front, and
  switches to a new version at the next quiet moment (on the home screen, not in the middle of a review).
- **On iOS, the Home Screen app keeps its own storage, separate from Safari** (and a Mac app added to the
  Dock is separate from Safari too). Progress from Safari isn't in the Home Screen app, so **sign in there
  once** (Settings → Sign in) and it syncs with Safari and your other devices.
- Offline use needs `https://` (or `localhost`): browsers only allow it on a secure address. Over plain
  `http://` to another computer on the network the app works, but only online.

The server works out what to keep from the files it serves (`server/offline.js`), so new files are kept
offline without listing them anywhere. Big files that are only sometimes needed (the stroke data) are listed
in `ON_USE` there instead, and kept once first used. Nothing under `api/` is ever kept.

## Accounts and syncing

Open Settings → **Sign in or create an account**. Progress already on the device is added to the
account. Sign in with the same account on each device (computer, tablet, phone) and they share progress.

- Progress is kept in the browser first, so the app works offline and without an account. When you're
  signed in, your answers are sent to the server within about 20 seconds (and straight away when you
  switch away from the app or close it), and other devices pick them up when they're opened or every few
  minutes (Settings → Sync now forces it).
- If two devices change the same card, the newer change wins. Daily answer counts and streaks add up
  across devices.
- **Reset** and **Import** apply to every device on the account.
- Settings (typing vs. choosing, stroke checking, sound…) are per device, since what suits a computer
  with a keyboard differs from a tablet with a pen.
- Signing out removes the progress from that device. It stays in the account.
- Without an account, progress stays in that one browser. Each address counts separately
  (e.g. `localhost:8000` vs. the computer's network address, and a Home Screen app vs. a browser tab).

Accounts and progress are stored in the database (SQLite). The server also keeps up to 40 earlier
copies of each person's progress: one from the start of each day it changed, plus one from just before
every reset or import. Progress is stored packed, in the browser and on the server (format 7, see
`js/merge.js`): a learner with every JLPT card learned takes about 1.4 MB, well inside the 4 MB an account
may store and the browser's own limit (Safari allows a site about 5 MB).

```bash
node server/admin.js users                       # list accounts
node server/admin.js snapshots <user>            # earlier copies of someone's progress
node server/admin.js restore <user> <snapshot>   # put one back (devices pick it up on their next sync)
node server/admin.js reset-password <user>       # there's no email reset, so this is how
node server/admin.js delete <user>
node server/admin.js backup ~/kana-backup.db     # copy the whole database
node server/admin.js metrics [days]              # usage over the last 30 (or [days]) days
```

### Usage metrics

`node server/admin.js metrics` (add `--firestore <project>` for the Google Cloud copy) prints daily
visitors, visits, answers (from devices with and without an account), characters written and learned,
lessons, sign-ups, sign-ins and active accounts, then the period by script. Nothing third-party is
involved and no cookies are used:

- The app (`js/usage.js`) keeps counts in memory and sends anonymous totals to the server about once a
  minute. Settings → *Share anonymous usage counts* turns it off, and it starts off when the browser
  asks not to be tracked (Global Privacy Control or Do Not Track).
- The server counts sign-ups, sign-ins, syncs and the like itself, and adds everything to daily totals
  about once a minute (`server/metrics.js`).
- Daily visitors and active accounts are counted by one-way codes (a secret, the day, and the address +
  browser or account), kept for two days, then only the numbers stay. The privacy note says all this.

(Add `--db <file>` if the database isn't at `var/kana-dojo.db`.)

### Running it for other people

- Host it anywhere that runs Node 22+ (a small VPS, Fly.io, Render, Railway…), with `--db` on a
  persistent disk that you back up (`node server/admin.js backup`).
- Put it behind HTTPS (the host's, or a reverse proxy such as Caddy or nginx). Passwords must never
  travel over plain HTTP on the open internet. Use `--base` if it lives under a path, and
  `--trust-proxy 1` if the proxy runs on another machine.
- `--signups closed` makes it invite-only: create the accounts, then close sign-ups.
- Already in place: scrypt password hashing, rate limiting and lockout after repeated wrong passwords,
  limits on new accounts (5 per network address and `KANA_SIGNUPS_PER_DAY` in all, each day) and on how
  much progress an account can store, revocable sessions, strict security headers (CSP), a privacy note
  (Settings → Privacy; set `--contact` and `--log-days` for it), and only the app's own files are ever
  served (never the database or the server code).
- Not included: email (so no password-reset emails; `node server/admin.js reset-password` instead).
  Schedule database backups yourself.

### Linking to the public site

If you run your own copy and also use the public site (https://kanadojo.web.app), you can keep an account
here in sync with your account there, both ways, and use either. On your own copy, sign in, then Settings →
**Linked account** → **Link an account…**, and enter the site's address (the public site is filled in),
your username there and your password there.

- Your server signs in to the other site once and keeps only that sign-in (a session token, in the
  database), never the password. Unlink at any time; that ends the sign-in on the other site too.
- Your server then syncs with the other site as if it were one more of your devices, using the same sync as
  browsers do: the newer change to a card wins, and daily answer counts add up. It syncs about 15 seconds
  after progress changes here, every 5 minutes while the account is in use (here or there), every 30
  minutes otherwise, and at start-up. Browsers here pick up what came from the other site on their next sync.
- Linking combines both accounts' progress, even if one of them was reset or imported. After that,
  **Reset** and **Import** on either site apply to both.
- If the two sites run versions of Kana Dojo with different progress formats, syncing pauses and Settings
  says which one needs updating. Nothing is sent meanwhile, so nothing is lost; syncing starts again by
  itself once both match (update your copy with `git pull` and a restart).
- If the sign-in there stops working (you changed the password there, or your server was off for 180
  days and it expired), Settings says so: **Sign in again** carries on where it left off.
- It's on for the SQLite store (not on a server using Firestore, such as the public site itself).
  `--link off` turns it off, e.g. on a server where you don't know everyone with an account: linking makes
  your server connect to the address someone enters.
- The address must start with `https://` (plain `http://` only to `localhost`), so the password isn't
  sent unencrypted. If the other site lives under a path (`--base`), include it.

## How to use it (the method)

1. **Learn a lesson** (about 5 characters, in the traditional あいうえお order). For each character you:
   - **meet** it: see it, hear it, and watch the numbered stroke-order animation
   - **write it several times in a row** (a drill), the guide fading each time: trace it over the
     numbered guide, then over a faint guide, then with only dots where each stroke starts, then twice
     from memory
   - then do a short quiz on the whole set.
2. **Do your reviews** whenever the Review button shows cards due. Reviews are scheduled with
   [FSRS](https://github.com/open-spaced-repetition/free-spaced-repetition-scheduler), the Free Spaced Repetition
   Scheduler Anki uses (`js/fsrs.js`: FSRS-6 with its default parameters). It keeps track of how stable each card
   is in your memory (its **stability**: how many days until you're 90% likely to still recall it) and how hard it
   is, so easy cards wait longer and hard ones come back sooner. A correct answer counts as Good and a miss as Again.
   - New cards get short reviews on the day you learn them: 15 minutes after the lesson, then 1 h and 4 h later.
     After that FSRS sets the wait: about 2 days at first.
   - A miss brings the card back an hour later, then FSRS waits a few days and builds up again.
   - Waits of 3 days or more vary by a day or so, so cards learned together spread out.
   - *Settings → Desired retention* (80–95%, default 90%) sets how likely you want to be to remember a card when
     it's due: higher means more reviews.

   The charts and stats group cards into stages:

   | Stage | Card |
   | --- | --- |
   | Seen | its first day of reviews (or stability under a day) |
   | Learning | stability under a week |
   | Familiar | stability of 1–4 weeks |
   | Mastered | stability of a month or more |

   The steps are `LEARN_STEPS` and `RELEARN_STEPS` in `js/srs.js`. Progress from before FSRS converts when it's
   loaded: each card's stability comes from the wait of its old level, and its due date is kept.
3. **Add the next lesson when reviews are done.** A good pace is one lesson a day. That covers the 46
   basic hiragana in about 10 days, and all hiragana (with ゛/゜ and the きゃ-type combos) in about 2 weeks.
   Then switch the tab to カタカナ and do the same, then on to 漢字 (kanji) and 単語 (words).
4. **Read words.** Once you know a few characters, *Extra practice → Words* shows real words
   made only of kana you've learned. This is where reading starts to feel natural, so use it often.
5. **Check your progress** with *Stats* (or tap the streak): kana, kanji and words learned, your
   level against JLPT N5–N1 (≈ CEFR), streak and accuracy, everything by stage, answers per day,
   reviews coming up over the next week, and the cards you miss most.

Each character has two separate cards, **reading** (kana → romaji) and **writing** (romaji → you
write it), because recognising a character and producing it are different skills.

### Kanji and words

- **Kanji** (the 漢字 tab) are grouped by JLPT level, N5 to N1, five per lesson, most common first.
  Each lesson shows a kanji's meanings, on and kun readings, words that use it and its stroke order,
  has you write it in a drill (trace, faint guide, start points, from memory), then quizzes you. Each kanji has three cards: **meaning**
  (kanji → English), **reading** (kanji → any of its readings, typed in romaji or kana) and **writing**.
- **Words** (the 単語 tab) come ten per lesson per JLPT level, ordered so words that use the kanji you
  learn first come first. Each word has a **meaning** and a **reading** card.
- **My words** (on the 単語 tab) is your own pool of words, added a little at a time: see below.
- Typed meanings accept any listed meaning and forgive a small typo when you press Enter; readings accept
  any listed reading. "I was right" is there for the rest. With *Reading answers → Choose*, you pick
  from four instead.
- The N5–N1 buttons above the chart switch level; tap a kanji or word for its details.
- *Stats → Language level* counts a kanji or word as known once it's past its first day of reviews,
  and a JLPT level as reached at 90% of its kanji and words. The CEFR equivalents are approximate: the
  official ones (jlpt.jp) come from test scores, and N3/N2/N1 each span two CEFR levels.

### My words: your own pool of words

Words you meet in a textbook, a lesson, a web page or manga can join your reviews too, JLPT list or not.

- **＋ Add words** looks a word up in the dictionary (JMdict), typed in kanji, kana or romaji (`taberu`,
  `tokyo` for とうきょう, `ra-men`), or in English to find the Japanese for it (`water`, `to eat`, `living room`:
  words whose meaning is just that first, JLPT words before rarer ones). It lists the matching entries to pick
  from; something that is both romaji and English (`sake`) shows both, under headings. The word joins your
  queue, optionally with the sentence you met it in (shown on its cards) and with its kanji (off by default:
  otherwise kanji stay in the 漢字 tab). *Learn now* starts it straight away instead.
- **From the JLPT lists**: queue the next 5, 10, 20 or 50 words of a level, in lesson order. Words you've
  already learned count as in your pool, so they're skipped.
- **Daily goal**: new words a day (5, 10, 15, 20 or your own number; 10 to start), with about how many minutes
  a day each takes once reviews settle (they settle at roughly 10 reviews for each new word a day). It belongs to
  your account, so it's the same on every device. *Learn N new words* takes a few from the queue at a time, captured
  words first, then oldest first. New words come only once the day's due reviews are done, and pause by
  themselves while reviews pile up (more than twice the usual load due in the next day).
- **How long each level takes**: under the daily goal, a table shows the time to meet every word of each JLPT
  level at 5, 10, 15 and 20 new words a day, and at your own number (it updates as you type). It goes N5 first and
  each level includes the ones before it. It counts the level's words you haven't learned or removed, after any
  words of your own already queued, and assumes the full goal every day.
- **My words** lists every word in your pool, learned or queued, to filter by source (JLPT list, typed in,
  captured, imported) and stage, and to edit (meaning, sentence, kanji) or remove. Removing a learned word stops its
  reviews; adding it again later carries on where it left off.

Words outside the JLPT list use the dictionary's first meanings, which you can shorten or reword; any of the
meanings, separated by commas or semicolons, counts as right.

### Writing practice

- Strokes are checked one at a time against [KanjiVG](https://kanjivg.tagaini.net) stroke data.
  An accepted stroke snaps to a clean version. A rejected stroke flashes red with a reason
  (wrong direction, wrong order, or wrong shape). After two misses on the same stroke you get a hint.
- A writing card counts as correct with no hints and at most one missed stroke.
- **Drills.** Lessons, workouts and the *Drill* button on a character's page have you write the
  character 5 times in a row: over the numbered guide, over a faint guide, with only the start points,
  then twice from memory. A from-memory round that isn't clean adds another start-points round and another
  from-memory round (twice at most). Settings → Writing drill sets 3, 5 or 7 times.
- **Fix it after a miss.** When you miss a writing card, you watch the stroke order, trace it once and
  write it twice from memory before moving on. The card still counts as missed and comes back later in
  the session.
- **Writing workout** (*Extra practice → Workout*) picks the 5 characters you miss most when writing
  (in the tab you're on), drills each one, then has you write all 5 once more from memory in a mixed
  order. Like the rest of *Extra practice*, it counts toward your stats but doesn't change when cards are
  next due.
- **Custom set** (the button above the hiragana or katakana chart): pick any characters, by tapping them
  or a whole row at a time, or *Weakest 5 to write*. Then choose **Lesson** (like *Learn next*: meet each one, a
  drill, then a quiz) or **Workout** (the drills, then each once more from memory). New characters in a
  custom lesson join your reviews; ones you'd already learned keep their timing. The pick is remembered
  on that device, so the next time you open it you can go again.
- Too strict or too loose? Settings → Stroke checking (Strict / Normal / Relaxed / Off). *Off* lets you
  draw freely, compare against the answer, and grade yourself.
- Palm rejection: once the app has seen your Pencil or pen, touches from your hand are ignored.
- In a drill you don't have to wait for the next round: putting the pen down starts it straight away.
- Tap any character on the chart to watch its stroke order and practise it as much as you like.

### Tips

- On a computer, type romaji answers; on a tablet, *Settings → Reading answers → Choose* (the default on
  touch devices) lets you tap instead. The wrong choices are deliberately look-alikes (ぬ/め, シ/ツ…).
- Keyboard: `Enter` continues, `1`–`4` picks a choice, `H` gives a writing hint, `Esc` exits.
- Turn on *Vary fonts* once the basics are solid. Real text uses many typefaces.
- The writing pad accepts strokes that run off its edge; the stroke is checked as drawn.
- Make up your own little picture stories for characters you keep missing. They stick better than
  borrowed ones.

## Hosting on Google Cloud

A public copy can run on Cloud Run, with accounts and progress in Firestore (`--store firestore`). It sleeps
when nobody's using it, so small sites cost next to nothing. Each release goes to **staging** first, and the
same image is then promoted to the **public** site. Both live in one Google Cloud project but share nothing
else: each has its own Cloud Run service, Firestore database and service account (which can only reach its
own database).

1. Create a Google Cloud project and link it to a billing account. Pick a free `<name>.web.app` address
   for `FIREBASE_SITE`: Firebase Hosting sits in front of the public service, which gives it that address
   (with HTTPS) for free.
2. Copy `tools/gcp.env.example` to `local/gcp.env` (never committed) and fill it in.
3. Sign in (`gcloud auth login`), then run `tools/gcp-setup.sh` once. It sets up the two Firestore databases
   in your region (expired sign-ins deleted automatically, the public one backed up daily and kept a week),
   the two service accounts, the image registry, a backup bucket, a budget alert, and the `web.app` address.
4. Run `tools/gcp-github-setup.sh` once, so GitHub Actions can deploy (see [docs/deploy.md](docs/deploy.md)).

From then on, **every merge to `main` deploys** (`.github/workflows/deploy.yml`). It runs the tests, builds one
image, deploys it to staging, checks the version it reports and makes, syncs and deletes a throwaway account there,
backs up the public database to the backup bucket (kept 60 days), and then puts the same image on the public site.
To roll back, run the Deploy workflow by hand with an earlier commit or tag as `ref`; to try a commit on staging
only, tick "Stop after staging".

Admin commands work there too: `node server/admin.js users --firestore <project>`. To restore a whole
backup, `gcloud firestore import gs://<project>-backups/<folder>`.

## Versions and releases

Kana Dojo uses [semantic versioning](https://semver.org): MAJOR for anything that breaks compatibility
with older pages or saved progress, MINOR for new features, PATCH for fixes. The version is `version` in
`package.json`, and each release is a git tag (`v0.4.0`). [CHANGELOG.md](CHANGELOG.md) says what's in each.

The version shows at the bottom of the home page, in Settings and at `/api/health`. When the server runs
from a git checkout that has changes since the release, it says so: `0.4.0+dev.1a2b3c4` means 0.4.0 plus
unreleased changes (hover it for details). The server also puts the version in the `?v=` on the page's
files, so browsers fetch fresh copies after an update.

To make a release:

1. List the changes under **Unreleased** in `CHANGELOG.md` as you go, and commit everything.
2. Run `npm version patch`, `npm version minor` or `npm version major`. It bumps `package.json`, turns
   "Unreleased" into the new version and today's date, commits that as "Kana Dojo 0.5.0" and tags
   `v0.5.0`. It refuses if there are uncommitted changes or nothing under "Unreleased".
3. Open a pull request for it. Merging deploys it. Then tag the merged commit on `main` (`git tag v0.5.0 <commit>`,
   `git push --tags`): until it's tagged, the site shows `0.5.0-dev.1a2b3c4`, and a deploy of the tagged commit
   shows plain `0.5.0`.

## Files

```
index.html          app shell (the server stamps the version into it)
manifest.webmanifest  name and icons for installing the app (Add to Home Screen, Add to Dock)
sw.js               the service worker: keeps the app on the device for offline use (the server adds the
                    version and the files to keep in front of it: server/offline.js)
icon.png, icons/    the app's icon, and the sizes made from it (apple-touch-icon.png for iOS)
package.json        name and version (no dependencies); `npm start`, `npm version`
CHANGELOG.md        what changed in each release
css/style.css       styles (light + dark)
js/app.js           screens: home, lessons, reviews, words, settings
js/writer.js        handwriting pad: pointer/pen input, stroke animation, stroke matching
js/srs.js           progress storage (in the browser) + spaced-repetition scheduling
js/fsrs.js          the FSRS-6 algorithm (checked against py-fsrs in server/test/fsrs.test.js)
js/sync.js          accounts + syncing progress with the server
js/link.js          Settings → Linked account (server/link.js)
js/merge.js         progress format and merging (shared by the browser and the server)
js/usage.js         anonymous usage counts sent to the server (Settings can turn it off)
js/offline.js       registers the service worker, and moves the page on to a new version at a quiet moment
js/words.js         My words: the pool, queue and daily goal (rules shared with the tests)
js/mywords.js       My words screens: the Words tab's card, Add words (look-up, JLPT lists), the list
css/words.css       My words styles
js/romaji.js        answer checking (accepts shi/si, tsu/tu, っ doubling, ー long vowels…)
js/decks.js         kanji + word decks: lessons, answer checking, choices, loading stroke data
data/kana.js        kana tables, lesson order, practice words
data/strokes.js     stroke paths for all kana (generated from KanjiVG)
data/kanji.js       JLPT kanji: level, meanings, readings, stroke count (generated)
data/vocab.js       JLPT words: word, reading, meaning (generated)
data/strokes-n5.js … strokes-n1.js   kanji stroke paths per level, loaded when first needed (generated)
server/offline.js   makes sw.js: what to keep offline, worked out from the files the server serves
server/server.js    web server: serves the app + the accounts/sync API + dictionary look-up
server/dictionary.js  dictionary look-up for My words (by kanji, kana, romaji or English), from server/dict/jmdict.txt
server/dict/jmdict.txt  JMdict, shortened (generated by tools/build_dictionary.py)
server/accounts.js  accounts, sign-ins and progress: every rule (expiry, snapshots, merging, limits)
server/link.js      linked accounts: an account here kept in sync with one on another site (SQLite store only)
server/store/       where they're kept: sqlite.js (a database file) or firestore.js (Google Cloud);
                    both have the same methods and pass the same tests (server/test/store.test.js)
server/passwords.js password hashing (scrypt)
server/version.js   the app's version, and how a git checkout differs from that release
server/metrics.js   usage totals: gathered in memory, added to the store about once a minute
server/admin.js     admin commands (list users, restore snapshots, reset passwords, backups)
server/test/        tests: `npm test` (SQLite); `npm run test:firestore -- <project> <database>` (and Firestore)
Dockerfile          the Cloud Run image (Firestore store)
tools/cloud-run.sh  the deploy steps (staging, checks, backup, public site), run by .github/workflows/deploy.yml
tools/gcp-setup.sh  one-time Google Cloud setup (settings: local/gcp.env, from tools/gcp.env.example)
tools/gcp-github-setup.sh  one-time setup that lets GitHub Actions deploy (docs/deploy.md)
.github/workflows/  ci.yml (tests on every pull request) and deploy.yml (every merge to main)
var/                the database (created on first run; not in git)
tools/build_strokes.py  regenerates data/strokes.js from KanjiVG SVG files
tools/build_kanji.py    regenerates the kanji, word and kanji-stroke data files (see Data below)
tools/build_dictionary.py  regenerates server/dict/jmdict.txt from JMdict (see Data below)
tools/changelog.js      run by `npm version`: turns "Unreleased" in CHANGELOG.md into the new release
serve.sh            runs the server and prints the addresses for other devices
```

## Data

The kanji and word files are generated from open datasets. To refresh them (the KANJIDIC licence asks
for regular updates), download these into an empty folder and run
`python3 -I tools/build_kanji.py <folder> data/`:

| File | Source |
| --- | --- |
| `kanjivg-main.zip` | KanjiVG release, "main" zip: https://github.com/KanjiVG/kanjivg/releases |
| `kanjidic2.xml.gz` | https://www.edrdg.org/kanjidic/kanjidic2.xml.gz |
| `JLPT_kanji_ALL.json` | https://github.com/Bluskyo/JLPT_Vocabulary/releases |
| `vocab-n1.csv` … `vocab-n5.csv` | `src/n1.csv` … `src/n5.csv` from https://github.com/jamsinclair/open-anki-jlpt-decks |

Nothing else to bump: browsers check every file for a newer copy on each load, and the version in
the page's `?v=` changes with each release.

The dictionary for My words is built the same way from JMdict (the EDRDG licence asks for regular updates too):
download http://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz into an empty folder and run
`python3 -I tools/build_dictionary.py <folder>/JMdict_e.gz server/dict/jmdict.txt`. It keeps the first three
senses of each of JMdict's ~220,000 entries as plain text (about 18 MB, 7 MB compressed in git), which git stores
as small changes on each refresh. The server reads it on the first look-up after it starts and builds its
index then (about half a second, ~35 MB of memory).

## Credits

The app's data files keep their own licences:

- **Stroke order** (kana and kanji): [KanjiVG](https://kanjivg.tagaini.net) © 2009–2026 Ulrich Apel,
  [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
- **Kanji meanings, readings, stroke counts**: this app uses the
  [KANJIDIC](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) dictionary file. These files are the
  property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/), and are
  used in conformance with the Group's [licence](https://www.edrdg.org/edrdg/licence.html) (CC BY-SA 4.0).
  (The SKIP codes, which have a non-commercial licence, are not used.)
- **Dictionary** (My words look-up): this app uses the
  [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project) dictionary file, shortened to
  the first meanings of each entry (`server/dict/jmdict.txt`, under the same licence). These files are the property of the
  [Electronic Dictionary Research and Development Group](https://www.edrdg.org/), and are used in conformance
  with the Group's [licence](https://www.edrdg.org/edrdg/licence.html) (CC BY-SA 4.0).
- **JLPT levels and vocabulary**: Jonathan Waller's JLPT lists (CC BY), via
  [Bluskyo/JLPT_Vocabulary](https://github.com/Bluskyo/JLPT_Vocabulary) (MIT) and
  [jamsinclair/open-anki-jlpt-decks](https://github.com/jamsinclair/open-anki-jlpt-decks) (MIT).
  Unofficial: the JLPT has published no lists since 2010.
- **JLPT ↔ CEFR**: approximate, from the official
  [CEFR reference levels](https://www.jlpt.jp/e/about/cefr_reference.html).
- **Review scheduling**: FSRS-6 and its default parameters, by
  [Open Spaced Repetition](https://github.com/open-spaced-repetition). `js/fsrs.js` follows
  [py-fsrs](https://github.com/open-spaced-repetition/py-fsrs) (MIT, © 2022 Open Spaced Repetition).

The app shows these under Settings → About & data sources, with a credit line on the kanji and word screens.
