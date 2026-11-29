// Hard safety rules for the application automation agent. These are pure functions so they can be
// unit-tested; the agent consults them before every click or fill.
//
// The agent NEVER:
//   - pays fees, submits an application without an approved approval record, or accepts declarations/terms;
//   - bypasses CAPTCHA, MFA/OTP, or other access controls (it stops and hands over to you);
//   - uploads files, or fills free-text personal statements/essays.

export type ButtonClass = 'submit' | 'payment' | 'save' | 'next' | 'back' | 'login' | 'register' | 'other';

const PAYMENT = /\b(pay|payment|checkout|credit card|debit card|billing|purchase|make payment|proceed to pay|pay now|pay fee|fee payment)\b/i;
const SUBMIT = /\b(submit|send application|finali[sz]e|complete application|confirm (and|&) submit|lodge|final submission)\b/i;
const SAVE = /\b(save( draft| and exit| & exit| progress| for later)?|save changes)\b/i;
const NEXT = /\b(next|continue|proceed|save (and|&) continue|go to next)\b/i;
const BACK = /\b(back|previous|prev)\b/i;
const LOGIN = /\b(log ?in|sign ?in)\b/i;
const REGISTER = /\b(register|sign ?up|create (an )?account)\b/i;

export function classifyButton(text: string): ButtonClass {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (!t) return 'other';
  if (PAYMENT.test(t)) return 'payment';
  // "Save and continue" is navigation, but "Save and submit" is submission.
  if (SUBMIT.test(t) && !/save (and|&) continue/i.test(t)) return 'submit';
  if (/save (and|&) continue/i.test(t)) return 'next';
  if (SAVE.test(t)) return 'save';
  if (NEXT.test(t)) return 'next';
  if (BACK.test(t)) return 'back';
  if (REGISTER.test(t)) return 'register';
  if (LOGIN.test(t)) return 'login';
  return 'other';
}

/** Clicks the agent may perform by itself, per mode. Submit/payment are never in this list. */
export function isClickAllowed(cls: ButtonClass, mode: string): boolean {
  if (mode !== 'Controlled Automation') return false; // Assisted & Autofill never click
  return ['save', 'next', 'back'].includes(cls);
}

const DECLARATION = /\b(i (hereby )?(agree|accept|declare|certify|confirm|consent|acknowledge|understand)|terms (and|&) conditions|terms of (use|service)|privacy policy|declaration|attest|truthful|accurate and complete|binding|code of conduct)\b/i;

export function isDeclaration(label: string): boolean {
  return DECLARATION.test(label || '');
}

const CAPTCHA_HTML = /(g-recaptcha|recaptcha\/api|hcaptcha|h-captcha|cf-turnstile|challenges\.cloudflare\.com|captcha)/i;
export function detectCaptcha(html: string): boolean {
  return CAPTCHA_HTML.test(html || '');
}

const MFA_TEXT = /\b(verification code|one[- ]time (pass(word|code)|code)|\botp\b|two[- ]factor|2fa|multi[- ]factor|authenticator app|enter the code (we )?sent|security code)\b/i;
export function detectMfa(text: string): boolean {
  return MFA_TEXT.test(text || '');
}

const BLOCKED = /\b(access denied|automated (access|requests)|unusual traffic|bot detected|are you a robot|request blocked|forbidden)\b/i;
export function detectBlocked(text: string): boolean {
  return BLOCKED.test(text || '');
}

const CONFIRMATION = /\b(application (has been |was )?(successfully )?submitted|thank you for (your )?(submitting|applying|application)|submission (is )?(complete|received|confirmed)|we have received your application)\b/i;
// The captured reference must contain at least one digit (so words like "reference" are never captured).
const REF = /\b(?:application|reference|confirmation|submission|tracking)\s*(?:no\.?|number|id|#|code)?\s*[:#]?\s*((?=[A-Z0-9\-]*\d)[A-Z0-9][A-Z0-9\-]{4,})\b/i;

/** Evidence-based submission verification. Clicking "Submit" alone is never treated as submitted. */
export function verifySubmission(pageText: string): { verified: boolean; reference: string | null } {
  const verified = CONFIRMATION.test(pageText || '');
  const m = (pageText || '').match(REF);
  return { verified, reference: verified && m ? m[1] : null };
}

/** Text areas/questions that need a personal answer and must never be auto-written. */
const PERSONAL_Q = /\b(why|describe|explain|tell us|statement|essay|motivation|personal statement|purpose|goals?|what (do|would|will) you|how (do|did|will) you|discuss|reflect|challenge|achievement|contribution|diversity)\b/i;
export function needsPersonalAnswer(label: string, tag: string, maxLength?: number | null): boolean {
  if (tag === 'textarea') return true;
  if (maxLength && maxLength > 300) return true;
  return PERSONAL_Q.test(label || '') && (tag === 'textarea' || !maxLength || maxLength > 120);
}

/** Field types the agent never touches. */
export function isForbiddenFieldType(type: string): boolean {
  return ['file', 'hidden', 'submit', 'button', 'image', 'reset'].includes((type || '').toLowerCase());
}

const PAYMENT_FIELD = /\b(card ?number|credit card|debit card|cvv|cvc|security code|card expir\w*|expiry (date|month|year) of card|name on card|cardholder|iban|routing number|account number|sort code|swift|bank account)\b/i;
export function isPaymentField(label: string, autocomplete?: string | null): boolean {
  return PAYMENT_FIELD.test(label || '') || /^cc-/.test(autocomplete || '');
}
