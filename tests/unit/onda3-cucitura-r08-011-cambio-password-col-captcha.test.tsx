/**
 * @vitest-environment jsdom
 *
 * Onda 3 · CUC-R08-011 — Col CAPTCHA acceso su Supabase il cambio password falliva sempre: la rotta
 * prova la password attuale con un accesso vero, che vuole il gettone anti-robot, e la pagina delle
 * impostazioni non aveva il riquadro né mandava il gettone. La rotta lo accettava già (R08).
 *
 * Qui si monta la pagina vera con la chiave Turnstile presente; il riquadro è finto e dà un gettone
 * nuovo a ogni richiesta.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import { accendi } from './aiuti/schermo';

const UTENTE = { id: 'u-1', email: 'anna@example.com' };
const stato: { updateUser: unknown[]; fetch: Array<{ url: string; metodo: string; corpo: unknown }>; reset: number; gettoni: number } = { updateUser: [], fetch: [], reset: 0, gettoni: 0 };

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: UTENTE }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'gettone' } }, error: null }),
      updateUser: async (attributi: unknown) => { stato.updateUser.push(attributi); return { data: {}, error: null }; },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { notif_order_updates: true, notif_promos: true, notif_groups: true, notif_newsletter: false, email_marketing: false },
            error: null,
          }),
        }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  },
}));
vi.mock('next/navigation', () => {
  const rotta = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: () => {} };
  return { useRouter: () => rotta };
});
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: function Collegamento({ href, children, ...resto }: { href: unknown; children?: unknown } & Record<string, unknown>) {
      return createElement('a', { ...resto, href: String(href) }, children as never);
    },
  };
});
vi.mock('next-intl', () => ({ useTranslations: () => (chiave: string) => chiave }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => {} }));
vi.mock('@/components/PushNotificationOptIn', () => ({ default: function PushNotificationOptIn() { return null; } }));
vi.mock('@/components/PublicProfileToggle', () => ({ default: function PublicProfileToggle() { return null; } }));

vi.hoisted(() => { process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'chiave-di-prova'; });
vi.mock('@/components/Turnstile', async () => {
  const React = await import('react');
  const Finto = React.forwardRef(function FintoTurnstile(
    { onVerify }: { onVerify: (t: string) => void },
    ref: React.Ref<{ reset: () => void }>,
  ) {
    React.useImperativeHandle(ref, () => ({ reset: () => { stato.reset += 1; } }));
    return React.createElement('button', {
      type: 'button',
      'data-finto-turnstile': '',
      onClick: () => { stato.gettoni += 1; onVerify(`gettone-${stato.gettoni}`); },
    }, 'Non sono un robot');
  });
  return { default: Finto };
});

import SettingsPage from '@/app/profile/settings/page';
import { toast } from 'sonner';

async function aspetta() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

function scrivi(campo: HTMLInputElement, valore: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, valore);
  campo.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  stato.updateUser = [];
  stato.fetch = [];
  stato.reset = 0;
  stato.gettoni = 0;
  vi.mocked(toast.error).mockClear();
  window.history.replaceState(null, '', '/profile/settings?tab=password');
  (globalThis as Record<string, unknown>).fetch = async (url: string, init?: RequestInit) => {
    stato.fetch.push({ url: String(url), metodo: (init?.method ?? 'GET').toUpperCase(), corpo: init?.body ? JSON.parse(String(init.body)) : null });
    // La password attuale sbagliata: la pagina resta lì e si può riprovare.
    return new Response(JSON.stringify({ error: { message: 'Password attuale non corretta' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
});

async function apriLaScheda() {
  const s = accendi(SettingsPage);
  await aspetta();
  let campi = Array.from(s.radice.querySelectorAll('input[type="password"]')) as HTMLInputElement[];
  if (campi.length === 0) {
    const scheda = Array.from(s.radice.querySelectorAll('button')).find((b) => /password/i.test(b.textContent ?? ''));
    await act(async () => { scheda?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await aspetta();
    campi = Array.from(s.radice.querySelectorAll('input[type="password"]')) as HTMLInputElement[];
  }
  expect(campi).toHaveLength(3);
  await act(async () => {
    scrivi(campi[0], 'vecchia-123');
    scrivi(campi[1], 'nuovissima-123');
    scrivi(campi[2], 'nuovissima-123');
  });
  const form = campi[0].closest('form') as HTMLFormElement;
  const invia = async () => {
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await aspetta();
  };
  const risolvi = async () => {
    const riquadro = form.querySelector('[data-finto-turnstile]') as HTMLButtonElement | null;
    expect(riquadro, 'il riquadro anti-robot sta dentro il modulo del cambio password').not.toBeNull();
    await act(async () => { riquadro!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  };
  return { s, invia, risolvi };
}

const cambi = () => stato.fetch.filter((f) => f.url.includes('/api/account/cambia-password'));

describe('CUC-R08-011 · col CAPTCHA acceso il cambio password manda il gettone', () => {
  it('IL CASO DELLA VOCE — il gettone del riquadro arriva alla rotta insieme alle due password', async () => {
    const { s, invia, risolvi } = await apriLaScheda();
    await risolvi();
    await invia();
    expect(cambi()).toHaveLength(1);
    expect(cambi()[0].corpo).toEqual({ passwordAttuale: 'vecchia-123', nuovaPassword: 'nuovissima-123', captchaToken: 'gettone-1' });
    s.smonta();
  });

  it('senza gettone non parte niente, e la pagina dice di completare il controllo', async () => {
    const { s, invia } = await apriLaScheda();
    await invia();
    expect(cambi()).toHaveLength(0);
    expect(vi.mocked(toast.error).mock.calls.map((c) => String(c[0])).join(' ')).toMatch(/anti-robot/);
    s.smonta();
  });

  it('il gettone vale una volta: dopo un tentativo se ne chiede uno nuovo e il secondo invio porta quello', async () => {
    const { s, invia, risolvi } = await apriLaScheda();
    await risolvi();
    await invia();
    expect(stato.reset).toBe(1);
    // Senza un gettone nuovo il secondo invio si ferma prima della rotta.
    await invia();
    expect(cambi()).toHaveLength(1);
    await risolvi();
    await invia();
    expect(cambi()).toHaveLength(2);
    expect((cambi()[1].corpo as { captchaToken?: string }).captchaToken).toBe('gettone-2');
    s.smonta();
  });
});
