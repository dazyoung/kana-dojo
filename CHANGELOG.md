# Changelog

Kana Dojo uses [semantic versioning](https://semver.org), MAJOR.MINOR.PATCH:

- **MAJOR**: anything that breaks compatibility with older pages or saved progress, such as a new
  progress format (`FORMAT` in `js/merge.js`) or a change to accounts.
- **MINOR**: new features.
- **PATCH**: fixes, wording and small visual changes.

List changes under "Unreleased" as they're made. `npm version patch|minor|major` then turns that section
into the next release, commits it and tags it (see README → Versions and releases).

## Unreleased

- My words → Add words also looks up English: type "water" or "to eat" and pick the Japanese word to add. Words whose
  meaning is just what you typed come first, JLPT words before rarer ones. Something that's both romaji and English
  ("sake") shows both, under headings.
- My words: under New words a day, a table of how long it takes to meet every word of each JLPT level (N5 first,
  each level counting the ones before it) at 5, 10, 15 and 20 a day and at your own number, which updates as you
  type.
- **MAJOR.** Reviews are scheduled with FSRS, the Free Spaced Repetition Scheduler Anki uses,
  instead of the fixed 12-level ladder, for kana, kanji and words. It adapts to how hard each card is. Correct
  counts as Good, wrong as Again. New setting: Desired retention (default 90%). Stages on the charts and stats now
  come from card stability. Existing cards convert when progress loads (stability from the level's wait, due date
  kept); the progress format is now 5.
- FSRS-6 with its default parameters, following py-fsrs step for step and checked against its reference values
  (it was FSRS-5). New cards get their first-day reviews again (15 min, 1 h and 4 h after the lesson) before FSRS's
  waits in days, and a missed card one an hour later. Waits of 3 days or more spread by FSRS's own fuzz. Old
  level cards convert card by card wherever they turn up. Mastered starts at a month's stability, as it did
  before FSRS, and a card's details show its stability and difficulty.
- **MAJOR: progress format 7.** Progress is stored and sent packed: cards grouped by character or word, each
  a short list of numbers, with times counted from 2020. A learner with every JLPT card learned (23,097 cards)
  now takes 1.4 MB instead of 3.9 MB, well inside the 4 MB an account may store and Safari's ~5 MB for a site.
  To fit, cards keep stability to 3 significant digits, difficulty to 2 decimals, and due and learned times to
  the minute. Progress from every earlier format converts, card by card, wherever it turns up: an old page's
  answers, an import or a snapshot. Pages still running format 6 are asked to reload, as with every format change.
- Typed answers and romaji for loanwords with small vowels and ヴ now read properly: フォ is "fo", ティ "ti",
  ウィ "wi", シェ "she", ヴァ "va" (スマートフォン is "sumaatofon", not "sumaatofuon").
- Linked accounts: a self-hosted copy can keep an account in sync, both ways, with an account on the public site
  (Settings → Linked account). It keeps only the sign-in there, never the password, pauses and says which copy
  needs updating if their progress formats differ, and asks to sign in again when the sign-in stops working.
- Works offline and installs as an app: Add to Home Screen on iPhone and iPad, Add to Dock on a Mac. A service
  worker keeps the app's files on the device (the server works out which from the files it serves, so new ones
  are included), keeps each level's stroke data once used, and never keeps the API. A new version installs in
  the background and the app switches to it on the home screen. On iOS the Home Screen app has its own storage:
  sign in there once.
- My words (on the Words tab): your own pool of words, JLPT list or not. Look a word up in the dictionary (JMdict)
  by kanji, kana or romaji, pick the entry, and it joins your queue, with the sentence you met it in (shown on its
  cards) and, if you like, its kanji. Or queue the next words of a JLPT level. New words come a few at a time up
  to a daily goal (5, 10, 15, 20 or your own number, with minutes a day), only after the day's reviews, pausing
  while reviews pile up; "Learn now" starts one at once. The My words list filters by source and stage, and edits
  or removes words. The pool and the goal sync with your account.
- Progress format 6 (`FORMAT` in `js/merge.js`): adds `words` (the pool), `inbox` (for quick capture, coming next)
  and `prefs` (settings that belong to the account, such as the daily goal). A word keeps a meaning and a sentence
  of up to 200 characters each, and the inbox up to 500 items. Older progress converts as it loads;
  pages from before this release need a reload to keep syncing, and a linked self-hosted copy pauses until it
  is updated too.
- `GET /api/dict?q=` looks words up (server/dictionary.js, from `server/dict/jmdict.txt`, built by
  `tools/build_dictionary.py`).

- The choice of what Review includes (hiragana, katakana, kanji, words) moved from its own row into a small
  menu on the Review button, with how many are due in each. The saved choice is unchanged.
- Deploys come from GitHub Actions: every merge to `main` runs the tests, deploys to staging, checks it there,
  backs up the public database and puts the same image on the public site (`.github/workflows/deploy.yml`,
  set up once with `tools/gcp-github-setup.sh`; see docs/deploy.md). `tools/deploy.sh` is gone.
- Pull requests run CI: the store tests against SQLite and the Firestore emulator, shellcheck, the workflows'
  lint, and the container image starting and answering.

## 0.9.1 (2026-11-27)

- Usage totals are saved every minute even when no new counts arrive (they used to wait for the next one).
## 0.9.0 (2026-11-27)

- Usage metrics, built in and private: the app sends anonymous totals (visits, answers, characters written and
  learned, lessons, drills, workouts), with or without an account, and the server counts sign-ups, sign-ins
  and syncs. Daily visitors and active accounts are counted by one-way codes kept for two days.
  `node server/admin.js metrics [days]` prints the report. No cookies, no third parties.
- Settings → Share anonymous usage counts (off from the start if the browser asks not to be tracked), and the
  privacy note explains it all.
## 0.8.0 (2026-11-27)

- The "☕ Buy me a coffee" link moves from the bottom of the home page to the header (just ☕ on phones).
- The public site's address is https://kanadojo.web.app (Firebase Hosting in front of Cloud Run). Pages opened
  at the service's `run.app` address redirect there (`--public-url`).
- Visitors' addresses are read correctly behind Firebase Hosting (`--proxy-nets`), so the per-address
  sign-up limit still applies to each visitor rather than to Firebase.
## 0.7.1 (2026-11-27)

- Fix: the Firestore store wrote to `null/...` before it had worked out the project's path (found by the
  first test run against real Firestore; nothing was deployed).
- `tools/gcp-setup.sh` makes the backup bucket through the Cloud Storage API, since `gcloud storage` crashes
  when gcloud runs on Python 3.14.

## 0.7.0 (2026-11-27)

- An optional "☕ Buy me a coffee" link (`--donate`, `KANA_DONATE_URL`) on the home page, in Settings and
  in About, mentioned in the privacy note. It's only a link: nothing is loaded from the donation site.

## 0.6.0 (2026-11-27)

- Staging and the public site share one Google Cloud project, each with its own Cloud Run service, Firestore
  database and service account. `--database` (`KANA_FIRESTORE_DB`) picks the Firestore database.
- `tools/deploy.sh` checks each deploy by reading Firestore as the service, and on staging by making,
  syncing and deleting a throwaway account.
## 0.5.0 (2026-11-27)

- Storage is split into rules (`server/accounts.js`) and a store that only keeps things
  (`server/store/sqlite.js`), with a test suite every store must pass (`npm test`).
- A Firestore store (`server/store/firestore.js`, `--store firestore`) for running on Google Cloud, using
  Firestore's REST API (still no dependencies). `npm run test:firestore -- <project>` runs the same tests
  against it.
- Hosting on Google Cloud: a Dockerfile for Cloud Run, `tools/gcp-setup.sh` (one-time setup) and
  `tools/deploy.sh` (test a release tag, deploy it to staging, then promote the same image to the public site).

## 0.4.0 (2026-11-27)

- Version numbers. The version shows at the bottom of the home page and in Settings, and at `/api/health`.
  A copy running from a git checkout with unreleased changes shows that too, e.g. `0.4.0+dev.1a2b3c4`.
- This changelog, and `npm version` to make a release.
- The `?v=` on the page's files now comes from the version automatically (no more manual bumps).
- A privacy note (Settings → Privacy, and from the sign-up form): what's stored and why, and how to export
  or delete it. The server's `--contact` and `--log-days` fill in who to ask and how long logs are kept.
- Limits on new accounts: 5 per network address and 200 in all (`KANA_SIGNUPS_PER_DAY`) each day.
- An account's stored progress is capped at 4 MB (everything learned is about 3 MB).
- Syncing sends changes within 20 seconds instead of after every answer, and straight away when the app
  is hidden or closed. Sync replies are gzipped (about 5× smaller).
- `--trust-proxy` now takes the number of proxies in front of the server, and the client's address is
  read from the end of `X-Forwarded-For`, where a client can't fake it.

## 0.3.0 (2026-11-27)

- Kanji (the 2,211 JLPT kanji, N5–N1) and about 8,000 JLPT words, each with meaning and reading cards,
  and writing cards for kanji.
- Progress against JLPT N5–N1 (approximately CEFR A1–C1) in Stats.
- Writing drills (trace, faint guide, start points, from memory), a fix-it loop after a missed writing
  card, the Writing workout and Custom sets.
- Voice picker.
- Writing pad: strokes that run off the edge are accepted; a light pen stroke isn't cut short; putting the
  pen down during a drill's pause starts the next round.
- Progress format 4 (longer unit names for kanji and word cards).

## 0.2.0 (2026-11-24)

- A faster 12-level review timeline (first reviews after 15 minutes, 1 hour, 4 hours and 8 hours).
- The Stats screen.

## 0.1.0 (2026-11-24)

- Hiragana and katakana: lessons, spaced-repetition reviews and handwriting practice with stroke-order
  checking.
- Accounts and syncing progress between devices.
