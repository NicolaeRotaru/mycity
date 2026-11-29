/**
 * @vitest-environment jsdom
 */
/**
 * 28/11/2026 (onda3, cucitura B) — R08-012: IL REINVIO DELLA MAIL DI CONFERMA PORTA IL GETTONE.
 *
 * Col CAPTCHA acceso su Supabase anche `auth.resend` vuole il gettone anti-robot. La funzione
 * (rimandaLinkDiConferma) lo passava già, ma la pagina /auth/verify-email, l'unica che la chiama, non
 * aveva il riquadro: ogni reinvio sarebbe partito senza gettone e sarebbe stato rifiutato. Qui la
 * pagina vera, con la chiave del riquadro accesa:
 *  · senza gettone non si chiama Supabase, e si dice cosa fare;
 *  · col gettone il reinvio lo porta a Supabase;
 *  · il gettone vale una volta: dopo l'invio se ne chiede uno nuovo, e il secondo reinvio parte solo
 *    col gettone nuovo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, forwardRef, useImperativeHandle } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const stato = vi.hoisted(() => {
  // La chiave pubblica di prova di Cloudflare: la pagina la legge quando si carica.
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = '1x00000000000000000000AA';
  return {
    chiamate: [] as Array<{ email: string; options?: { captchaToken?: string } }>,
    reset: 0,
    verifica: null as null | ((t: string) => void),
  };
});

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: null } }),
      resend: async (a: { email: string; options?: { captchaToken?: string } }) => {
        stato.chiamate.push(a);
        return { error: null };
      },
    },
  },
  auth: { signOut: async () => {} },
}));
vi.mock('@/components/Turnstile', () => ({
  default: forwardRef<{ reset: () => void }, { onVerify: (t: string) => void }>(function FintoTurnstile(props, ref) {
    useImperativeHandle(ref, () => ({ reset: () => { stato.reset += 1; } }));
    stato.verifica = props.onVerify;
    return createElement('div', { 'data-finto-turnstile': '' });
  }),
}));

import { ricordaEmailDaConfermare, memoriaDellaScheda } from '@/lib/auth/conferma-email';
import VerifyEmailPage from '@/app/auth/verify-email/page';

describe('onda3 cucitura R08-012 · il reinvio della conferma col CAPTCHA acceso', () => {
  let radice: Root;
  let c: HTMLDivElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    sessionStorage.clear();
    ricordaEmailDaConfermare(memoriaDellaScheda(), 'maria@example.com');
    stato.chiamate = [];
    stato.reset = 0;
    stato.verifica = null;
    c = document.createElement('div');
    document.body.appendChild(c);
    radice = createRoot(c);
  });
  afterEach(() => {
    act(() => radice.unmount());
    c.remove();
    vi.useRealTimers();
  });

  const pulsante = () => c.querySelector('button[type="submit"]') as HTMLButtonElement;

  it('il riquadro anti-robot c’è, e senza gettone Supabase non si chiama', async () => {
    await act(async () => { radice.render(createElement(VerifyEmailPage)); });
    expect(c.querySelector('[data-finto-turnstile]'), 'la pagina non mostra il riquadro anti-robot').not.toBeNull();
    await act(async () => { pulsante().click(); });
    expect(stato.chiamate).toHaveLength(0);
    expect(c.querySelector('[role="status"]')?.textContent).toMatch(/controllo anti-robot/);
  });

  it('col gettone il reinvio lo porta a Supabase, e dopo ne chiede uno nuovo', async () => {
    await act(async () => { radice.render(createElement(VerifyEmailPage)); });
    await act(async () => { stato.verifica!('gettone-1'); });
    await act(async () => { pulsante().click(); });
    expect(stato.chiamate).toHaveLength(1);
    expect(stato.chiamate[0].email).toBe('maria@example.com');
    expect(stato.chiamate[0].options?.captchaToken).toBe('gettone-1');
    expect(stato.reset, 'il gettone speso non è stato rinnovato').toBe(1);

    // Finita l'attesa del freno, il gettone vecchio non vale più: senza quello nuovo non si parte.
    for (let i = 0; i < 61; i++) await act(async () => { vi.advanceTimersByTime(1000); });
    expect(pulsante().disabled).toBe(false);
    await act(async () => { pulsante().click(); });
    expect(stato.chiamate).toHaveLength(1);

    await act(async () => { stato.verifica!('gettone-2'); });
    await act(async () => { pulsante().click(); });
    expect(stato.chiamate).toHaveLength(2);
    expect(stato.chiamate[1].options?.captchaToken).toBe('gettone-2');
  });
});
