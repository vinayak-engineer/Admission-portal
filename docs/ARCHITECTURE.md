# Architecture & Product Plan

## 1. Product requirements (summary)

**Goal:** one local system of record for graduate admissions, replacing spreadsheets, PDFs and bookmarks.

**User:** a single applicant (B.Tech CSE–Data Science, graduating 2026) targeting Master's and Integrated Master's + PhD programs in CS, AI, data, analytics, information systems and technology/product management, for Spring and Fall intakes.

**Must-haves:**
- Tiered university database
- Program database with independent intake records
- Explainable eligibility against official requirements
- Shortlist and comparison
- Applications with weighted completion, a document checklist (no uploads) and fee-waiver tracking
- Recurring discovery with source verification and change review
- Notifications and calendar
- Approval-gated automation that never bypasses security
- Import, export and backups
- Local-only privacy

**Non-goals (v1):**
- Multi-user accounts or cloud hosting
- Email, desktop or calendar push (left as extension points)
- Storing documents

## 2. Technical stack decision

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node.js 24 LTS (user-local install) | One language end to end. No admin rights or compilers needed on this Mac (no Xcode tools / Python present) |
| Database | SQLite via built-in `node:sqlite` | Zero setup, single file, transactions and constraints. No native module to compile |
| Data access | Thin typed helper layer + SQL migrations | Full control of constraints and queries without ORM code generation; schema lives in `server/db/migrations` |
| API | Express 5 + Zod (discovery validation) | Simple, well known |
| UI | React 19, Vite, Tailwind, TanStack Query, Recharts, lucide | Modern SaaS-style UI. A single build is served by the API in production |
| Scheduling | DB-backed scheduler (`scheduled_jobs`) | Survives restarts; catches up missed runs |
| Automation | Playwright (Chromium, persistent profile per application) | Reliable form access, a visible window for human hand-over |
| AI | Anthropic SDK: `claude-opus-5-5`, web_search/web_fetch server tools, structured outputs | Discovery research and extraction. Optional; the app runs in limited mode without it |
| Secrets | AES-256-GCM, master key in macOS Keychain | No plaintext passwords or keys at rest |
| Tests | Vitest + Supertest + Playwright | Unit, API and end-to-end |

## 3. System architecture

```
Browser (React SPA) ──HTTP (localhost only, X-Portal-Client header)──► Express API
                                                                       │
     ┌─────────────────────────────────────────────────────────────────┼───────────────────────────────┐
     │ routes/*  →  lib/services (enrichment: eligibility, completion, next action, docs, deadlines)    │
     │           →  lib/eligibility (pure)   lib/completion (pure)   lib/normalize (pure)              │
     │ scheduler → jobs: discovery · deadline_reminders · intake_status_refresh · backup               │
     │ discovery/engine → providers/pageMonitor (HTTP GET official URLs)                               │
     │                  → providers/claude (Anthropic API: web_search + web_fetch → notes → JSON)       │
     │                  → ingest (validate → match → add / pending change → history → notify)          │
     │ automation/agent (Playwright) → safeguards + fieldMap (pure) → automation_actions log           │
     └─────────────────────────────────────────────────────────────────┬───────────────────────────────┘
                                                                       ▼
                                                     SQLite file (data/portal.db, WAL, 0600)
```

## 4. Data model (main tables)

| Spec entity | Table(s) | Notes |
|---|---|---|
| ApplicantProfile | `applicant_profile` (single row) | Lists stored as JSON columns (`*_json`) |
| Universities, UniversityRankings | `universities`, `university_rankings` | `normalized_name` UNIQUE; `tier` CHECK (1, 2) |
| Programs | `programs` | UNIQUE(university, normalized_name, degree_type); `program_family` distinguishes Masters / Integrated / Doctoral |
| ProgramEligibilityRequirements | `program_requirements` (1:1) | Structured fields + strictness flags + case-by-case |
| Intakes, IntakeDeadlines | `intakes`, `intake_deadlines` | UNIQUE(program, season, year): Spring and Fall are independent rows |
| ApplicationFees, FeeWaivers | `fee_waivers` (1 per application, incl. fee amount/paid) + program-level fee fields | |
| Scholarships | `scholarships` | University- or program-level |
| Sources | `sources` | URL, type, official flag, hashes for page monitoring, verification |
| ResearchHistory | `research_history` | Field-level change log (user / discovery / import / system / automation) |
| (change review) | `pending_changes` | Differing discovered values awaiting accept/reject; `Conflict` status |
| DiscoveryRecords | `discovery_runs`, `discovery_records` | Run stats, logs, errors (for retry), per-candidate outcome |
| Notifications | `notifications` | `dedupe_key` UNIQUE prevents repeats |
| Shortlists | `shortlists` | Unique per (program, intake or "any") |
| Applications | `applications` | UNIQUE(program, intake), so separate Spring/Fall applications are possible |
| ApplicationSections | `application_sections` | Weight NULL = configured default |
| ApplicationProgress | `application_progress` + derived milestones | |
| DocumentRequirements, DocumentReadiness | `document_requirements` (master catalog/status), `document_readiness` (per application, NULL status = inherit) | |
| AutomationSessions, AutomationActions | same names | Redacted logs; `manual_intervention` flag |
| ApplicationApprovals, ApplicationSubmissionRecords | same names | Snapshot JSON; evidence-based verification |
| AuditLogs, UserSettings, SearchConfigurations, ScheduledJobs | same names (+ `saved_views`, `credentials`, `calendar_events`, `application_status_history`) | |

## 5. Key flows

1. **Manual research:** add university → add course → record official requirements → add intakes/deadlines → see eligibility → shortlist → create application (specific intake).
2. **Discovery:** scheduled/manual run → candidates → new records (notified) or pending changes (review queue) → accept (applied with history) / reject.
3. **Application:** sections and documents progress → completion % and auto status → fee waiver → automation session (optional) → review snapshot → approval → submission with evidence → decision.
4. **Reminders:** daily job notifies at configured day thresholds before deadlines of shortlisted/applied programs, and about incomplete applications or missing documents close to a deadline.

## 6. Roadmap (implemented phases and next steps)

| Phase | Status |
|---|---|
| 1 Foundation (layout, DB, profile, universities, tiers, CRUD) | Done |
| 2 Course management (programs, intakes, deadlines, requirements, eligibility) | Done |
| 3 Dashboard (KPIs, charts, filters, applications, completion, shortlist, compare, search) | Done |
| 4 Document readiness (no uploads) | Done |
| 5 Fee waiver tracking | Done |
| 6 Automated discovery (page monitor + Claude research, dedupe, change review, history) | Done |
| 7 Application automation (Playwright agent, safeguards, approvals, verification, logs) | Done |
| 8 Calendar & notifications | Done |
| 9 Import / export | Done |
| 10 QA & deployment (60 tests, security review, backups, docs) | Done |

**Possible next steps:**
- Email, desktop and calendar (ICS) reminder delivery
- Extra search-API providers
- Multi-page autofill scripts per known portal (e.g. common application platforms)
- Code-splitting the UI bundle
- Packaging as a double-click macOS app
