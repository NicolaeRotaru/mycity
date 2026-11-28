/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * CUC-R16-010 — Senza il gettone anti-robot la pagina diceva che il gettone «è stato rigenerato,
 * premi di nuovo», anche quando il riquadro non si era caricato: un riprova che non può riuscire.
 * Le tre strade che restavano (R16-010 aveva fatto la traduzione condivisa):
 *  ① /reset-password traduce i suoi errori con traduciErroreNuovaPassword, che del gettone non sapeva
 *    niente: «no captcha response» diventava «Qualcosa non ha funzionato. Riprova», e «invalid captcha
 *    token» «Link di reset non valido»;
 *  ② /reset-password mandava la richiesta del link anche senza gettone, e il riquadro che non si carica
 *    (onError) non lo diceva a nessuno;
 *  ③ le rotte di accesso e registrazione, col CAPTCHA verificato da Supabase, rispondevano «CAPTCHA non
 *    valido» anche al gettone mancante, e la pagina lo traduceva in «rigenerato».
 */
const stato = vi.hoisted(() => ({
  richieste: [] as Array<{ email: string; captchaToken?: string }>,
  riquadro: 'si-carica' as 'si-carica' | 'non-si-carica',
  errori: [] as string[],
  signIn: [] as Array<{ captchaToken?: string }>,
  signUp: [] as Array<{ captchaToken?: string }>,
}));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: async (email: string, opz?: { captchaToken?: string }) => {
        stato.richieste.push({ email, captchaToken: opz?.captchaToken });
        return { data: {}, error: opz?.captchaToken ? null : { message: 'captcha protection: request disallowed (no captcha response)' } };
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      getSession: async () => ({ data: { session: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
      initialize: async () => ({ error: null }),
      signInWithOAuth: async () => ({ error: null }),
    },
  },
}));
vi.mock('@/components/Turnstile', async () => {
  const React = await import('react');
  const Finto = React.forwardRef<{ reset: () => void }, { onVerify: (t: string) => void; onError?: (m: string) => void }>(
    function Finto({ onVerify, onError }, ref) {
      const richiami = React.useRef({ onVerify, onError });
      richiami.current = { onVerify, onError };
      React.useImperativeHandle(ref, () => ({ reset: () => undefined }));
      React.useEffect(() => {
        if (stato.riquadro === 'si-carica') richiami.current.onVerify('gettone-1');
        else richiami.current.onError?.('Il controllo anti-bot non ha risposto.');
      }, []);
      return null;
    },
  );
  return { default: Finto };
});
vi.mock('sonner', () => ({
  toast: { error: (t: string) => { stato.errori.push(t); }, success: () => undefined, info: () => undefined, warning: () => undefined },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/reset-password',
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...resto }: { children: unknown; href: unknown } & Record<string, unknown>) =>
    createElement('a', { ...resto, href: String(href) }, children as never),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/analytics/events', () => ({ trackSignedIn: () => undefined, trackErrorShown: () => undefined }));
vi.mock('@/lib/supabase/auth-server', () => ({
  authServer: {
    signIn: async (_e: string, _p: string, o?: { captchaToken?: string }) => {
      stato.signIn.push({ captchaToken: o?.captchaToken });
      return {
        data: { user: null, session: null },
        error: { name: 'AuthApiError', status: 400, code: 'captcha_failed', message: 'captcha protection: request disallowed (no captcha response)' },
        client: { auth: { signOut: async () => ({ error: null }) } },
      };
    },
    signUp: async (_e: string, _p: string, o?: { captchaToken?: string }) => {
      stato.signUp.push({ captchaToken: o?.captchaToken });
      return {
        data: { user: null, session: null },
        error: { name: 'AuthApiError', status: 400, code: 'captcha_failed', message: 'captcha protection: request disallowed (no captcha response)' },
      };
    },
  },
}));
vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'chiave-del-sito');
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { traduciErroreNuovaPassword } = await import('@/lib/auth/errori-nuova-password');
const { ANTI_ROBOT_NON_COMPLETATO, ANTI_ROBOT_SCADUTO, traduciErroreAntiRobot } = await import('@/lib/auth/errori-anti-robot');

const aspetta = async (ms = 0) => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
};

beforeEach(() => {
  stato.richieste = [];
  stato.errori = [];
  stato.signIn = [];
  stato.signUp = [];
  stato.riquadro = 'si-carica';
});

describe('① /reset-password traduce il controllo anti-robot come l’accesso', () => {
  it('il gettone mancante dice di ricaricare la pagina, non «Riprova»', () => {
    expect(traduciErroreNuovaPassword({ message: 'captcha protection: request disallowed (no captcha response)' })).toBe(ANTI_ROBOT_NON_COMPLETATO);
    expect(traduciErroreNuovaPassword({ message: 'CAPTCHA mancante' })).toBe(ANTI_ROBOT_NON_COMPLETATO);
  });

  it('il gettone rifiutato non diventa «Link di reset non valido»', () => {
    expect(traduciErroreNuovaPassword({ message: 'captcha protection: request disallowed (invalid captcha token)' })).toBe(ANTI_ROBOT_SCADUTO);
  });

  it('gli errori della password restano quelli di prima', () => {
    expect(traduciErroreNuovaPassword({ message: 'Password should be at least 10 characters' })).toMatch(/almeno 10 caratteri/);
    expect(traduciErroreNuovaPassword({ message: 'Token has expired or is invalid' })).toMatch(/non valido|scaduta/);
  });
});

describe('② /reset-password non manda la richiesta del link senza gettone', () => {
  async function chiediIlLink() {
    window.history.replaceState(null, '', '/reset-password');
    const { default: NuovaPassword } = await import('@/app/reset-password/page');
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    await act(async () => { root.render(createElement(NuovaPassword as never)); });
    for (let i = 0; i < 40 && !div.querySelector('#reset-request-email'); i++) await aspetta(25);
    const campo = div.querySelector<HTMLInputElement>('#reset-request-email');
    expect(campo, 'controprova: la vista «richiedi link» deve essere a video').toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(campo!, 'persona@esempio.it');
      campo!.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await act(async () => { campo!.closest('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    await aspetta();
    act(() => root.unmount());
    div.remove();
  }

  it('riquadro che non si carica: nessuna richiesta, e la pagina dice di ricaricare (non «rigenerato»)', async () => {
    stato.riquadro = 'non-si-carica';
    await chiediIlLink();
    expect(stato.richieste, 'la richiesta è partita senza gettone').toEqual([]);
    expect(stato.errori).toContain(ANTI_ROBOT_NON_COMPLETATO);
    expect(stato.errori.join(' ')).not.toMatch(/rigenerato/);
  });

  it('controprova: col gettone la richiesta parte e lo porta', async () => {
    await chiediIlLink();
    expect(stato.richieste.map((r) => r.captchaToken)).toEqual(['gettone-1']);
  });
});

describe('②-bis «Password dimenticata?» nella pagina di accesso non parte senza gettone', () => {
  it('riquadro che non si carica: nessuna richiesta del link, e la pagina dice di ricaricare', async () => {
    stato.riquadro = 'non-si-carica';
    const { default: Accesso } = await import('@/app/sign-in/page');
    const div = document.createElement('div');
    document.body.appendChild(div);
    const root = createRoot(div);
    await act(async () => { root.render(createElement(Accesso as never)); });
    await aspetta();
    const campo = div.querySelector<HTMLInputElement>('#signin-email');
    expect(campo, 'controprova: il campo email deve essere a video').toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(campo!, 'persona@esempio.it');
      campo!.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    const dimenticata = [...div.querySelectorAll('button')].find((b) => /Password dimenticata/.test(b.textContent ?? ''));
    expect(dimenticata, 'controprova: il pulsante deve essere a video').toBeTruthy();
    await act(async () => { dimenticata!.click(); });
    await aspetta();
    act(() => root.unmount());
    div.remove();
    expect(stato.richieste, 'la richiesta del link è partita senza gettone').toEqual([]);
    expect(stato.errori.some((t) => /ricarica la pagina/.test(t))).toBe(true);
  });
});

describe('③ col CAPTCHA verificato da Supabase, il gettone mancante non è «non valido»', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'chiave-del-sito'); });
  let n = 0;
  const chiedi = async (rotta: 'signin' | 'signup', captchaToken?: string) => {
    vi.stubEnv('CAPTCHA_SU_SUPABASE_ACCESO', '1');
    n += 1;
    const { POST } = rotta === 'signin' ? await import('@/app/api/auth/signin/route') : await import('@/app/api/auth/signup/route');
    const corpo = rotta === 'signin'
      ? { email: `c16-${n}@esempio.it`, password: 'giusta123', captchaToken }
      : { email: `c16-${n}@esempio.it`, password: 'UnaPasswordLunga!2026', full_name: 'Maria Rossi', role: 'buyer', acceptTerms: true, acceptPrivacy: true, captchaToken };
    const res = await POST(new Request(`http://localhost/api/auth/${rotta}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.16.10.${n}` },
      body: JSON.stringify(corpo),
    }));
    const json = await res.json().catch(() => null);
    return { status: res.status, messaggio: json?.error?.message as string | undefined };
  };

  it('accesso senza gettone: «CAPTCHA mancante», che la pagina traduce in «ricarica la pagina»', async () => {
    const r = await chiedi('signin', undefined);
    expect(stato.signIn).toHaveLength(1);
    expect(r.status).toBe(400);
    expect(r.messaggio).toBe('CAPTCHA mancante');
    expect(traduciErroreAntiRobot(r.messaggio)).toBe(ANTI_ROBOT_NON_COMPLETATO);
  });

  it('accesso con un gettone rifiutato: resta «CAPTCHA non valido» (rigenerato, premi di nuovo)', async () => {
    const r = await chiedi('signin', 'gettone-speso');
    expect(r.messaggio).toBe('CAPTCHA non valido');
    expect(traduciErroreAntiRobot(r.messaggio)).toBe(ANTI_ROBOT_SCADUTO);
  });

  it('registrazione senza gettone: «CAPTCHA mancante»', async () => {
    const r = await chiedi('signup', undefined);
    if (stato.signUp.length === 0) throw new Error(`la registrazione non è arrivata a Supabase: ${r.status} ${r.messaggio}`);
    expect(r.messaggio).toBe('CAPTCHA mancante');
  });
});
