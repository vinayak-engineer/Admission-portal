// Database schema migrations, applied in order and recorded in schema_migrations.
// Kept as a TypeScript module (not .sql files) so serverless bundles always include it.
// To change the schema, append a new entry – never edit an applied migration.

export const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: "001_init.sql",
    sql: `
-- Admissions Portal schema v1
-- Conventions:
--   * Columns ending in _json hold JSON text (arrays/objects); the API parses them.
--   * Dates are ISO strings (YYYY-MM-DD); timestamps are ISO datetime strings (UTC).
--   * verification_status everywhere uses the same vocabulary (see CHECK below).

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- Applicant
CREATE TABLE applicant_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  full_name TEXT, email TEXT, phone TEXT, date_of_birth TEXT,
  nationality TEXT, country_of_residence TEXT,
  passport_number TEXT, passport_expiry TEXT, passport_issuing_country TEXT,
  current_address TEXT,
  degree TEXT, degree_university TEXT, degree_discipline TEXT,
  degree_duration_years REAL, graduation_date TEXT, graduation_status TEXT,
  cgpa REAL, cgpa_scale REAL,
  degree_percentage_equivalent REAL,       -- only if officially converted (e.g. from your university)
  gpa_4_scale REAL,                         -- only if evaluated (e.g. WES)
  class10_board TEXT, class10_percent REAL,
  class12_board TEXT, class12_percent REAL,
  medium_of_instruction TEXT,
  academic_subjects_json TEXT DEFAULT '[]',
  english_tests_json TEXT DEFAULT '[]',     -- [{test, overall, date, sections}]
  ielts_overall REAL, toefl_total REAL, pte_overall REAL, duolingo_score REAL,
  gre_total REAL, gre_quant REAL, gre_verbal REAL, gre_awa REAL,
  gmat_total REAL,
  work_experience_months INTEGER,
  work_experience_json TEXT DEFAULT '[]',   -- [{org, role, start, end, description}]
  internships_json TEXT DEFAULT '[]',
  professional_experience TEXT,
  skills_json TEXT DEFAULT '[]',
  certifications_json TEXT DEFAULT '[]',
  research_experience_json TEXT DEFAULT '[]',
  publications_json TEXT DEFAULT '[]',
  academic_interests_json TEXT DEFAULT '[]',
  career_goals_json TEXT DEFAULT '[]',
  sop_profile TEXT,
  preferred_countries_json TEXT DEFAULT '[]',
  preferred_universities_json TEXT DEFAULT '[]',
  budget_amount REAL, budget_currency TEXT,
  scholarship_required TEXT,
  preferred_intake TEXT,
  other_information TEXT,
  updated_at TEXT
);

-- ---------------------------------------------------------------- Universities
CREATE TABLE universities (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  official_name TEXT,
  normalized_name TEXT NOT NULL UNIQUE,
  aliases_json TEXT DEFAULT '[]',
  country TEXT, city TEXT,
  website TEXT, admissions_url TEXT, intl_admissions_url TEXT, portal_url TEXT,
  domain TEXT,
  tier INTEGER NOT NULL DEFAULT 2 CHECK (tier IN (1, 2)),
  university_type TEXT, ownership TEXT CHECK (ownership IS NULL OR ownership IN ('Public','Private','Other')),
  reputation_notes TEXT, research_strength TEXT, ai_cs_strength TEXT,
  scholarship_availability TEXT, funding_opportunities TEXT,
  tuition_range TEXT, living_costs TEXT,
  application_fee REAL, application_fee_currency TEXT, fee_waiver_info TEXT,
  visa_notes TEXT, notes TEXT,
  last_researched_at TEXT, last_verified_at TEXT,
  data_confidence TEXT CHECK (data_confidence IS NULL OR data_confidence IN ('High','Medium','Low')),
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  notification_prefs_json TEXT DEFAULT '{}',
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import','discovery','sample')),
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_universities_tier ON universities(tier);

CREATE TABLE university_rankings (
  id INTEGER PRIMARY KEY,
  university_id INTEGER NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  source TEXT NOT NULL, year INTEGER,
  scope TEXT NOT NULL DEFAULT 'Global' CHECK (scope IN ('Global','National','Subject')),
  subject TEXT, rank_value INTEGER, rank_band TEXT, notes TEXT, source_url TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_rankings_univ ON university_rankings(university_id);

-- ---------------------------------------------------------------- Programs
CREATE TABLE programs (
  id INTEGER PRIMARY KEY,
  university_id INTEGER NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  official_title TEXT,
  normalized_name TEXT NOT NULL,
  degree_type TEXT NOT NULL CHECK (degree_type IN (
    'Masters','MSc','MS','MA','MEng','MBA','MPhil','Integrated Masters + PhD','Masters leading to PhD','Direct-entry PhD','Other Graduate')),
  program_family TEXT NOT NULL CHECK (program_family IN ('Masters','Integrated Masters + PhD','Doctoral')),
  category TEXT,
  department TEXT, school TEXT,
  program_url TEXT, admissions_url TEXT, portal_url TEXT,
  campus TEXT, study_mode TEXT CHECK (study_mode IS NULL OR study_mode IN ('On-campus','Online','Hybrid')),
  attendance TEXT CHECK (attendance IS NULL OR attendance IN ('Full-time','Part-time','Both')),
  duration_months INTEGER, start_date TEXT, end_date TEXT,
  tuition_amount REAL, tuition_currency TEXT, tuition_period TEXT,
  application_fee REAL, application_fee_currency TEXT,
  scholarship_options TEXT, funding_options TEXT,
  graduate_assistantships INTEGER, teaching_assistantships INTEGER, research_assistantships INTEGER,
  fee_waiver_available TEXT CHECK (fee_waiver_available IS NULL OR fee_waiver_available IN ('Yes','No','Unknown')),
  fee_waiver_eligibility TEXT, fee_waiver_process TEXT, fee_waiver_deadline TEXT,
  funding_deadline TEXT,
  career_outcomes TEXT, notes TEXT, research_notes TEXT,
  source_url TEXT, source_type TEXT, source_is_official INTEGER, source_date TEXT,
  last_checked_at TEXT, last_verified_at TEXT,
  data_confidence TEXT CHECK (data_confidence IS NULL OR data_confidence IN ('High','Medium','Low')),
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import','discovery','sample')),
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (university_id, normalized_name, degree_type)
);
CREATE INDEX idx_programs_univ ON programs(university_id);

CREATE TABLE program_requirements (
  program_id INTEGER PRIMARY KEY REFERENCES programs(id) ON DELETE CASCADE,
  min_degree TEXT,
  min_degree_years REAL,
  required_disciplines_json TEXT DEFAULT '[]',
  accepted_disciplines_json TEXT DEFAULT '[]',
  required_credits TEXT,
  required_subjects_json TEXT DEFAULT '[]',
  math_requirement TEXT CHECK (math_requirement IS NULL OR math_requirement IN ('Required','Recommended','Not required')),
  stats_requirement TEXT CHECK (stats_requirement IS NULL OR stats_requirement IN ('Required','Recommended','Not required')),
  programming_requirement TEXT CHECK (programming_requirement IS NULL OR programming_requirement IN ('Required','Recommended','Not required')),
  cs_requirement TEXT CHECK (cs_requirement IS NULL OR cs_requirement IN ('Required','Recommended','Not required')),
  min_cgpa REAL, min_cgpa_scale REAL, min_cgpa_strict INTEGER DEFAULT 1,
  min_gpa_4 REAL,
  min_percentage REAL,
  min_uk_class TEXT,
  gpa_conversion_notes TEXT,
  english_requirement TEXT,
  ielts_min REAL, ielts_min_band REAL, toefl_min REAL, pte_min REAL, duolingo_min REAL,
  english_waiver_moi INTEGER,              -- 1 = waiver possible with English medium of instruction
  gre_requirement TEXT CHECK (gre_requirement IS NULL OR gre_requirement IN ('Required','Optional','Recommended','Not accepted','Not required')),
  gre_min REAL,
  gmat_requirement TEXT CHECK (gmat_requirement IS NULL OR gmat_requirement IN ('Required','Optional','Recommended','Not accepted','Not required')),
  gmat_min REAL,
  work_experience_months_min INTEGER,
  work_experience_strict INTEGER DEFAULT 1,
  research_requirement TEXT CHECK (research_requirement IS NULL OR research_requirement IN ('Required','Recommended','Not required')),
  prerequisite_courses_json TEXT DEFAULT '[]',
  required_certifications_json TEXT DEFAULT '[]',
  required_documents_json TEXT DEFAULT '[]',
  additional_conditions TEXT,
  country_specific_requirements TEXT,
  international_requirements TEXT,
  case_by_case INTEGER DEFAULT 0,
  eligibility_notes TEXT,
  source_url TEXT, source_is_official INTEGER, last_verified_at TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  updated_at TEXT
);

-- ---------------------------------------------------------------- Intakes (admission cycles)
CREATE TABLE intakes (
  id INTEGER PRIMARY KEY,
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  season TEXT NOT NULL CHECK (season IN ('Spring','Summer','Fall','Winter','Other')),
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  intake_month INTEGER CHECK (intake_month IS NULL OR intake_month BETWEEN 1 AND 12),
  status TEXT NOT NULL DEFAULT 'Information Unverified' CHECK (status IN (
    'Not Announced','Expected','Open','Open – Priority Deadline Passed','Closed','Deadline Passed',
    'Confirmed Available','Not Offered','Information Unverified')),
  rolling_admissions INTEGER DEFAULT 0,
  is_confirmed INTEGER DEFAULT 0,
  notes TEXT,
  source_url TEXT, source_is_official INTEGER, last_verified_at TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (program_id, season, year)
);
CREATE INDEX idx_intakes_program ON intakes(program_id);

CREATE TABLE intake_deadlines (
  id INTEGER PRIMARY KEY,
  intake_id INTEGER NOT NULL REFERENCES intakes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('Application opens','Priority deadline','Application deadline',
    'International deadline','Scholarship deadline','Fee waiver deadline','Funding deadline','Document deadline','Other')),
  date TEXT NOT NULL,
  label TEXT,
  timezone TEXT,
  source_url TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (intake_id, kind, label)
);
CREATE INDEX idx_deadlines_date ON intake_deadlines(date);

CREATE TABLE scholarships (
  id INTEGER PRIMARY KEY,
  university_id INTEGER REFERENCES universities(id) ON DELETE CASCADE,
  program_id INTEGER REFERENCES programs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, amount TEXT, currency TEXT, deadline TEXT,
  eligibility TEXT, url TEXT, notes TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- Sources & history
CREATE TABLE sources (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT,
  source_type TEXT NOT NULL DEFAULT 'Other' CHECK (source_type IN (
    'Official program page','Official admissions page','Official graduate school','Official international admissions',
    'Official scholarship page','Official application portal','Ranking','Directory','News','Other')),
  is_official INTEGER NOT NULL DEFAULT 0,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('university','program','intake','requirements','scholarship')),
  entity_id INTEGER NOT NULL,
  monitor INTEGER NOT NULL DEFAULT 1,         -- include in page-change monitoring
  content_hash TEXT, content_excerpt TEXT,
  discovered_at TEXT NOT NULL, last_checked_at TEXT, last_verified_at TEXT,
  last_check_status TEXT,
  confidence TEXT CHECK (confidence IS NULL OR confidence IN ('High','Medium','Low')),
  verification_status TEXT NOT NULL DEFAULT 'Unverified'
    CHECK (verification_status IN ('Officially Verified','Secondary Source','Unverified','Conflicting Sources','Needs Review','Outdated')),
  notes TEXT,
  UNIQUE (url, entity_type, entity_id)
);

-- Every field change on important records (who/what changed it and from where)
CREATE TABLE research_history (
  id INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL,
  field TEXT NOT NULL, old_value TEXT, new_value TEXT,
  change_kind TEXT, -- deadline | intake | eligibility | tuition | application_fee | fee_waiver | availability | other
  changed_by TEXT NOT NULL CHECK (changed_by IN ('user','discovery','import','system','automation')),
  source_url TEXT, note TEXT,
  changed_at TEXT NOT NULL
);
CREATE INDEX idx_history_entity ON research_history(entity_type, entity_id);

-- Proposed changes that are NOT applied until reviewed (no silent overwrites)
CREATE TABLE pending_changes (
  id INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL,
  field TEXT NOT NULL, current_value TEXT, proposed_value TEXT,
  change_kind TEXT,
  source_url TEXT, source_is_official INTEGER, current_source_url TEXT,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Conflict','Accepted','Rejected')),
  discovery_run_id INTEGER REFERENCES discovery_runs(id) ON DELETE SET NULL,
  detected_at TEXT NOT NULL, resolved_at TEXT
);

-- ---------------------------------------------------------------- Discovery
CREATE TABLE discovery_runs (
  id INTEGER PRIMARY KEY,
  trigger TEXT NOT NULL CHECK (trigger IN ('scheduled','manual','retry')),
  providers_json TEXT DEFAULT '[]',
  scope_json TEXT DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','completed_with_errors','failed','cancelled')),
  started_at TEXT NOT NULL, finished_at TEXT,
  sources_checked INTEGER DEFAULT 0, universities_scanned INTEGER DEFAULT 0,
  programs_found INTEGER DEFAULT 0, programs_added INTEGER DEFAULT 0, programs_updated INTEGER DEFAULT 0,
  universities_added INTEGER DEFAULT 0, notifications_created INTEGER DEFAULT 0,
  failed_searches INTEGER DEFAULT 0,
  errors_json TEXT DEFAULT '[]',
  log_json TEXT DEFAULT '[]'
);

CREATE TABLE discovery_records (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES discovery_runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('university','program','intake','deadline','requirements','fee_waiver','scholarship','page_change','intake_mention')),
  payload_json TEXT NOT NULL,
  matched_entity_type TEXT, matched_entity_id INTEGER,
  action TEXT NOT NULL CHECK (action IN ('added','updated','duplicate','pending_review','ignored','failed')),
  confidence TEXT, source_url TEXT, note TEXT,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- Notifications
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN (
    'New course','New university','Intake announced','Application opened','Deadline approaching','Deadline changed',
    'Eligibility changed','Program unavailable','Scholarship','Fee waiver','Tuition changed','Application fee changed',
    'Page changed','Application incomplete','Documents missing','Ready for review','Automation stopped',
    'Submission needs approval','Application submitted','Decision received','Tier change','Conflicting sources','System')),
  title TEXT NOT NULL, description TEXT,
  university_id INTEGER REFERENCES universities(id) ON DELETE CASCADE,
  program_id INTEGER REFERENCES programs(id) ON DELETE CASCADE,
  intake_id INTEGER REFERENCES intakes(id) ON DELETE SET NULL,
  application_id INTEGER REFERENCES applications(id) ON DELETE CASCADE,
  source_url TEXT,
  verification_status TEXT DEFAULT 'Unverified',
  confidence TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  dismissed INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT UNIQUE,
  discovery_run_id INTEGER REFERENCES discovery_runs(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notifications_unread ON notifications(is_read, dismissed);

-- ---------------------------------------------------------------- Shortlist
CREATE TABLE shortlists (
  id INTEGER PRIMARY KEY,
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  intake_id INTEGER REFERENCES intakes(id) ON DELETE CASCADE,
  priority TEXT NOT NULL DEFAULT 'Research Further' CHECK (priority IN ('Dream','High Priority','Target','Safe','Backup','Research Further')),
  notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_shortlist ON shortlists(program_id, IFNULL(intake_id, 0));

-- ---------------------------------------------------------------- Applications
CREATE TABLE applications (
  id INTEGER PRIMARY KEY,
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  intake_id INTEGER NOT NULL REFERENCES intakes(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'Interested' CHECK (status IN (
    'Interested','Shortlisted','Eligibility Checked','Documents Preparing','Ready to Apply','Portal Registration Pending',
    'Registered','Application In Progress','Application Partially Completed','Application Completed – Not Submitted',
    'Awaiting Fee Waiver','Fee Waiver Requested','Fee Waiver Approved','Fee Waiver Rejected','Payment Pending',
    'Submission Attempted – Verification Pending','Submitted','Submission Confirmation Received','Under Review',
    'Interview Invited','Interview Completed','Additional Documents Requested','Admission Offer Received',
    'Conditional Offer','Rejected','Waitlisted','Withdrawn','Deferred','Application Closed')),
  automation_mode TEXT NOT NULL DEFAULT 'Assisted' CHECK (automation_mode IN ('Assisted','Autofill','Controlled Automation')),
  portal_url TEXT,
  portal_username TEXT,
  credential_id INTEGER REFERENCES credentials(id) ON DELETE SET NULL,
  next_action TEXT,
  submitted_at TEXT, confirmation_ref TEXT,
  decision TEXT, decision_date TEXT,
  interview_date TEXT,
  notes TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (program_id, intake_id)
);

CREATE TABLE application_sections (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key TEXT NOT NULL, name TEXT NOT NULL,
  weight REAL,                                  -- NULL = use the configured default weight
  status TEXT NOT NULL DEFAULT 'Not Started' CHECK (status IN ('Not Started','In Progress','Completed','Not Applicable','Requires Review')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  updated_by TEXT DEFAULT 'user',
  updated_at TEXT NOT NULL,
  UNIQUE (application_id, key)
);

-- Milestones (portal account created, application saved, confirmation received ...)
CREATE TABLE application_progress (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  milestone TEXT NOT NULL,
  achieved INTEGER NOT NULL DEFAULT 1,
  achieved_at TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','automation','system')),
  evidence TEXT,
  UNIQUE (application_id, milestone)
);

CREATE TABLE application_status_history (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_status TEXT, to_status TEXT NOT NULL,
  changed_by TEXT NOT NULL DEFAULT 'user',
  note TEXT,
  changed_at TEXT NOT NULL
);

-- Fee waiver tracker (one per application) incl. application fee
CREATE TABLE fee_waivers (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
  fee_amount REAL, fee_currency TEXT,
  fee_paid INTEGER NOT NULL DEFAULT 0, fee_paid_date TEXT,
  waiver_available TEXT CHECK (waiver_available IS NULL OR waiver_available IN ('Yes','No','Unknown')),
  waiver_eligibility TEXT, waiver_type TEXT, instructions TEXT, deadline TEXT,
  requested INTEGER NOT NULL DEFAULT 0, request_date TEXT,
  status TEXT NOT NULL DEFAULT 'Not Investigated' CHECK (status IN (
    'Not Investigated','Not Available','Available','Eligibility Unknown','Eligible','Not Eligible','Request Not Started',
    'Request In Progress','Requested','Approved','Rejected','Waiver Code Received','Waiver Applied','Application Fee Required')),
  approval_date TEXT, rejection_date TEXT,
  waiver_code TEXT,
  notes TEXT, source_url TEXT,
  updated_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- Documents (checklist only, never files)
-- Catalog of document types with your MASTER readiness status.
CREATE TABLE document_requirements (
  id INTEGER PRIMARY KEY,
  doc_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT,
  default_required INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Not Available' CHECK (status IN ('Not Available','Preparing','Draft Ready','Ready','Needs Revision','Not Required','Submitted')),
  local_reference TEXT,           -- optional file name/path text only (feature disabled by default)
  notes TEXT,
  last_checked_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- Per-application checklist. status NULL = inherit master status from document_requirements.
CREATE TABLE document_readiness (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  doc_key TEXT NOT NULL,
  name TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  required_for TEXT NOT NULL DEFAULT 'Submission' CHECK (required_for IN ('Submission','After admission','Optional')),
  status TEXT CHECK (status IS NULL OR status IN ('Not Available','Preparing','Draft Ready','Ready','Needs Revision','Not Required','Submitted')),
  app_specific_requirement TEXT,
  notes TEXT,
  local_reference TEXT,
  last_checked_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (application_id, doc_key)
);

-- ---------------------------------------------------------------- Calendar extras
CREATE TABLE calendar_events (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('Interview','Document deadline','University event','Reminder','Other')),
  date TEXT NOT NULL,
  application_id INTEGER REFERENCES applications(id) ON DELETE CASCADE,
  program_id INTEGER REFERENCES programs(id) ON DELETE CASCADE,
  university_id INTEGER REFERENCES universities(id) ON DELETE CASCADE,
  notes TEXT,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- Automation
CREATE TABLE credentials (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  portal_url TEXT,
  username TEXT,
  secret_enc TEXT NOT NULL,       -- AES-256-GCM ciphertext; key lives in macOS Keychain (or a 0600 key file)
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE automation_sessions (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('Assisted','Autofill','Controlled Automation')),
  status TEXT NOT NULL DEFAULT 'starting' CHECK (status IN ('starting','running','waiting_for_user','completed','stopped','failed')),
  current_url TEXT,
  stop_reason TEXT,
  summary_json TEXT DEFAULT '{}',
  started_at TEXT NOT NULL, ended_at TEXT
);

CREATE TABLE automation_actions (
  id INTEGER PRIMARY KEY,
  session_id INTEGER REFERENCES automation_sessions(id) ON DELETE CASCADE,
  application_id INTEGER REFERENCES applications(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  mode TEXT,
  action TEXT NOT NULL,
  target TEXT,
  result TEXT NOT NULL CHECK (result IN ('ok','skipped','blocked','error','needs_user')),
  error TEXT,
  approval_status TEXT,
  manual_intervention INTEGER NOT NULL DEFAULT 0,
  details TEXT
);
CREATE INDEX idx_automation_actions_app ON automation_actions(application_id);

CREATE TABLE application_approvals (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('Final submission','Payment','Declaration','Personal statement content')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected','Expired','Used')),
  snapshot_json TEXT NOT NULL,
  requested_at TEXT NOT NULL, decided_at TEXT, decision_note TEXT
);

CREATE TABLE application_submission_records (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  approval_id INTEGER REFERENCES application_approvals(id) ON DELETE SET NULL,
  attempted_at TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('Verified','Verification Pending','Failed')),
  evidence_type TEXT CHECK (evidence_type IS NULL OR evidence_type IN ('Confirmation page','Confirmation email','Portal status','Confirmation number','Manual')),
  confirmation_ref TEXT,
  notes TEXT
);

-- ---------------------------------------------------------------- System
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'user',
  entity_type TEXT NOT NULL, entity_id INTEGER,
  action TEXT NOT NULL,
  details TEXT
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);

CREATE TABLE user_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE search_configurations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  config_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE scheduled_jobs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  frequency TEXT NOT NULL CHECK (frequency IN ('hourly','daily','every_3_days','weekly','every_2_weeks','monthly')),
  enabled INTEGER NOT NULL DEFAULT 1,
  paused INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT, next_run_at TEXT, last_status TEXT, last_error TEXT,
  running INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE saved_views (
  id INTEGER PRIMARY KEY,
  page TEXT NOT NULL,
  name TEXT NOT NULL,
  filters_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (page, name)
);
`,
  },
  {
    name: "002_research_jobs.sql",
    sql: `
-- One row per research request for a university (queue for the automatic research worker).
CREATE TABLE research_jobs (
  id INTEGER PRIMARY KEY,
  university_id INTEGER NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  programs_found INTEGER NOT NULL DEFAULT 0,
  programs_added INTEGER NOT NULL DEFAULT 0,
  programs_updated INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  log_json TEXT DEFAULT '[]',
  discovery_run_id INTEGER REFERENCES discovery_runs(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT
);
CREATE INDEX idx_research_jobs_status ON research_jobs(status, created_at);
CREATE INDEX idx_research_jobs_univ ON research_jobs(university_id);
`,
  },
];
