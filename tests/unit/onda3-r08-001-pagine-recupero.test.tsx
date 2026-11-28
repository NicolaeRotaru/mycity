/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * R08-001 (onda 3) — «Password dimenticata?» e «Invia il link» chiedono il link al nostro server,
 * che lo spedisce col `token_hash` (si apre da qualunque dispositivo). Il link PKCE di Supabase,
 * che si apre solo nel browser di partenza, resta il ripiego quando la rotta lo chiede, e allora la
 * pagina dice di aprirlo da questo dispositivo. Qui si montano le due pagine vere.
 */
const stato = vi.hoisted(() => ({
  emessi: 0,
  supabase: [] as Array<{ email: string; captchaToken?: string }>,
  rotta: [] as Array<{ url: string; corpo: { email?: string; captchaToken?: string } }>,
  risposta: { status: 200, corpo: { ok: true } as unknown },
  successi: [] as string[],
  errori: [] as string[],
}));
vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'chiave-del-sito');

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: async (email: string, opz?: { captchaToken?: string }) => {
        stato.supabase.push({ email, captchaToken: opz?.captchaToken });
        return { data: {}, error: null };
      },
      initialize: async () => ({ error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
      signInWithOAuth: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));
vi.mock('@/components/Turnstile', async () => {
  const React = await import('react');
  const Finto = React.forwardRef<{ reset: () => void }, { onVerify: (t: string) => void }>(function Finto({ onVerify }, ref) {
    const richiamo = React.useRef(onVerify);
    richiamo.current = onVerify;
    const dai = () => { stato.emessi += 1; richiamo.current(`gettone-${stato.emessi}`); };
    React.useImperativeHandle(ref, () => ({ reset: dai }));
    React.useEffect(() => { dai(); }, []);
    return null;
  });
  return { default: Finto };
});
vi.mock('sonner', () => ({
  toast: {
    error: (m: string) => { stato.errori.push(m); },
    success: (m: string) => { stato.successi.push(m); },
    info: () => undefined,
    warning: () => undefined,
  },
}));
const router = vi.hoisted(() => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/sign-in',
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...resto }: { children: unknown; href: unknown } & Record<string, unknown>) =>
    createElement('a', { ...resto, href: String(href) }, children as never),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/analytics/events', () => ({ trackSignedIn: () => undefined, trackErrorShown: () => undefined }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { default: Accesso } = await import('@/app/sign-in/page');
const { default: NuovaPassword } = await import('@/app/reset-password/page');

const aspetta = async (ms = 0) => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
};

function scrivi(campo: HTMLInputElement, valore: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(campo, valore);
    campo.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

function monta(pagina: () => unknown) {
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  return {
    div,
    async accendi() { await act(async () => { root.render(createElement(pagina as never)); }); },
    smonta() { act(() => root.unmount()); div.remove(); },
  };
}

async function dimenticataDallAccesso() {
  const p = monta(Accesso);
  await p.accendi();
  await aspetta();
  scrivi(p.div.querySelector<HTMLInputElement>('#signin-email')!, 'lucia@esempio.it');
  const pulsante = [...p.div.querySelectorAll('button')].find((b) => /Password dimenticata/.test(b.textContent ?? ''));
  expect(pulsante, 'controprova: il pulsante deve essere a video').toBeTruthy();
  await act(async () => { pulsante!.click(); });
  await aspetta();
  p.smonta();
}

async function richiestaDaResetPassword(): Promise<string> {
  window.history.replaceState(null, '', '/reset-password');
  const p = monta(NuovaPassword);
  await p.accendi();
  for (let i = 0; i < 40 && !p.div.querySelector('#reset-request-email'); i++) await aspetta(25);
  const campo = p.div.querySelector<HTMLInputElement>('#reset-request-email');
  expect(campo, 'controprova: la vista «richiedi link» deve essere a video').toBeTruthy();
  scrivi(campo!, 'lucia@esempio.it');
  await act(async () => { campo!.closest('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
  await aspetta();
  const testo = p.div.textContent ?? '';
  p.smonta();
  return testo;
}

beforeEach(() => {
  stato.emessi = 0;
  stato.supabase = [];
  stato.rotta = [];
  stato.successi = [];
  stato.errori = [];
  stato.risposta = { status: 200, corpo: { ok: true } };
  vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
    stato.rotta.push({ url: String(url), corpo: JSON.parse(init?.body ?? '{}') });
    return new Response(JSON.stringify(stato.risposta.corpo), {
      status: stato.risposta.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const RIPIEGO = { status: 503, corpo: { ok: false, error: { code: 'RECUPERO_DA_SUPABASE', message: 'altra strada' } } };

describe('R08-001 — la pagina di accesso chiede il link al nostro server', () => {
  it('«Password dimenticata?» va alla rotta col gettone, non al link PKCE di Supabase', async () => {
    await dimenticataDallAccesso();
    expect(stato.rotta).toEqual([{ url: '/api/auth/recupero-password', corpo: { email: 'lucia@esempio.it', captchaToken: 'gettone-1' } }]);
    expect(stato.supabase, 'il link è partito dal browser col flusso PKCE: dal telefono non si apre').toEqual([]);
    expect(stato.successi[0]).toMatch(/anche dal telefono/);
  });

  it('se la rotta chiede il ripiego, il link lo manda Supabase e la pagina dice di aprirlo qui', async () => {
    stato.risposta = RIPIEGO;
    await dimenticataDallAccesso();
    expect(stato.supabase).toEqual([{ email: 'lucia@esempio.it', captchaToken: 'gettone-1' }]);
    expect(stato.successi[0]).toMatch(/da questo dispositivo/);
  });

  it('un rifiuto della rotta (troppi link) si legge, senza ripiegare', async () => {
    stato.risposta = { status: 429, corpo: { ok: false, error: { code: 'RATE_LIMITED', message: 'Hai chiesto troppi link. Riprova fra 3 minuti.' } } };
    await dimenticataDallAccesso();
    expect(stato.supabase).toEqual([]);
    expect(stato.errori).toEqual(['Hai chiesto troppi link. Riprova fra 3 minuti.']);
  });
});

describe('R08-001 — /reset-password chiede il link al nostro server', () => {
  it('«Invia il link» va alla rotta, e la pagina dice che il link si apre anche dal telefono', async () => {
    const testo = await richiestaDaResetPassword();
    expect(stato.rotta.map((r) => r.url)).toEqual(['/api/auth/recupero-password']);
    expect(stato.supabase).toEqual([]);
    expect(testo).toMatch(/Controlla l.email/);
    expect(testo).toMatch(/si apre anche dal telefono/);
  });

  it('col ripiego su Supabase la pagina dice di aprire il link da questo dispositivo', async () => {
    stato.risposta = RIPIEGO;
    const testo = await richiestaDaResetPassword();
    expect(stato.supabase).toHaveLength(1);
    expect(testo).toMatch(/da questo dispositivo/);
  });
});
