# Database migration plan: Firebase → a backend you control

Status: **proposal, nothing executed yet.**
Decision (2026-12-07): **Supabase free tier + automatic keep-alive.** PocketBase and Cloudflare were considered and not chosen.
Scope (2026-12-08): **complete switch off Firebase** (database, auth, storage and hosting). **Firebase is only ever read, never written.** The data export is read-only, and Firebase config, rules and data stay exactly as they are.

Simplified (2026-12-08): **course project, so dummy data only.** No Firebase data export, no SMTP, no password resets. "Confirm email" is OFF. Dummy logins (admin, HMC members, warden, 2 students) are created through public sign-up, plus seeded sample data for every page. Steps 6–7 below are replaced by this seeding.

Progress:
- [x] `supabase/schema.sql` written and tested (41/41 checks on a real Postgres engine)
- [x] Step 1: Supabase project `hmc-portal` set up ("Confirm email" off, no SMTP)
- [x] Steps 2–3: `schema.sql` run in the dashboard (39 tables, 156 RLS policies, verified)
- [x] Dummy data: `scripts/seed-supabase.mjs` created 8 admins + 2 students (Dhairya, Divyanshu) and 105 documents across all pages. Logins are in `supabase/.seed-logins.md` (gitignored).
- [x] Step 4: compat layer `js/db/` (`app.js`, `auth.js`, `firestore.js`, `storage.js`, `config.js`, `supabase-client.js`). 39/39 live tests pass. On a switched scratch copy, admin login, dashboard, notices, complaints and chat all worked.
- [x] Step 5: import switch applied (91 lines in 33 files). **The app now runs on Supabase.** All 34 pages were checked as admin, plus the student pages as Dhairya. A student is redirected away from admin pages. A complaint filed through the real UI was saved, then deleted. The production build passes.
  - Fixed 2 bugs that already existed in the app: `food-testing.html` (`u` undefined in track records) and `student-dashboard.html` (`formatDate` not imported).
- [x] Step 9b: keep-alive is a **Netlify Scheduled Function** (`netlify/functions/supabase-keepalive.mjs`, daily at 06:00 UTC), not GitHub Actions. That needs no access to the GitHub repo and never gets auto-disabled. Tested: a live call to `keepalive()` succeeds, it retries on network errors, and it fails loudly on a bad key. Netlify's bundler reads the schedule. **It goes live with the hosting deploy** (needs Netlify env vars `SUPABASE_URL` and `SUPABASE_ANON_KEY`).
- [x] Step 10a: **Live on Netlify: https://hmc-iimbg-portal.netlify.app** (site `hmc-iimbg-portal`, team sarthak0198).
  - Deploy with `npm run build && npx netlify deploy --prod --dir dist --functions netlify/functions`.
  - Env vars SUPABASE_URL and SUPABASE_ANON_KEY are set, and the keep-alive function is deployed.
  - Checked: all 34 pages return 200 and Supabase Auth is reachable from the live domain.
  - Fixed along the way: `chat.html` was missing from the Vite build inputs, and the favicon path.
- [x] Step 10b: Supabase Auth Site URL set to https://hmc-iimbg-portal.netlify.app, with redirect `https://hmc-iimbg-portal.netlify.app/**` (localhost entries kept for development)
- [x] Logins: easy-to-remember passwords (the pattern is kept only in the local, gitignored `supabase/.seed-logins.md`), and the owner account Sarthak Mohanty (HMC Head, `#HMC_27_009`) was added. Use `node scripts/seed-supabase.mjs --logins-only` to change logins without resetting data; set `HMC_SEED_PASSWORD_SUFFIX` to switch everyone to a new "<FirstName><suffix>" pattern.
- [ ] Step 10c: point the Android app (`capacitor.config.json` `server.url`) at the Netlify URL and rebuild

## 1. What the app uses Firebase for today

Audited across 34 files (`js/`, root pages, `admin/`, `events/`):

| Firebase service | Usage | What has to be replaced |
|---|---|---|
| **Firestore** | ~500 calls: `getDocs` 98, `updateDoc` 95, `getDoc` 55, `addDoc` 40, `setDoc` 33, `deleteDoc` 29, `where` 36, `orderBy` 18, `serverTimestamp` 37 | Data storage and queries across 29 collections and 10 subcollections |
| | `runTransaction` ×3 (unique-ID counters in `members.js`, `tasks.js`), `writeBatch` ×3, `increment`, `arrayUnion` | Atomic operations |
| | `onSnapshot` ×2 (chat messages, live profile in `auth.js`) | Realtime updates |
| | `collectionGroup` ×1 (tracking-ID lookup in `events/event-request.html`) | Query across a subcollection |
| | `.toDate()` on timestamps (`utils.js`, `tasks.js`, `chat.html`, `tasks.html`) | Timestamp objects |
| **Auth** | Email/password sign-in, sign-up, email verification, password reset, re-auth, delete user | User accounts |
| | Admin creates accounts using a second Firebase app (`members.js`, `admin/laundry-settings.html`) | Admin-side user creation |
| **Storage** | `uploadBytes` / `getDownloadURL` / `deleteObject` (profile pictures, committee photos) | File storage |
| **Security rules** | `firestore.rules`, 8 roles (admin, subadmin, member, chief_warden, hostel_warden, hostel_supervisor, student) | Access control |
| **Hosting** | `hmc-iimbodhgaya.web.app`, which the Android app (Capacitor) loads | Optional: where the site is served from |

## 2. Recommended target: Supabase (free tier)

Supabase is hosted Postgres with built-in auth, realtime, file storage and an admin dashboard. **You** own the project and have full admin (owner) access.

| Need | Supabase equivalent |
|---|---|
| Firestore collections | Postgres tables (one per collection, with a `data jsonb` column so the schemaless shape is kept) |
| Security rules | Row Level Security (RLS) policies translated rule by rule from `firestore.rules` |
| Transactions / counters | A Postgres function called over RPC (atomic) |
| `onSnapshot` | Supabase Realtime |
| Auth (verify email, reset password) | Supabase Auth |
| Admin creates or deletes users | A small Edge Function that checks the caller is an admin (the service key never goes in the browser) |
| Storage | Supabase Storage buckets with the same path rules |
| Admin access | Supabase dashboard (table editor, SQL, user management) plus the `admin` role in the app |

**Free-tier limits** to be aware of:
- 500 MB database, 1 GB file storage, 50k monthly users. That's plenty for a hostel committee.
- The project **pauses after 7 days with no database activity**. Data is kept and can be restored. **Fix: the keep-alive job** described below.
- The built-in email sender allows only a few emails per hour. You need a free SMTP sender for verification and reset emails (for example Brevo, 300 emails a day, or a Gmail app password).

### Keep-alive (prevents the 7-day pause)

`.github/workflows/supabase-keepalive.yml` is a free scheduled GitHub Actions job in the `Striker-sudo-ops/HMC_IIMBG` repo. Every 3 days it calls a tiny read-only RPC (`keepalive()`, which runs `select 1` and records nothing sensitive), using the public anon key stored as a GitHub secret. That counts as real database activity, so the project never goes 7 days idle.

- The workflow has a manual "Run workflow" button for testing.
- GitHub disables scheduled workflows in repos with no commits for 60 days. To prevent that, the job also makes an empty keep-alive commit every ~50 days.
- If the job ever fails, GitHub emails the repo owner, and you still have 7 days to react.
- Backup plan: a free external pinger (for example cron-job.org) can call the same RPC URL.

## 3. Approach: a separate compatibility layer (Firebase files stay untouched)

The new backend lives in **new, separate files**. Existing Firebase files (`js/firebase-config.js`, `firestore.rules`, `firebase.json`, `.firebaserc`) are **not modified**.

```
js/db/
  backend.js           ← picks 'firebase' or 'supabase' from js/env-config.js
  firestore-compat.js  ← same function names as Firestore (collection, doc, getDocs, where, onSnapshot, runTransaction…)
  auth-compat.js       ← same names as Firebase Auth (signInWithEmailAndPassword, onAuthStateChanged…)
  storage-compat.js    ← same names as Firebase Storage (ref, uploadBytes, getDownloadURL…)
supabase/
  schema.sql           ← tables, indexes, RLS policies, counter function, timestamp triggers
  functions/admin-users/  ← Edge Function: admin create / delete user
scripts/
  export-firestore.js  ← read-only dump of current data (needs an admin signed in to the current app)
  import-supabase.js   ← loads the dump into Supabase
```

Because the compat layer keeps the same function names and return shapes (`snap.docs`, `doc.data()`, `ts.toDate()`), each page only changes **where it imports from**: the gstatic Firebase URL becomes `js/db/…`. The page logic stays the same, so features don't get lost.

The switch is a single setting: `backend: 'firebase'` keeps today's behaviour exactly, and `'supabase'` uses the new backend. Rolling back means changing that one value.

## 4. Execution steps (in order, each with a checkpoint)

| # | Step | Who | Changes to existing files? |
|---|---|---|---|
| 0 | Confirm decisions: Supabase vs PocketBase, migrate existing data or start fresh, move hosting or not | You | None |
| 1 | Create a free Supabase project (your account), set up a free SMTP sender, send me the **project URL + anon (public) key** | You (I can't create accounts or handle passwords for you) | None |
| 2 | Write `supabase/schema.sql`: 39 tables, RLS policies mirroring `firestore.rules`, unique-ID counter function, `updated_at`/timestamp triggers, storage bucket policies | Me | None (new files) |
| 3 | You paste `schema.sql` into the Supabase SQL editor and deploy the Edge Function (or I do it with the Supabase CLI once you've signed in to it) | You / me | None |
| 4 | Build the compat layer in `js/db/` and test it in isolation against Supabase | Me | None (new files) |
| 5 | Repoint imports in the 34 files from the gstatic URLs to `js/db/…`, with `backend: 'firebase'` still on, and confirm the app behaves exactly as today | Me | **Yes: import lines only, in page/JS files.** No DB config touched. Needs your OK. |
| 6 | **Data migration** (if wanted): someone signs in to the *current* app as admin, `export-firestore.js` dumps everything read-only to `local-db/`, `import-supabase.js` loads it | You sign in, I run it | None |
| 7 | Accounts: Firebase password hashes **cannot be exported without Firebase console access**, so every existing user is created in Supabase with the same email and gets a "set your password" email. Existing Firebase UIDs are kept as the app-level user ID, so `createdBy`, `adminUid` and similar references keep working. | Me (script) + users click the email | None |
| 8 | Switch to `backend: 'supabase'` locally and test every page and role: login/register/verify, members, tasks, chat (realtime), menu/feedback, laundry, complaints, notices, calendar, TDS/hygiene/electricity, events and subpages, admin pages, uploads | Me + you | `js/env-config.js` (local, gitignored) |
| 9 | Make yourself admin: your Supabase dashboard owner account plus your app user with `role = admin` | Me (SQL) | None |
| 9b | Add the keep-alive workflow and the `keepalive()` RPC, store the anon key + URL as GitHub secrets, and trigger one manual run to confirm it works | Me (files) + you (add the 2 secrets in GitHub settings) | None (new file) |
| 10 | Go live: deploy the site to free hosting you control (Cloudflare Pages, connected to the GitHub repo), set the Supabase Site URL to it, update `server.url` in `capacitor.config.json` and rebuild the Android app. Remove the Firebase SDK imports from the code. The Firebase project itself is left untouched (not deleted) as a read-only archive. | Me + you | Yes: hosting config, Capacitor URL |

## 5. Risks and what I need from you

- **Existing data:** without someone signing in as admin to the current app, only `meta` and `campus_events` can be migrated. Everything else would start empty.
- **Passwords** can't be carried over (step 7). Users reset them once.
- **Hosting:** if Firebase Hosting is also out of your control, the Android app keeps loading the old site until step 10 is done.
- **Free-tier pause:** handled by the keep-alive (step 9b). If GitHub Actions stops, the project pauses after 7 idle days but keeps its data and can be restored from the dashboard.
