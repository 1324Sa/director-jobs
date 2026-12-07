# Director Jobs

Real job openings in Saudi Arabia and abroad, in one dark-themed app, with a direct **Apply** button on every listing.

- **Web:** https://1324sa.github.io/director-jobs/
- **Android:** https://github.com/1324Sa/director-jobs/releases/latest/download/DirectorJobs.apk

## What it does
- Lists every job with title, company, location (Saudi city when known), type, field, date posted and the application deadline when the source gives one.
- Filters: Saudi Arabia / Gulf / Remote / Worldwide, city, field, job type, "employer sites only", and saved jobs. Search works in English and Arabic; the interface switches between English and Arabic.
- Updates itself: a new jobs list is published about every 2 hours; the app fetches it when it opens, when you switch back to it, and every 30 minutes while open. When a newer APK is released, the Android app shows a banner to update.
- **Apply** opens the posting's own application page. On Android it opens in a Chrome tab, so you stay signed in to sites you already use.

## Where the jobs come from
A GitHub Actions job (`.github/workflows/update-site.yml`) runs `scripts/fetch-jobs.mjs` every 2 hours and publishes the result to the website (Jooble is searched about twice a day to stay within its daily limit, shared with 0 Developer). The Android app downloads that same list each time it opens.

| Source | What it adds | Needs a key? |
|---|---|---|
| Employer career boards — Greenhouse, Lever, Ashby, Workable, SmartRecruiters (`sources/employers.json`) | Jobs straight from the company, linking to its own application form (marked **✔ Employer site**) | No |
| Remotive, Remote OK, Jobicy, Himalayas | Remote jobs | No |
| The Muse, Arbeitnow | Jobs in many fields and countries | No |
| **Jooble** | All fields: Saudi Arabia, the Gulf, UK, Canada, Germany, Australia. A free key allows 100 requests a day, so each update uses at most 20 per key and keeps the previous Jooble jobs if the limit is reached | Free key → secret `JOOBLE_API_KEY` (optional second key `JOOBLE_API_KEY_SA`) |
| Adzuna | UK, US, Canada, Australia, Germany, Netherlands, Singapore, India | Free key → secrets `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` |

**Add a company:** put its career-board name in `sources/employers.json` (the `acme` in `boards.greenhouse.io/acme`, `jobs.lever.co/acme` or `apply.workable.com/acme`).

**Not included:** LinkedIn, Bayt, Indeed, X/Twitter and other social media. They don't offer public job feeds and their terms forbid automated copying.

## How listings are screened
Every listing is checked before it's published. These are removed:
- no secure (https) application link, or a WhatsApp, Telegram, Google Forms or short link instead of an application page
- requests for registration, processing or visa fees, deposits or money transfers (English and Arabic)
- get-rich, MLM and crypto-signal wording, and spam-style titles
- a passed deadline, or a post older than 60 days
- duplicates (the employer's own page is kept)

The latest per-source counts are at `/data/sources.json`, and in the app under **Sources & safety**.

## Build
- Vite + TypeScript. The Android app is packaged with Capacitor 9.
- `npm run fetch-jobs` collects jobs locally. `npm run dev` previews the site.
- On every push, GitHub Actions builds the APK and publishes it as a release (`.github/workflows/android-apk.yml`).
