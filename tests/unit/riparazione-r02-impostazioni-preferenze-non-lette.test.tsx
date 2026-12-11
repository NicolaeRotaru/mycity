/**
 * @vitest-environment jsdom
 *
 * R02-010 — Se la lettura delle preferenze di notifica fallisce, le impostazioni mostravano interruttori
 * accesi per finta (i valori di partenza del codice) e a ogni tocco salvavano sopra scelte sconosciute.
 * Ora: una frase d'errore (role="alert") al posto degli interruttori, e niente scritto sul database.
 * Quando la lettura riesce, tutto com'era: i valori veri e il salvataggio.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import { accendi } from './aiuti/schermo';

const UTENTE = { id: 'u-1', email: 'anna@example.com' };
const mondo = vi.hoisted(() => ({
  lettura: 'ok' as 'ok' | 'errore' | 'lancia',
  scritture: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: UTENTE }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'gettone' } }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            if (mondo.lettura === 'lancia') throw new Error('rete giù');
            if (mondo.lettura === 'errore') return { data: null, error: { message: 'permission denied' } };
            return {
              data: { notif_order_updates: false, notif_promos: true, notif_groups: false, notif_newsletter: false, email_marketing: false },
              error: null,
            };
          },
        }),
      }),
      update: (v: Record<string, unknown>) => ({ eq: async () => { mondo.scritture.push(v); return { error: null }; } }),
    }),
  },
}));
vi.mock('next/navigation', () => {
  // Lo stesso oggetto a ogni disegno: la pagina rilegge le preferenze a ogni cambio del router.
  const rotta = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: () => {} };
  return { useRouter: () => rotta };
});
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children, ...r }: { href: unknown; children?: unknown } & Record<string, unknown>) => createElement('a', { ...r, href: String(href) }, children as never) };
});
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));
vi.mock('@/lib/analytics/events', () => ({ trackErrorShown: () => {} }));
vi.mock('@/components/PushNotificationOptIn', () => ({ default: () => null }));
vi.mock('@/components/PublicProfileToggle', () => ({ default: () => null }));

import SettingsPage from '@/app/profile/settings/page';

async function aspetta() {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const interruttori = (r: HTMLElement) => [...r.querySelectorAll('[role="switch"]')] as HTMLElement[];

async function apri() {
  window.history.replaceState(null, '', '/profile/settings?tab=notifications');
  const s = accendi(SettingsPage);
  await aspetta();
  return s;
}

beforeEach(() => {
  mondo.lettura = 'ok';
  mondo.scritture = [];
  (globalThis as Record<string, unknown>).fetch = async () => new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
});

describe('R02-010 — preferenze di notifica non lette', () => {
  for (const guasto of ['errore', 'lancia'] as const) {
    it(`lettura in ${guasto}: nessun interruttore acceso per finta, una frase d'errore, niente salvato`, async () => {
      mondo.lettura = guasto;
      const s = await apri();
      expect(interruttori(s.radice), 'interruttori mostrati su valori inventati').toHaveLength(0);
      const avviso = s.radice.querySelector('[role="alert"]');
      expect(avviso?.textContent ?? '').toMatch(/Non sono riuscito a leggere le tue preferenze/);
      expect(mondo.scritture).toHaveLength(0);
      s.smonta();
    });
  }

  it('lettura riuscita: gli interruttori mostrano i valori veri del database, e il tocco salva come prima', async () => {
    const s = await apri();
    const sw = interruttori(s.radice);
    expect(sw.length).toBeGreaterThanOrEqual(4);
    expect(s.radice.querySelector('[role="alert"]')).toBeNull();
    // ordini spenti, promozioni accese, gruppi spenti: i valori del database, non quelli di partenza del codice
    expect(sw.slice(0, 3).map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    await act(async () => { sw[0].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await aspetta();
    expect(mondo.scritture).toEqual([{ notif_order_updates: true }]);
    s.smonta();
  });
});
