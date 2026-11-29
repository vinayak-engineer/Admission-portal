// Shared domain vocabulary for server and web. Keep in sync with the CHECK constraints in
// server/db/migrations/001_init.sql.

export const VERIFICATION_STATUSES = [
  'Officially Verified', 'Secondary Source', 'Unverified', 'Conflicting Sources', 'Needs Review', 'Outdated',
] as const;

export const CONFIDENCE = ['High', 'Medium', 'Low'] as const;

export const DEGREE_TYPES = [
  'Masters', 'MSc', 'MS', 'MA', 'MEng', 'MBA', 'MPhil',
  'Integrated Masters + PhD', 'Masters leading to PhD', 'Direct-entry PhD', 'Other Graduate',
] as const;

export const PROGRAM_FAMILY: Record<string, 'Masters' | 'Integrated Masters + PhD' | 'Doctoral'> = {
  Masters: 'Masters', MSc: 'Masters', MS: 'Masters', MA: 'Masters', MEng: 'Masters', MBA: 'Masters',
  MPhil: 'Masters', 'Other Graduate': 'Masters',
  'Integrated Masters + PhD': 'Integrated Masters + PhD',
  'Masters leading to PhD': 'Integrated Masters + PhD',
  'Direct-entry PhD': 'Doctoral',
};

export const PROGRAM_CATEGORIES = [
  'Computer Science', 'Artificial Intelligence', 'Data Science', 'Machine Learning', 'Business Analytics',
  'Data Analytics', 'Information Systems', 'Management Information Systems', 'Technology Management',
  'Product Management', 'Project Management', 'Digital Transformation', 'Computer Engineering',
  'AI for Business', 'Analytics and Management', 'Interdisciplinary AI', 'Engineering Management', 'Other',
] as const;

export const SEASONS = ['Spring', 'Summer', 'Fall', 'Winter', 'Other'] as const;

export const INTAKE_STATUSES = [
  'Not Announced', 'Expected', 'Open', 'Open – Priority Deadline Passed', 'Closed', 'Deadline Passed',
  'Confirmed Available', 'Not Offered', 'Information Unverified',
] as const;

export const DEADLINE_KINDS = [
  'Application opens', 'Priority deadline', 'Application deadline', 'International deadline',
  'Scholarship deadline', 'Fee waiver deadline', 'Funding deadline', 'Document deadline', 'Other',
] as const;

export const APPLICATION_STATUSES = [
  'Interested', 'Shortlisted', 'Eligibility Checked', 'Documents Preparing', 'Ready to Apply',
  'Portal Registration Pending', 'Registered', 'Application In Progress', 'Application Partially Completed',
  'Application Completed – Not Submitted', 'Awaiting Fee Waiver', 'Fee Waiver Requested', 'Fee Waiver Approved',
  'Fee Waiver Rejected', 'Payment Pending', 'Submission Attempted – Verification Pending', 'Submitted',
  'Submission Confirmation Received', 'Under Review', 'Interview Invited', 'Interview Completed',
  'Additional Documents Requested', 'Admission Offer Received', 'Conditional Offer', 'Rejected', 'Waitlisted',
  'Withdrawn', 'Deferred', 'Application Closed',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const KANBAN_STAGES = [
  'Interested', 'Shortlisted', 'Registration Pending', 'Registered', 'In Progress', 'Ready to Submit',
  'Submitted', 'Under Review', 'Interview', 'Offer', 'Rejected', 'Waitlisted', 'Closed',
] as const;
export type KanbanStage = (typeof KANBAN_STAGES)[number];

export const STATUS_TO_STAGE: Record<ApplicationStatus, KanbanStage> = {
  Interested: 'Interested',
  Shortlisted: 'Shortlisted',
  'Eligibility Checked': 'Shortlisted',
  'Documents Preparing': 'Shortlisted',
  'Ready to Apply': 'Shortlisted',
  'Portal Registration Pending': 'Registration Pending',
  Registered: 'Registered',
  'Application In Progress': 'In Progress',
  'Application Partially Completed': 'In Progress',
  'Awaiting Fee Waiver': 'In Progress',
  'Fee Waiver Requested': 'In Progress',
  'Fee Waiver Approved': 'In Progress',
  'Fee Waiver Rejected': 'In Progress',
  'Application Completed – Not Submitted': 'Ready to Submit',
  'Payment Pending': 'Ready to Submit',
  'Submission Attempted – Verification Pending': 'Ready to Submit',
  Submitted: 'Submitted',
  'Submission Confirmation Received': 'Submitted',
  'Under Review': 'Under Review',
  'Additional Documents Requested': 'Under Review',
  'Interview Invited': 'Interview',
  'Interview Completed': 'Interview',
  'Admission Offer Received': 'Offer',
  'Conditional Offer': 'Offer',
  Rejected: 'Rejected',
  Waitlisted: 'Waitlisted',
  Withdrawn: 'Closed',
  Deferred: 'Closed',
  'Application Closed': 'Closed',
};

/** Status applied when a card is dropped on a Kanban stage. Submitted is deliberately not droppable:
 *  submission must be recorded with evidence (see Applications > Submission). */
export const STAGE_DEFAULT_STATUS: Partial<Record<KanbanStage, ApplicationStatus>> = {
  Interested: 'Interested',
  Shortlisted: 'Shortlisted',
  'Registration Pending': 'Portal Registration Pending',
  Registered: 'Registered',
  'In Progress': 'Application In Progress',
  'Ready to Submit': 'Application Completed – Not Submitted',
  'Under Review': 'Under Review',
  Interview: 'Interview Invited',
  Offer: 'Admission Offer Received',
  Rejected: 'Rejected',
  Waitlisted: 'Waitlisted',
  Closed: 'Application Closed',
};

export const SUBMITTED_STATUSES: ApplicationStatus[] = [
  'Submitted', 'Submission Confirmation Received', 'Under Review', 'Interview Invited', 'Interview Completed',
  'Additional Documents Requested', 'Admission Offer Received', 'Conditional Offer', 'Rejected', 'Waitlisted', 'Deferred',
];
export const STARTED_STATUSES: ApplicationStatus[] = [
  'Portal Registration Pending', 'Registered', 'Application In Progress', 'Application Partially Completed',
  'Application Completed – Not Submitted', 'Awaiting Fee Waiver', 'Fee Waiver Requested', 'Fee Waiver Approved',
  'Fee Waiver Rejected', 'Payment Pending', 'Submission Attempted – Verification Pending', ...SUBMITTED_STATUSES,
];

export const SECTION_STATUSES = ['Not Started', 'In Progress', 'Completed', 'Not Applicable', 'Requires Review'] as const;

export const DEFAULT_SECTIONS: { key: string; name: string; weight: number }[] = [
  { key: 'registration', name: 'Portal registration', weight: 5 },
  { key: 'personal', name: 'Personal information', weight: 5 },
  { key: 'academic', name: 'Academic information', weight: 10 },
  { key: 'work', name: 'Work experience', weight: 5 },
  { key: 'program', name: 'Program selection', weight: 5 },
  { key: 'sop', name: 'Statement of Purpose', weight: 10 },
  { key: 'resume', name: 'Resume / CV', weight: 5 },
  { key: 'transcripts', name: 'Academic transcripts', weight: 8 },
  { key: 'degree', name: 'Degree certificate', weight: 4 },
  { key: 'english', name: 'English proficiency', weight: 5 },
  { key: 'recommendations', name: 'Recommendations', weight: 10 },
  { key: 'essays', name: 'Additional essays', weight: 5 },
  { key: 'financial', name: 'Financial information', weight: 4 },
  { key: 'fee_waiver', name: 'Fee waiver', weight: 4 },
  { key: 'review', name: 'Application review', weight: 5 },
  { key: 'submission', name: 'Final submission', weight: 10 },
];

export const MILESTONES: { key: string; label: string; derivedFromSection?: string }[] = [
  { key: 'portal_account_created', label: 'Portal account created' },
  { key: 'registration_completed', label: 'Portal registration completed', derivedFromSection: 'registration' },
  { key: 'application_started', label: 'Application started' },
  { key: 'program_selected', label: 'Program selected', derivedFromSection: 'program' },
  { key: 'personal_completed', label: 'Personal details completed', derivedFromSection: 'personal' },
  { key: 'academic_completed', label: 'Academic information completed', derivedFromSection: 'academic' },
  { key: 'work_completed', label: 'Work experience completed', derivedFromSection: 'work' },
  { key: 'documents_ready', label: 'Documents ready' },
  { key: 'sop_ready', label: 'SOP ready' },
  { key: 'recommendations_ready', label: 'Recommendation letters ready' },
  { key: 'fee_waiver_investigated', label: 'Fee waiver investigated' },
  { key: 'fee_waiver_requested', label: 'Fee waiver requested' },
  { key: 'fee_waiver_approved', label: 'Fee waiver approved' },
  { key: 'application_reviewed', label: 'Application reviewed', derivedFromSection: 'review' },
  { key: 'application_saved', label: 'Application saved (draft)' },
  { key: 'application_submitted', label: 'Application submitted' },
  { key: 'confirmation_received', label: 'Confirmation received' },
];

export const DOCUMENT_STATUSES = ['Not Available', 'Preparing', 'Draft Ready', 'Ready', 'Needs Revision', 'Not Required', 'Submitted'] as const;
export const DOC_READY_STATUSES = ['Ready', 'Submitted', 'Not Required'];

export const DOCUMENT_CATALOG: { key: string; name: string; category: string; defaultRequired: boolean }[] = [
  { key: 'passport', name: 'Passport', category: 'Identity', defaultRequired: true },
  { key: 'cv', name: 'CV / Resume', category: 'Application', defaultRequired: true },
  { key: 'sop', name: 'Statement of Purpose', category: 'Application', defaultRequired: true },
  { key: 'personal_statement', name: 'Personal Statement', category: 'Application', defaultRequired: false },
  { key: 'motivation_letter', name: 'Motivation Letter', category: 'Application', defaultRequired: false },
  { key: 'class10', name: 'Academic Transcript – Class 10', category: 'Academic', defaultRequired: true },
  { key: 'class12', name: 'Academic Transcript – Class 12', category: 'Academic', defaultRequired: true },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ key: `sem${n}`, name: `Bachelor's Semester ${n} marksheet`, category: 'Academic', defaultRequired: true })),
  { key: 'consolidated_transcript', name: 'Consolidated transcript', category: 'Academic', defaultRequired: true },
  { key: 'provisional_degree', name: 'Provisional degree certificate', category: 'Academic', defaultRequired: true },
  { key: 'final_degree', name: 'Final degree certificate', category: 'Academic', defaultRequired: false },
  { key: 'moi', name: 'Medium of Instruction Certificate', category: 'Language', defaultRequired: false },
  { key: 'ielts', name: 'IELTS certificate', category: 'Language', defaultRequired: false },
  { key: 'toefl', name: 'TOEFL certificate', category: 'Language', defaultRequired: false },
  { key: 'gre', name: 'GRE scorecard', category: 'Tests', defaultRequired: false },
  { key: 'gmat', name: 'GMAT scorecard', category: 'Tests', defaultRequired: false },
  { key: 'lor1', name: 'Recommendation Letter 1', category: 'Recommendations', defaultRequired: true },
  { key: 'lor2', name: 'Recommendation Letter 2', category: 'Recommendations', defaultRequired: true },
  { key: 'lor3', name: 'Recommendation Letter 3', category: 'Recommendations', defaultRequired: false },
  { key: 'portfolio', name: 'Portfolio', category: 'Other', defaultRequired: false },
  { key: 'research_proposal', name: 'Research proposal', category: 'Other', defaultRequired: false },
  { key: 'work_certificate', name: 'Work experience certificate', category: 'Experience', defaultRequired: false },
  { key: 'internship_certificate', name: 'Internship certificate', category: 'Experience', defaultRequired: false },
  { key: 'financial_documents', name: 'Financial documents', category: 'Financial', defaultRequired: false },
];

export const FEE_WAIVER_STATUSES = [
  'Not Investigated', 'Not Available', 'Available', 'Eligibility Unknown', 'Eligible', 'Not Eligible',
  'Request Not Started', 'Request In Progress', 'Requested', 'Approved', 'Rejected', 'Waiver Code Received',
  'Waiver Applied', 'Application Fee Required',
] as const;

export const SHORTLIST_PRIORITIES = ['Dream', 'High Priority', 'Target', 'Safe', 'Backup', 'Research Further'] as const;

export const ELIGIBILITY_STATUSES = ['Eligible', 'Potentially Eligible', 'Not Eligible', 'Requires Manual Review', 'Profile Incomplete'] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export const AUTOMATION_MODES = ['Assisted', 'Autofill', 'Controlled Automation'] as const;

export const NOTIFICATION_TYPES = [
  'New course', 'New university', 'Intake announced', 'Application opened', 'Deadline approaching', 'Deadline changed',
  'Eligibility changed', 'Program unavailable', 'Scholarship', 'Fee waiver', 'Tuition changed', 'Application fee changed',
  'Page changed', 'Application incomplete', 'Documents missing', 'Ready for review', 'Automation stopped',
  'Submission needs approval', 'Application submitted', 'Decision received', 'Tier change', 'Conflicting sources', 'System',
] as const;

export const FREQUENCIES = ['daily', 'every_3_days', 'weekly', 'every_2_weeks', 'monthly'] as const;
