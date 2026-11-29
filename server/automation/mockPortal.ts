// A fake university application portal served locally at /mock-portal. It lets you (and the tests)
// exercise the automation agent safely: registration, multi-field form, essay, file upload, declaration,
// payment button, save draft, submit + confirmation page, and CAPTCHA / MFA pages.
import { Router, urlencoded } from 'express';

export const mockPortalRouter = Router();
mockPortalRouter.use(urlencoded({ extended: false }));

const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui;max-width:760px;margin:30px auto;padding:0 16px;color:#1e293b}label{display:block;margin-top:12px;font-weight:600}
input,select,textarea{width:100%;padding:7px;margin-top:4px;border:1px solid #cbd5e1;border-radius:6px}input[type=checkbox]{width:auto}
button{margin:16px 8px 0 0;padding:8px 14px;border-radius:6px;border:1px solid #334155;background:#f8fafc;cursor:pointer}.banner{background:#fef3c7;padding:8px 12px;border-radius:6px}</style>
</head><body><div class="banner">Mock University Portal – local test environment (no data leaves your PC)</div>${body}</body></html>`;

mockPortalRouter.get('/', (_req, res) => {
  res.send(page('Mock Portal – Sign in', `<h1>Graduate Admissions – Sign in</h1>
  <form method="post" action="/mock-portal/login">
    <label for="username">Username / Email</label><input id="username" name="username" type="text">
    <label for="password">Password</label><input id="password" name="password" type="password">
    <button type="submit">Sign in</button>
  </form>
  <p>New applicant? <a class="button" href="/mock-portal/register">Create an account</a></p>`));
});

mockPortalRouter.get('/register', (_req, res) => {
  res.send(page('Mock Portal – Register', `<h1>Create your applicant account</h1>
  <form method="post" action="/mock-portal/login">
    <label for="fn">First name</label><input id="fn" name="first_name" autocomplete="given-name">
    <label for="ln">Last name</label><input id="ln" name="last_name" autocomplete="family-name">
    <label for="em">Email address</label><input id="em" name="email" type="email">
    <label for="pw">Password</label><input id="pw" name="password" type="password">
    <label><input type="checkbox" name="terms" required> I agree to the Terms and Conditions and Privacy Policy</label>
    <button type="submit">Create account</button>
  </form>`));
});

mockPortalRouter.post('/login', (_req, res) => res.redirect('/mock-portal/apply'));

mockPortalRouter.get('/apply', (_req, res) => {
  res.send(page('Mock Portal – Application', `<h1>MSc Artificial Intelligence – Fall 2027</h1>
  <form method="post" action="/mock-portal/submit">
    <h2>Personal information</h2>
    <label for="first">Given name</label><input id="first" name="first">
    <label for="last">Family name</label><input id="last" name="last">
    <label for="email">Email</label><input id="email" name="email" type="email">
    <label for="dob">Date of birth</label><input id="dob" name="dob" type="date">
    <label for="nat">Nationality</label><select id="nat" name="nationality"><option value="">Select…</option><option value="IN">Indian</option><option value="US">American</option><option value="GB">British</option></select>
    <h2>Academic history</h2>
    <label for="inst">Institution attended</label><input id="inst" name="institution">
    <label for="deg">Degree title</label><input id="deg" name="degree">
    <label for="major">Major / field of study</label><input id="major" name="major">
    <label for="gpa">Cumulative GPA</label><input id="gpa" name="gpa">
    <label for="ielts">IELTS overall score</label><input id="ielts" name="ielts">
    <h2>Statement</h2>
    <label for="why">Why do you want to join this program?</label><textarea id="why" name="why" rows="5"></textarea>
    <label for="cv">Upload CV</label><input id="cv" name="cv" type="file">
    <h2>Declaration</h2>
    <label><input type="checkbox" id="decl" name="declaration" required> I declare that the information provided is accurate and complete.</label>
    <div>
      <button type="button" onclick="document.getElementById('saved').textContent='Draft saved at '+new Date().toLocaleTimeString()">Save draft</button>
      <button type="button" onclick="location.href='/mock-portal/pay'">Pay application fee</button>
      <button type="submit">Submit application</button>
    </div>
    <p id="saved"></p>
  </form>`));
});

mockPortalRouter.get('/pay', (_req, res) => res.send(page('Payment', `<h1>Pay application fee</h1><label>Card number<input name="cardnumber" autocomplete="cc-number"></label><label>CVV<input name="cvv"></label><button>Pay now</button>`)));

mockPortalRouter.post('/submit', (_req, res) => {
  res.send(page('Submitted', `<h1>Thank you for your application</h1><p>Your application has been submitted successfully.</p><p>Application reference number: MOCK-2027-48213</p>`));
});

mockPortalRouter.get('/captcha', (_req, res) => res.send(page('Verify', `<h1>Security check</h1><div class="g-recaptcha" data-sitekey="test"></div>`)));
mockPortalRouter.get('/mfa', (_req, res) => res.send(page('Verify', `<h1>Two-step verification</h1><p>Enter the verification code we sent to your email.</p><input name="code">`)));
