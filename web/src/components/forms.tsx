import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, useAction, useApi } from '../lib/api';
import { Callout, Field, Modal, Select } from './ui';
import {
  DEGREE_TYPES, PROGRAM_CATEGORIES, SEASONS, INTAKE_STATUSES, VERIFICATION_STATUSES, DEADLINE_KINDS, SHORTLIST_PRIORITIES, AUTOMATION_MODES,
} from '../../../shared/constants';

type Obj = Record<string, any>;
const set = (o: Obj, setO: (o: Obj) => void, k: string) => (v: any) => setO({ ...o, [k]: v });

function Text({ label, o, setO, k, type = 'text', hint, placeholder }: { label: string; o: Obj; setO: (o: Obj) => void; k: string; type?: string; hint?: string; placeholder?: string }) {
  return (
    <Field label={label} hint={hint}>
      <input className="input" type={type} placeholder={placeholder} value={o[k] ?? ''} onChange={(e) => set(o, setO, k)(type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />
    </Field>
  );
}

// ---------------------------------------------------------------- University
export function UniversityForm({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: Obj }) {
  const [o, setO] = useState<Obj>(initial ?? { tier: 2 });
  useEffect(() => { if (open) setO(initial ?? { tier: 2 }); }, [open]);
  const nav = useNavigate();
  const save = useAction((b: Obj) => (initial?.id ? api(`/universities/${initial.id}`, { method: 'PATCH', body: b }) : api('/universities', { method: 'POST', body: b })), {
    success: initial?.id ? 'University saved' : 'University added',
    onSuccess: (r: any) => { onClose(); if (!initial?.id) nav(`/universities/${r.id}`); },
  });
  return (
    <Modal open={open} onClose={onClose} wide title={initial?.id ? 'Edit university' : 'Add university'}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!o.name || save.isPending} onClick={() => save.mutate(o)}>Save</button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Text label="University name *" o={o} setO={setO} k="name" />
        <Text label="Official name" o={o} setO={setO} k="official_name" />
        <Field label="Tier"><Select value={o.tier} onChange={(v) => setO({ ...o, tier: Number(v) })} options={[{ value: 1, label: 'Tier 1 – priority' }, { value: 2, label: 'Tier 2 – alternative/backup' }]} /></Field>
        <Field label="Public / Private"><Select value={o.ownership} onChange={set(o, setO, 'ownership')} placeholder="—" options={['Public', 'Private', 'Other']} /></Field>
        <Text label="Country" o={o} setO={setO} k="country" />
        <Text label="City" o={o} setO={setO} k="city" />
        <Text label="University website" o={o} setO={setO} k="website" placeholder="https://" hint="Used to recognise official sources" />
        <Text label="Official admissions page" o={o} setO={setO} k="admissions_url" placeholder="https://" />
        <Text label="International admissions page" o={o} setO={setO} k="intl_admissions_url" placeholder="https://" />
        <Text label="Application portal URL" o={o} setO={setO} k="portal_url" placeholder="https://" />
        <Text label="University type" o={o} setO={setO} k="university_type" placeholder="Research university, technical university…" />
        <Field label="Data confidence"><Select value={o.data_confidence} onChange={set(o, setO, 'data_confidence')} placeholder="—" options={['High', 'Medium', 'Low']} /></Field>
        <Text label="Application fee" o={o} setO={setO} k="application_fee" type="number" />
        <Text label="Fee currency" o={o} setO={setO} k="application_fee_currency" placeholder="USD, EUR, GBP…" />
        <Text label="Tuition fee range" o={o} setO={setO} k="tuition_range" />
        <Text label="Estimated living costs" o={o} setO={setO} k="living_costs" />
        <Text label="Fee waiver information" o={o} setO={setO} k="fee_waiver_info" />
        <Text label="Scholarship availability" o={o} setO={setO} k="scholarship_availability" />
        <Text label="Funding opportunities" o={o} setO={setO} k="funding_opportunities" />
        <Text label="Research strength" o={o} setO={setO} k="research_strength" />
        <Text label="AI / CS / Data Science strength" o={o} setO={setO} k="ai_cs_strength" />
        <Text label="Visa considerations" o={o} setO={setO} k="visa_notes" />
        <Field label="Verification"><Select value={o.verification_status ?? 'Unverified'} onChange={set(o, setO, 'verification_status')} options={[...VERIFICATION_STATUSES]} /></Field>
        <Field label="Notification preference"><Select value={o.notification_prefs_json?.muted ? 'muted' : ''} onChange={(v) => setO({ ...o, notification_prefs_json: { ...(o.notification_prefs_json ?? {}), muted: v === 'muted' } })} options={[{ value: '', label: 'Notify me' }, { value: 'muted', label: 'Mute this university' }]} /></Field>
        <Field label="Reputation notes" className="col-span-2"><textarea className="input" rows={2} value={o.reputation_notes ?? ''} onChange={(e) => setO({ ...o, reputation_notes: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2"><textarea className="input" rows={2} value={o.notes ?? ''} onChange={(e) => setO({ ...o, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Program
export function ProgramForm({ open, onClose, initial, universityId }: { open: boolean; onClose: () => void; initial?: Obj; universityId?: number }) {
  const [o, setO] = useState<Obj>({});
  const [dup, setDup] = useState<any>(null);
  const { data: unis } = useApi<any[]>(['unis-min'], open ? '/universities?archived=all' : null);
  useEffect(() => { if (open) setO(initial ?? { university_id: universityId, study_mode: 'On-campus', attendance: 'Full-time' }); }, [open]);
  useEffect(() => {
    if (!o.university_id || !o.name || initial?.id) { setDup(null); return; }
    const t = setTimeout(() => api(`/programs/check-duplicate?university_id=${o.university_id}&name=${encodeURIComponent(o.name)}&degree_type=${encodeURIComponent(o.degree_type ?? '')}`).then(setDup), 300);
    return () => clearTimeout(t);
  }, [o.university_id, o.name, o.degree_type]);
  const nav = useNavigate();
  const save = useAction((b: Obj) => (initial?.id ? api(`/programs/${initial.id}`, { method: 'PATCH', body: b }) : api('/programs', { method: 'POST', body: b })), {
    success: initial?.id ? 'Course saved' : 'Course added',
    onSuccess: (r: any) => { onClose(); if (!initial?.id) nav(`/courses/${r.id}`); },
  });
  const body = { ...o };
  delete body.requirements; delete body.intakes; delete body.eligibility; delete body.sources; delete body.history; delete body.pending; delete body.scholarships; delete body.notifications; delete body.shortlist; delete body.applications;
  return (
    <Modal open={open} onClose={onClose} wide title={initial?.id ? 'Edit course' : 'Add course'}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!o.name || !o.university_id || save.isPending} onClick={() => save.mutate(body)}>Save</button></>}>
      {dup?.similar?.length > 0 && <Callout kind="warn" className="mb-3">Possible duplicate: {dup.similar.map((s: any) => `${s.name} (${s.degree_type})`).join(', ')} already exists at this university.</Callout>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="University *" className="col-span-2"><Select value={o.university_id} onChange={(v) => setO({ ...o, university_id: Number(v) })} placeholder="Select…" options={(unis ?? []).map((u) => ({ value: u.id, label: `${u.name} (Tier ${u.tier})` }))} /></Field>
        <Text label="Course name *" o={o} setO={setO} k="name" />
        <Text label="Official program title" o={o} setO={setO} k="official_title" />
        <Field label="Degree type" hint="Only choose an integrated type if the university explicitly offers a combined Master's + PhD."><Select value={o.degree_type} onChange={set(o, setO, 'degree_type')} placeholder="Auto-detect from title" options={[...DEGREE_TYPES]} /></Field>
        <Field label="Program category"><Select value={o.category} onChange={set(o, setO, 'category')} placeholder="—" options={[...PROGRAM_CATEGORIES]} /></Field>
        <Text label="Department" o={o} setO={setO} k="department" />
        <Text label="School / Faculty" o={o} setO={setO} k="school" />
        <Text label="Program URL" o={o} setO={setO} k="program_url" placeholder="https://" />
        <Text label="Admissions URL" o={o} setO={setO} k="admissions_url" placeholder="https://" />
        <Text label="Application portal URL" o={o} setO={setO} k="portal_url" placeholder="https://" />
        <Text label="Campus" o={o} setO={setO} k="campus" />
        <Field label="Study mode"><Select value={o.study_mode} onChange={set(o, setO, 'study_mode')} placeholder="—" options={['On-campus', 'Online', 'Hybrid']} /></Field>
        <Field label="Full/part-time"><Select value={o.attendance} onChange={set(o, setO, 'attendance')} placeholder="—" options={['Full-time', 'Part-time', 'Both']} /></Field>
        <Text label="Duration (months)" o={o} setO={setO} k="duration_months" type="number" />
        <Text label="Program start date" o={o} setO={setO} k="start_date" type="date" />
        <Text label="Tuition amount" o={o} setO={setO} k="tuition_amount" type="number" />
        <Text label="Tuition currency" o={o} setO={setO} k="tuition_currency" placeholder="USD" />
        <Text label="Tuition period" o={o} setO={setO} k="tuition_period" placeholder="per year / total" />
        <Text label="Application fee" o={o} setO={setO} k="application_fee" type="number" />
        <Text label="Application fee currency" o={o} setO={setO} k="application_fee_currency" />
        <Field label="Fee waiver available"><Select value={o.fee_waiver_available} onChange={set(o, setO, 'fee_waiver_available')} placeholder="—" options={['Yes', 'No', 'Unknown']} /></Field>
        <Text label="Fee waiver eligibility" o={o} setO={setO} k="fee_waiver_eligibility" />
        <Text label="Fee waiver process" o={o} setO={setO} k="fee_waiver_process" />
        <Text label="Fee waiver deadline" o={o} setO={setO} k="fee_waiver_deadline" type="date" />
        <Text label="Scholarship options" o={o} setO={setO} k="scholarship_options" />
        <Text label="Funding options" o={o} setO={setO} k="funding_options" />
        <Text label="Funding application deadline" o={o} setO={setO} k="funding_deadline" type="date" />
        <div className="col-span-2 flex flex-wrap gap-4 text-sm">
          {[['graduate_assistantships', 'Graduate assistantships'], ['teaching_assistantships', 'Teaching assistantships'], ['research_assistantships', 'Research assistantships']].map(([k, l]) => (
            <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={!!o[k]} onChange={(e) => setO({ ...o, [k]: e.target.checked ? 1 : 0 })} />{l}</label>
          ))}
        </div>
        <Text label="Source URL" o={o} setO={setO} k="source_url" placeholder="Where this information came from" />
        <Field label="Verification"><Select value={o.verification_status ?? 'Unverified'} onChange={set(o, setO, 'verification_status')} options={[...VERIFICATION_STATUSES]} /></Field>
        <Field label="Data confidence"><Select value={o.data_confidence} onChange={set(o, setO, 'data_confidence')} placeholder="—" options={['High', 'Medium', 'Low']} /></Field>
        <Field label="Career outcomes" className="col-span-2"><textarea className="input" rows={2} value={o.career_outcomes ?? ''} onChange={(e) => setO({ ...o, career_outcomes: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2"><textarea className="input" rows={2} value={o.notes ?? ''} onChange={(e) => setO({ ...o, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Intake
export function IntakeForm({ open, onClose, programId, initial, preset }: { open: boolean; onClose: () => void; programId: number; initial?: Obj; preset?: Obj }) {
  const yr = new Date().getFullYear();
  const [o, setO] = useState<Obj>({});
  const [dls, setDls] = useState<Obj[]>([]);
  useEffect(() => { if (open) { setO(initial ?? { season: 'Fall', year: yr + 1, status: 'Information Unverified', ...(preset ?? {}) }); setDls([]); } }, [open]);
  const save = useAction(async () => {
    if (initial?.id) return api(`/intakes/${initial.id}`, { method: 'PATCH', body: { season: o.season, year: o.year, status: o.status, rolling_admissions: o.rolling_admissions ? 1 : 0, is_confirmed: o.is_confirmed ? 1 : 0, intake_month: o.intake_month, notes: o.notes, source_url: o.source_url, verification_status: o.verification_status } });
    return api(`/programs/${programId}/intakes`, { method: 'POST', body: { ...o, deadlines: dls.filter((d) => d.date) } });
  }, { success: 'Intake saved', onSuccess: onClose });
  return (
    <Modal open={open} onClose={onClose} title={initial?.id ? 'Edit intake' : 'Add intake'}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined as any)}>Save</button></>}>
      <Callout className="mb-3">Spring and Fall are tracked independently. Only mark an intake “Confirmed Available” / “Open” when the official page says so.</Callout>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Season"><Select value={o.season} onChange={set(o, setO, 'season')} options={[...SEASONS]} /></Field>
        <Text label="Year" o={o} setO={setO} k="year" type="number" />
        <Field label="Status" className="col-span-2"><Select value={o.status} onChange={set(o, setO, 'status')} options={[...INTAKE_STATUSES]} /></Field>
        <Text label="Intake start month (1-12)" o={o} setO={setO} k="intake_month" type="number" />
        <Field label="Verification"><Select value={o.verification_status ?? 'Unverified'} onChange={set(o, setO, 'verification_status')} options={[...VERIFICATION_STATUSES]} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!o.rolling_admissions} onChange={(e) => setO({ ...o, rolling_admissions: e.target.checked })} />Rolling admissions</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!o.is_confirmed} onChange={(e) => setO({ ...o, is_confirmed: e.target.checked })} />Confirmed by official source</label>
        <Text label="Source URL" o={o} setO={setO} k="source_url" />
        <Text label="Notes" o={o} setO={setO} k="notes" />
      </div>
      {!initial?.id && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between"><span className="label">Dates</span><button className="btn-ghost btn-sm" onClick={() => setDls([...dls, { kind: 'Application deadline', date: '' }])}>+ Add date</button></div>
          {dls.map((d, i) => (
            <div key={i} className="mb-2 grid grid-cols-[1fr_150px_auto] gap-2">
              <Select value={d.kind} onChange={(v) => setDls(dls.map((x, j) => (j === i ? { ...x, kind: v } : x)))} options={[...DEADLINE_KINDS]} />
              <input type="date" className="input" value={d.date} onChange={(e) => setDls(dls.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} />
              <button className="btn-ghost btn-sm" onClick={() => setDls(dls.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- shortlist / application
export function AddToShortlist({ open, onClose, program }: { open: boolean; onClose: () => void; program: Obj | null }) {
  const [o, setO] = useState<Obj>({ priority: 'Target' });
  useEffect(() => { if (open) setO({ priority: 'Target', intake_id: '' }); }, [open]);
  const save = useAction(() => api('/shortlist', { method: 'POST', body: { program_id: program!.id, intake_id: o.intake_id ? Number(o.intake_id) : null, priority: o.priority, notes: o.notes } }), { success: 'Added to shortlist', onSuccess: onClose });
  if (!program) return null;
  const intakes = (program.intakes ?? []).filter((i: any) => i.status !== 'Not Offered');
  return (
    <Modal open={open} onClose={onClose} title={`Shortlist: ${program.name}`}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate(undefined as any)}>Add</button></>}>
      <div className="space-y-3">
        <Field label="Intake" hint="A program can be shortlisted separately for different intakes."><Select value={o.intake_id} onChange={set(o, setO, 'intake_id')} placeholder="Any intake" options={intakes.map((i: any) => ({ value: i.id, label: `${i.season} ${i.year} – ${i.status}` }))} /></Field>
        <Field label="Priority"><Select value={o.priority} onChange={set(o, setO, 'priority')} options={[...SHORTLIST_PRIORITIES]} /></Field>
        <Field label="Notes"><textarea className="input" rows={3} value={o.notes ?? ''} onChange={(e) => setO({ ...o, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function CreateApplication({ open, onClose, program, defaultIntakeId }: { open: boolean; onClose: () => void; program: Obj | null; defaultIntakeId?: number | null }) {
  const [o, setO] = useState<Obj>({});
  const nav = useNavigate();
  useEffect(() => { if (open) setO({ intake_id: defaultIntakeId ?? '', automation_mode: 'Assisted', status: 'Interested' }); }, [open]);
  const save = useAction(() => api('/applications', { method: 'POST', body: { program_id: program!.id, intake_id: Number(o.intake_id), automation_mode: o.automation_mode, status: o.status } }), {
    success: 'Application created', onSuccess: (r: any) => { onClose(); nav(`/applications/${r.id}`); },
  });
  if (!program) return null;
  const intakes = (program.intakes ?? []).filter((i: any) => i.status !== 'Not Offered');
  const existing = new Set((program.applications ?? []).map((a: any) => a.intake_id));
  return (
    <Modal open={open} onClose={onClose} title={`New application: ${program.name}`}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!o.intake_id || save.isPending} onClick={() => save.mutate(undefined as any)}>Create application</button></>}>
      {!intakes.length ? <Callout kind="warn">This course has no intake recorded (or all are “Not Offered”). Add the intake (e.g. Fall 2027) on the course page first – every application belongs to one specific intake.</Callout> : (
        <div className="space-y-3">
          <Field label="Intake *"><Select value={o.intake_id} onChange={set(o, setO, 'intake_id')} placeholder="Select intake…" options={intakes.map((i: any) => ({ value: i.id, label: `${i.season} ${i.year} – ${i.status}${existing.has(i.id) ? ' (application exists)' : ''}` }))} /></Field>
          <Field label="Initial status"><Select value={o.status} onChange={set(o, setO, 'status')} options={['Interested', 'Shortlisted', 'Eligibility Checked', 'Documents Preparing', 'Ready to Apply', 'Portal Registration Pending', 'Registered']} /></Field>
          <Field label="Automation mode" hint="Assisted = you apply, portal guides. Autofill = agent fills fields, you review. Controlled = agent can also save/navigate, stops before payment/declarations/submission."><Select value={o.automation_mode} onChange={set(o, setO, 'automation_mode')} options={[...AUTOMATION_MODES]} /></Field>
        </div>
      )}
    </Modal>
  );
}

export function ConfirmButton({ label, confirmText, onConfirm, className = 'btn-secondary btn-sm', disabled }: { label: ReactNode; confirmText: string; onConfirm: () => void; className?: string; disabled?: boolean }) {
  return <button className={className} disabled={disabled} onClick={() => { if (window.confirm(confirmText)) onConfirm(); }}>{label}</button>;
}
