import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { GraduationCap, Lock } from 'lucide-react';
import { api, queryClient } from '../lib/api';

type Me = { authRequired: boolean; authenticated: boolean; configError: string | null };

/** Shows the sign-in screen when the server requires a password (hosted portal). */
export default function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<Me>('/auth/me').then(setMe).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const onUnauth = () => setMe((m) => (m ? { ...m, authenticated: false } : m));
    window.addEventListener('portal:unauthenticated', onUnauth);
    return () => window.removeEventListener('portal:unauthenticated', onUnauth);
  }, []);
  if (error) return <Centered><p className="text-sm text-rose-600">Cannot reach the server: {error}</p></Centered>;
  if (!me) return <Centered><p className="text-sm text-slate-500">Loading…</p></Centered>;
  if (me.authRequired && !me.authenticated) return <Login configError={me.configError} onDone={() => { queryClient.clear(); load(); }} />;
  return <>{children}</>;
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">{children}</div>;
}

function Login({ configError, onDone }: { configError: string | null; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api('/auth/login', { method: 'POST', body: { password } });
      onDone();
    } catch (x: any) {
      setErr(x.message);
    } finally {
      setBusy(false);
      setPassword('');
    }
  };
  return (
    <Centered>
      <form onSubmit={submit} className="card w-full max-w-sm p-6">
        <div className="mb-5 flex items-center gap-2">
          <div className="rounded-lg bg-indigo-600 p-1.5 text-white"><GraduationCap size={18} /></div>
          <div><div className="font-semibold">Admissions Portal</div><div className="text-xs text-slate-500">Private – sign in to continue</div></div>
        </div>
        {configError ? (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">The server's login is not set up yet: {configError} Add the environment variables in Vercel and redeploy.</p>
        ) : (
          <>
            <label className="label" htmlFor="pw">Password</label>
            <div className="relative">
              <Lock size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
              <input id="pw" className="input pl-8" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {err && <p className="mt-2 text-sm text-rose-600">{err}</p>}
            <button className="btn-primary mt-4 w-full" disabled={!password || busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </>
        )}
      </form>
    </Centered>
  );
}
