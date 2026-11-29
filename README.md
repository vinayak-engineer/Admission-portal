# Admissions Portal

A local-first, single-user web application that replaces spreadsheets, PDFs and bookmarks for graduate admissions. It covers universities (Tier 1 / Tier 2), Master's and Integrated Master's + PhD programs, Spring/Fall intakes, explainable eligibility, applications, documents, fee waivers, recurring discovery, notifications, a deadline calendar and a safety-first application automation agent.

Everything runs on your PC. The server listens on `127.0.0.1` only, data lives in one SQLite file, and **documents are never uploaded or stored**. The portal only keeps a readiness checklist.

---

## 1. Quick start

```bash
cd ~/Desktop/admissions-portal
./start.sh
```

Open **http://localhost:4317**.

| Command | What it does |
|---|---|
| `./start.sh` | Builds the UI and starts the portal on port 4317 with your real data (`data/portal.db`) |
| `./start.sh dev` | Development mode with hot reload. UI on http://localhost:5173, API on 4317 |
| `./start.sh demo` | Starts with the **fictional** demo database (`data/demo.db`) so you can explore every screen |

Stop the portal with `Ctrl+C`. Data persists across restarts.

### Setup (already done on this Mac)

- **Node.js 24 LTS** is installed in `~/.local/node` (official build from nodejs.org, checksum-verified). `start.sh` adds it to `PATH` automatically. To use `node`/`npm` in your own terminal, add this line to `~/.zshrc`:
  ```bash
  export PATH="$HOME/.local/node/bin:$PATH"
  ```
- Dependencies are in `node_modules` (`npm install` reinstalls them).
- Chromium for browser automation is installed. Reinstall it with `npm run playwright:install`.

No database server, Docker, Python or Xcode tools are needed. SQLite is built into Node.

---

## 2. First steps

**The main workflow:** click **Add universities** (Dashboard or Universities page), type your Tier 1 and Tier 2 university names or upload your Excel/CSV list, and click **Add & research automatically**. The portal then researches every university by itself (official website, matching Master's and Integrated Master's + PhD courses, Spring/Fall intakes, deadlines, entry requirements, fees, fee waivers, scholarships) and checks your eligibility. Progress shows live; each university takes about 2–4 minutes and several run in parallel. Research runs on a **free engine** – Tavily (finds the official pages; free plan 1,000 credits/month ≈ 100–150 universities, no card) + Google Gemini free tier (reads the pages) – or on Claude if you add an Anthropic key. Add the keys in Settings → AI & search provider; without keys the universities wait in the queue. When a free limit is reached, research pauses and resumes automatically. Excel tiers are detected automatically from a "Tier" column, "Tier 1"/"Tier 2" columns or sheets, or "Tier 1" heading rows.

Optional extras:

1. **Applicant Profile**: review the pre-filled education data (B.Tech CSE–DS, CGPA 6.86/10, Class 10/12, interests, career goals) and add the missing fields: name, contact details, English test, work experience in months (enter `0` if none), academic subjects, preferred countries. Missing values are never assumed. Programs that need them show "missing information".
2. **Import your spreadsheets** (Settings → Import): upload `.xlsx`/`.csv`, map columns, review duplicates and diffs, then import. Download a template from the same screen.
3. **Universities**: set Tier 1 / Tier 2. Switching tier never touches programs, intakes or applications.
4. **Courses → course → Eligibility & requirements**: enter the official requirements. The engine explains each requirement as met, not met, missing, or needs manual verification.
5. **Intakes & deadlines**: add each cycle separately (e.g. Fall 2027 *Open*, Spring 2027 *Not Offered*, Fall 2028 *Expected*).
6. **Shortlist** with a priority, then **Start application** for a specific intake.
7. **Automation Center → Search scope**: set countries, categories, years and schedule, then press **Run discovery now**.

---

## 3. Features and where to find them

| Area | Highlights |
|---|---|
| Dashboard | 17 KPI cards and 9 charts. Every widget responds to 14 global filters (tier, country, university, degree type, family, Spring/Fall, year, eligibility, application status, fee waiver, deadline range, applied/not applied, shortlisted, new discoveries) |
| Universities | Table or card view, tier toggle, search and filters, rankings, scholarships, notification mute, archive, CSV/Excel export, per-university page with programs, applications and change history |
| Courses | All filters and sort orders from the spec, saved views, compare up to 6, duplicate detection, conservative degree classification (never mislabels a standalone PhD/Master's as integrated) |
| Eligibility engine | Statuses: *Eligible*, *Potentially Eligible*, *Not Eligible*, *Requires Manual Review*, *Profile Incomplete*. Gives a weighted score, a separate interest-relevance score, line-by-line reasons, warnings and next steps. Mandatory requirements dominate. Grade-conversion estimates are never used to declare you eligible |
| Applications | Table, Kanban (drag and drop with audit history; "Submitted" requires evidence) and a fee-waiver tracker. Each application has 16 weighted sections, milestones, a next-action hint, status history, and approval and submission records |
| Documents | Master checklist: update your CV status once and every application inherits it. Per-application overrides and requirements. No upload fields anywhere |
| Calendar | Month, 2-week, upcoming and list views. Tier colour-coding. 7/30/60-day and overdue counts. Custom events (interviews, document deadlines) |
| Discovery & Notifications | Notification centre with filters and actions (view, shortlist, apply, add intake, verify, open source, read/dismiss), a review queue for detected changes (accept/reject, conflicts) and run history with logs |
| Automation Center | Discovery status, controls (run, pause/resume, retry failed, schedule), search scope, external-service transparency, scheduled jobs, agent sessions, interventions, errors and full logs |
| Settings | Notification preferences, reminder days, completion weights, eligibility rules, AI and search provider, encrypted credential vault, import, export, backups and restore, audit log |

---

## 4. Discovery engine

Two providers, configurable in **Automation Center → Search scope**:

1. **Official page monitor** (no API key needed). It fetches every official program/admissions URL in your database, takes a baseline, and alerts you when admissions-related content changes (with any dates mentioned). It also flags newly mentioned intakes (e.g. "Spring 2028") as *unverified* notifications. It never edits your records.
2. **Claude web research** (needs an Anthropic API key). For each research task (your existing universities, least recently researched first, plus new-university discovery per country), Claude searches the web, favouring official university pages, writes notes with source URLs, and converts them into strictly typed candidates.

Every candidate goes through the same pipeline: validate → classify degree type → match university (normalised name, domain, aliases) → match program → **add**, or **compare**. When a value differs from yours (deadline, intake status, tuition, fee, fee waiver, requirements), it becomes a **pending change** for you to review. It is never applied silently. A non-official value that contradicts an official one is marked **Conflicting Sources** and both links are shown. Each record stores its source URL, official flag, confidence and dates. History is kept for every change.

- **Schedule:** default weekly (daily, every 3 days, weekly, every 2 weeks, monthly). The first run happens 10 minutes after the first start. A run missed while the PC was off happens at the next start.
- **Cost control:** "Max research tasks per run" (default 6).
- **Privacy:** only search criteria are sent to Anthropic (countries, categories, degree types, years, university names). Your applicant profile is never sent.

### Enabling the API key
Settings → AI & search provider → paste the key (stored encrypted), **or** create `.env`:
```bash
cp .env.example .env   # then set ANTHROPIC_API_KEY=...
```
Default model: `claude-opus-5-5`. You can switch to Sonnet/Haiku in Settings to lower cost.

---

## 5. Application automation agent

Set the mode per application (Overview tab) or the default mode (Automation Center).

| Mode | Behaviour |
|---|---|
| **Assisted** | No browser control. Gives you a copy-ready data pack from your profile, a checklist and a manual activity log |
| **Autofill** | Opens the portal in a visible Chromium window. You log in; **Scan page** shows what can be filled; **Fill from profile** fills only fields it can map confidently. It never clicks anything |
| **Controlled Automation** | Autofill plus clicking **Save / Next / Back** buttons only |

**Hard safeguards** (enforced in code and covered by tests):
- Never invents data and never writes SOPs or essays. Free-text questions are left for you.
- Never ticks declarations or terms, never fills payment fields, never clicks payment buttons.
- Stops and hands over on CAPTCHA, verification codes/MFA, or "access denied" pages.
- Never uploads files. You upload documents yourself.
- Final submission needs a **review snapshot** that you approve by typing `I have reviewed this application`. The approval is valid for 24 hours and works once. Required declarations must already be ticked by you. Even then an application is only marked *Submitted* when a confirmation page, email or number is detected or recorded. Otherwise the status is *Submission Attempted – Verification Pending*.
- Portal passwords are stored encrypted (AES-256-GCM, master key in the macOS Keychain). They are never shown again, never returned by the API and never logged.

**Try it safely:** set an application's portal URL to `http://localhost:4317/mock-portal/` (a built-in fake portal with registration, a form, essay, upload, declaration, payment and submit) and walk through the Automation tab.

> Some university portals block automation or forbid it in their terms. If the agent is stopped, continue manually. The portal never tries to bypass restrictions.

---

## 6. Data, backups and restore

- Database: `data/portal.db` (SQLite, owner-only permissions). Override with `DATABASE_PATH`.
- Automatic daily backup to `data/backups/` (last 20 kept). Run one now from Settings → Export & backup or with `npm run backup`.
- Restore from Settings → Export & backup. A safety backup of the current state is made first.
- Export CSV/Excel for universities, courses, applications, shortlist, deadlines, documents and fee waivers, plus a full JSON export (credentials and keys excluded).
- Browser sessions for automation live in `data/browser-profile/`. Delete that folder to sign out of all portals.

---

## 7. Configuration reference

| Setting | Where |
|---|---|
| Port | `PORT` in `.env` (default 4317) |
| Database file | `DATABASE_PATH` in `.env` |
| Anthropic API key | Settings → AI provider, or `ANTHROPIC_API_KEY` in `.env` |
| Disable scheduler | `DISABLE_SCHEDULER=1` |
| Completion weights / partial credit | Settings → Eligibility & completion |
| Reminder days, notification types | Settings → General |
| Discovery scope and schedule | Automation Center |
| Local file-name references on checklist | Settings → Security (off by default; text only, files are never read) |

---

## 8. Hosting on Vercel

The same code runs on Vercel, with these differences:

| | Local app (`./start.sh`) | Hosted on Vercel |
|---|---|---|
| Database | SQLite file `data/portal.db` | Turso (hosted SQLite), via `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` |
| Access | 127.0.0.1 only, no login | Public URL protected by a **password login** (`APP_PASSWORD`), signed 30-day session cookie |
| Scheduled jobs | In-process timer | **Vercel Cron**, daily at 06:00 UTC (`/api/cron/tick`, protected by `CRON_SECRET`), which runs whatever is due (weekly discovery, daily reminders) |
| Discovery runs | Unlimited time | Each run works within a ~4.5-minute budget; remaining research continues in the next run |
| Browser automation | Assisted, Autofill, Controlled | **Assisted only.** Autofill/Controlled need a browser on your computer, so use the local app for those steps |
| Backups | Daily files in `data/backups` | Turso point-in-time backups + Export → JSON |
| Credential encryption key | macOS Keychain | `ENCRYPTION_KEY` environment variable |
| Import file size | 15 MB | 3 MB (Vercel request limit) |

### Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Required | Notes |
|---|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | yes | Added automatically when you connect Turso from the Vercel Marketplace (Storage tab) |
| `APP_PASSWORD` | yes | Your sign-in password: long and unique. Set it yourself |
| `SESSION_SECRET` | yes | Random, 32+ characters (signs login cookies) |
| `ENCRYPTION_KEY` | yes | 64 hex characters (encrypts saved portal credentials / API key). **Never change it** after saving credentials |
| `CRON_SECRET` | yes | Random string. Vercel Cron sends it automatically |
| `ANTHROPIC_API_KEY` | optional | Enables Claude web research (or save it in Settings) |

Generate random values with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Deploy / redeploy
```bash
export PATH="$HOME/.local/node/bin:$PATH"
npx vercel login          # once
npx vercel deploy --prod  # each release
```
The app fails closed: until the login variables are set it answers "not configured" instead of exposing data.

### Moving local data to the hosted database
```bash
npx vercel env pull .env.local                     # gets the Turso URL/token (file is git-ignored)
set -a; source .env.local; set +a
npm run db:copy-to-turso -- --yes                  # REPLACES hosted data with data/portal.db
rm .env.local
```

To work locally against the hosted data (e.g. for Autofill), start the local app with `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` set: both copies then share one database.

---

## 9. Testing

```bash
export PATH="$HOME/.local/node/bin:$PATH"
npm test            # 66 automated tests (≈7 s), including a real headless-browser run against the mock portal
npm run test:turso  # same suite through the Turso (libsql) driver
npm run typecheck   # TypeScript
```

The tests cover university CRUD/tier/search, course de-duplication, Spring/Fall separation, the eligibility engine (and its recalculation when your profile or requirements change), application lifecycle, dynamic completion and configurable weights, document readiness, fee waivers, deadline reminders, intake status refresh, discovery ingestion/dedupe/change detection/conflicts, page monitoring, import (CSV + Excel, diffs, duplicates), export, approval workflow, submission evidence, automation safeguards, credentials and security headers.

---

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| `node: command not found` | Use `./start.sh`, or `export PATH="$HOME/.local/node/bin:$PATH"` |
| Port 4317 in use | Another instance is running. Close it, or set `PORT=4318` in `.env` |
| macOS asks whether "node" may access the Desktop folder | Allow it. The project lives on your Desktop |
| Discovery says "Limited mode" | Add an Anthropic API key (section 4) |
| Discovery run fails for some pages | Some sites block automated requests or moved pages. Use **Retry failed** or verify manually |
| "Could not start Chromium" | `npm run playwright:install` |
| Agent stopped with "CAPTCHA" / "verification code" | Complete the step in the open browser window, then click **I've done my part – continue** |
| Eligibility shows "Requires Manual Review" | Usually a grade-scale conversion. Enter your official percentage equivalent or evaluated 4.0 GPA in the profile |
| Something looks wrong after an import | Restore the automatic pre-import state from Settings → Export & backup |

---

## 11. Project structure

```
api/index.ts       Vercel serverless entry (wraps the same Express app)
server/            Express API (TypeScript, run with tsx)
  db/              database connection (SQLite file or Turso), schema migrations, defaults
  lib/             eligibility engine, completion, normalisation, services, crypto, settings
  routes/          REST endpoints (core, programs, applications, dashboard, discovery, automation, data)
  discovery/       ingestion pipeline + providers (page monitor, Claude web research)
  automation/      Playwright agent, safeguards, field mapping, mock portal
  scheduler.ts     persistent job scheduler, reminders, intake refresh, backups
shared/constants.ts  domain vocabulary shared by server and UI
web/src/           React + Tailwind UI (pages/, components/)
tests/             Vitest suites
docs/ARCHITECTURE.md  product requirements, architecture, data model, roadmap
```
