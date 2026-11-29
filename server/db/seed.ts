import { all, get, insert, nowIso, run } from './index.js';
import { DEFAULT_SECTIONS, DOCUMENT_CATALOG } from '../../shared/constants.js';

export const DEFAULT_SETTINGS: Record<string, any> = {
  completion_weights: Object.fromEntries(DEFAULT_SECTIONS.map((s) => [s.key, s.weight])),
  in_progress_credit: 0.5,
  reminder_days: [30, 14, 7, 3, 1],
  notification_prefs: {
    'New course': true, 'New university': true, 'Intake announced': true, 'Application opened': true,
    'Deadline approaching': true, 'Deadline changed': true, 'Eligibility changed': true, Scholarship: true,
    'Fee waiver': true, 'Page changed': true, 'Documents missing': true, 'Application incomplete': true,
    'Automation stopped': true, 'Submission needs approval': true,
  },
  intake_years: [2027, 2028],
  season_preference: ['Fall', 'Spring'],
  discovery: {
    providers: ['page_monitor', 'claude'],
    countries: [],
    regions: [],
    universities: [],
    tiers: [1, 2],
    program_categories: [
      'Computer Science', 'Artificial Intelligence', 'Data Science', 'Machine Learning', 'Business Analytics',
      'Information Systems', 'Technology Management', 'Product Management',
    ],
    degree_types: ['Masters', 'Integrated Masters + PhD'],
    seasons: ['Fall', 'Spring'],
    years: [2027, 2028],
    min_ranking: null,
    tuition_budget: null,
    scholarship_preference: 'Any',
    research_interests: [],
    max_duration_months: null,
    max_queries_per_run: 6,
    discover_new_universities: true,
    auto_add_programs: true,
    detect_intake_mentions: true,
  },
  ai: { provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' },
  search: { provider: 'claude_web_search' },
  automation: {
    default_mode: 'Assisted',
    headless: false,
    allow_local_file_references: false,
    slow_mo_ms: 150,
  },
  eligibility_rules: {
    // Used ONLY to show an estimate; results based on estimates are always flagged for manual review.
    cgpa_to_percentage_multiplier: 9.5,
    moi_counts_as_english_proof: false,
    deadline_warning_days: 14,
  },
  backup: { keep_last: 20 },
};

const INITIAL_PROFILE = {
  degree: 'B.Tech',
  degree_discipline: 'Computer Science – Data Science',
  degree_university: 'ABES Engineering College, Ghaziabad',
  degree_duration_years: 4,
  graduation_date: '2026-06',
  cgpa: 6.86,
  cgpa_scale: 10,
  class10_board: 'CBSE', class10_percent: 81.1,
  class12_board: 'CBSE', class12_percent: 77.9,
  medium_of_instruction: 'English',
  academic_interests_json: [
    'Computer Science', 'Artificial Intelligence', 'Data Science', 'Machine Learning', 'Business Analytics',
    'Data Analytics', 'Information Systems', 'Technology Management', 'Product Management', 'Project Management',
    'Management Information Systems', 'Digital Transformation', 'Computer Engineering', 'AI for Business',
    'Analytics and Management', 'Interdisciplinary AI',
  ],
  career_goals_json: [
    'Technical Project Management', 'Product Management', 'AI Product Management', 'Technology Management',
    'Program Management', 'Data and AI-driven products', 'Digital Transformation', 'Analytics', 'Technology consulting',
  ],
  other_information:
    'Prefers programs that help transition into product, technology, project, analytics, and management roles. Class 10/12 percentages are approximate.',
};

export function ensureDefaults() {
  const now = nowIso();
  if (!get('SELECT id FROM applicant_profile WHERE id = 1')) {
    insert('applicant_profile', { id: 1, ...INITIAL_PROFILE, updated_at: now });
  }
  const haveDocs = new Set(all<{ doc_key: string }>('SELECT doc_key FROM document_requirements').map((r) => r.doc_key));
  DOCUMENT_CATALOG.forEach((d, i) => {
    if (!haveDocs.has(d.key)) {
      insert('document_requirements', {
        doc_key: d.key, name: d.name, category: d.category, default_required: d.defaultRequired ? 1 : 0,
        status: 'Not Available', sort_order: i,
      });
    }
  });
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    run('INSERT OR IGNORE INTO user_settings (key, value_json, updated_at) VALUES (?,?,?)', [key, JSON.stringify(value), now]);
  }
  const jobs = [
    { name: 'discovery', description: 'Admissions research & discovery (web search + official page monitoring)', frequency: 'weekly' },
    { name: 'deadline_reminders', description: 'Deadline reminders, incomplete applications and missing documents', frequency: 'daily' },
    { name: 'intake_status_refresh', description: 'Mark intakes as Deadline Passed / Priority Deadline Passed from recorded dates', frequency: 'daily' },
    { name: 'backup', description: 'Local database backup', frequency: 'daily' },
  ];
  for (const j of jobs) {
    run('INSERT OR IGNORE INTO scheduled_jobs (name, description, frequency, next_run_at) VALUES (?,?,?,?)', [
      j.name, j.description, j.frequency,
      j.name === 'discovery' ? new Date(Date.now() + 10 * 60_000).toISOString() : now, // first discovery run 10 minutes after first start
    ]);
  }
  const views: [string, string, any][] = [
    ['courses', 'Tier 1 – Fall 2027 – Eligible', { tier: '1', season: 'Fall', year: '2027', eligibility: 'Eligible' }],
    ['courses', 'Tier 1 – Spring 2027', { tier: '1', season: 'Spring', year: '2027' }],
    ['courses', 'Tier 2 – Fall 2027 – Fee Waiver Available', { tier: '2', season: 'Fall', year: '2027', feeWaiver: 'Yes' }],
    ['courses', 'Integrated Masters + PhD Programs', { family: 'Integrated Masters + PhD' }],
    ['courses', 'Eligible AI Programs', { eligibility: 'Eligible', q: 'Artificial Intelligence' }],
    ['courses', 'New Courses Discovered', { origin: 'discovery', sort: 'recent' }],
    ['courses', 'Upcoming Deadlines', { deadlineWithin: '30', sort: 'deadline' }],
    ['applications', 'Applications In Progress', { stage: 'In Progress' }],
    ['applications', 'Applications Requiring Documents', { docsIncomplete: '1' }],
  ];
  for (const [page, name, filters] of views) {
    run('INSERT OR IGNORE INTO saved_views (page, name, filters_json, created_at) VALUES (?,?,?,?)', [page, name, JSON.stringify(filters), now]);
  }
}
