// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { disegna, contantiDaStripeVuota } from './aiuti/cabina-admin';
import { gruppoDelPannello, ordiniDaVersareLunedi } from '@/lib/guadagni/negozio';

/**
 * R06-001 — Il pannello dei bonifici controlla resi e reclami aperti nelle loro tabelle. Se quella
 * lettura cadeva, ogni contante HELD riceveva `pratica_aperta` (il segnale «c'è un reclamo») e il guasto
 * restava dentro la lettura: a schermo «Fermo: reclamo o contestazione» su ogni contante, «Da versare
 * lunedì» e «Contanti da versare» a 0,00 €, il tasto sparito e nessun avviso.
 *
 * Il contante deve restare fermo (non si versa quello che non si è controllato), ma con la sua
 * etichetta, l'avviso in cima con «Riprova», e le cifre da versare come «non so», non come zero.
 * Orologio finto: lunedì 7/12/2026, contante di Pane Quotidiano consegnato il 2/12.
 */

const stato = vi.hoisted(() => ({
  ordini: [] as unknown[],
  resiCaduti: true,
  letture: { returns: 0, disputes: 0 },
}));
function catena(esito: () => { data: unknown; error: unknown; count?: number }): unknown {
  const p: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === 'then' ? (ok: (r: unknown) => unknown) => Promise.resolve(esito()).then(ok) : () => p),
    apply: () => p,
  });
  return p;
}
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (t: string) => {
      // Come il server vero: righe nuove a ogni lettura (la pagina le marca sul posto).
      if (t === 'orders') return catena(() => ({ data: stato.ordini.map((o) => ({ ...(o as object) })), error: null, count: stato.ordini.length }));
      if (t === 'returns') {
        return catena(() => {
          stato.letture.returns += 1;
          return stato.resiCaduti ? { data: null, error: { message: 'canceling statement due to statement timeout' } } : { data: [], error: null };
        });
      }
      if (t === 'disputes') return catena(() => { stato.letture.disputes += 1; return { data: [], error: null }; });
      return catena(() => ({ data: [], error: null }));
    },
    rpc: vi.fn(async () => ({ data: [], error: null })),
  },
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'it' }));

let chiudi: (() => void) | null = null;
beforeEach(() => {
  vi.stubGlobal('fetch', contantiDaStripeVuota);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T08:00:00Z'));
  stato.resiCaduti = true;
  stato.letture = { returns: 0, disputes: 0 };
});
afterEach(() => { chiudi?.(); chiudi = null; vi.useRealTimers(); vi.unstubAllGlobals(); });

const contante = (id: string, extra: Record<string, unknown> = {}) => ({
  id, seller_id: 'forno', total_price: 25, seller_payout_cents: 2500, seller_payout_reversed_cents: 0,
  application_fee_cents: 0, wallet_applied_cents: 0,
  dispute_status: null, internal_dispute_status: null, payment_status: 'PAID',
  payout_status: 'HELD', payout_at: null, stripe_transfer_id: null, delivery_status: 'DELIVERED',
  payment_method: 'cod', created_at: '2026-12-02T09:00:00Z', delivered_at: '2026-12-02T15:00:00Z',
  seller: { store_name: 'Pane Quotidiano', billing_iban: 'IT60X0542811101000000123456' },
  ...extra,
});

async function apri() {
  const mod = (await import('@/app/admin/payouts/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  return r.host;
}
const riquadri = (host: HTMLElement) => Array.from(host.querySelectorAll('p.text-\\[26px\\]')).map((p) => (p.textContent ?? '').trim());
const lunedi = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('p')).find((p) => p.textContent === 'Da versare lunedì')?.nextElementSibling?.textContent?.trim() ?? '';

describe('R06-001 — resi e reclami non letti: fermo, ma detto per quello che è', () => {
  it('la regola: un contante HELD non controllato resta fermo, con la sua etichetta e non come reclamo', () => {
    const o = { payment_method: 'cod', payout_status: 'HELD', seller_payout_cents: 2500, delivered_at: '2026-12-02T15:00:00Z', pratiche_non_lette: true };
    expect(gruppoDelPannello(o)).toEqual({ gruppo: 'in_sospeso', etichetta: 'Fermo: resi e reclami non letti' });
    expect(ordiniDaVersareLunedi([o], new Date('2026-12-07T08:00:00Z')), 'un contante non controllato entra nel lunedì').toEqual([]);
    // Un reclamo vero resta un reclamo, anche con la lettura caduta.
    expect(gruppoDelPannello({ ...o, dispute_status: 'LOST' }).etichetta).toBe('Fermo: reclamo o contestazione');
    expect(gruppoDelPannello({ ...o, pratica_aperta: true }).etichetta).toBe('Fermo: reclamo o contestazione');
    // Letto e senza pratiche: si versa.
    expect(gruppoDelPannello({ ...o, pratiche_non_lette: false }).gruppo).toBe('da_versare');
  });

  it('la lettura dei resi cade: avviso con «Riprova», «non so» al posto di 0,00 €, nessun reclamo inventato, nessun tasto', async () => {
    stato.ordini = [contante('pq-0212')];
    const host = await apri();
    const testo = host.textContent ?? '';

    expect(stato.letture.returns, 'la pagina non ha nemmeno provato a leggere i resi').toBeGreaterThan(0);
    // Nessun reclamo inventato: l'etichetta dice cosa è successo.
    expect(testo, 'su un contante senza reclami scrive «reclamo o contestazione»').not.toContain('Fermo: reclamo o contestazione');
    expect(testo).toContain('Fermo: resi e reclami non letti');

    // L'avviso in cima, prima dei riquadri, con il tasto «Riprova».
    const avvisi = Array.from(host.querySelectorAll('[role="alert"]')).filter((a) => /controllare resi e reclami/.test(a.textContent ?? ''));
    expect(avvisi, 'nessun avviso: Nicola non sa che il controllo di resi e reclami non è riuscito').toHaveLength(1);
    const riprova = Array.from(avvisi[0].querySelectorAll('button')).find((b) => /Riprova/.test(b.textContent ?? ''));
    expect(riprova, 'l’avviso non ha il tasto «Riprova»').toBeDefined();
    const primoRiquadro = host.querySelector('p.text-\\[26px\\]');
    expect(
      primoRiquadro && avvisi[0].compareDocumentPosition(primoRiquadro) & Node.DOCUMENT_POSITION_FOLLOWING,
      'l’avviso arriva dopo i riquadri: chi legge solo il numero non lo vede',
    ).toBeTruthy();

    // Le cifre da versare non sono zero: non si sanno.
    expect(riquadri(host)[0], '«Contanti da versare» mostra uno zero che nessuno ha controllato').toMatch(/non so/i);
    expect(riquadri(host)[0]).not.toMatch(/0,00/);
    expect(lunedi(host), '«Da versare lunedì» mostra uno zero che nessuno ha controllato').toMatch(/non so/i);
    expect(lunedi(host)).not.toMatch(/0,00/);

    // Il blocco del tasto resta: quello che non si è controllato non si segna.
    const tasto = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Bonifico fatto'));
    expect(tasto, 'il tasto «Bonifico fatto» c’è con resi e reclami non letti').toBeUndefined();
  });

  it('«Riprova» rilegge resi e reclami: riuscita la lettura, l’avviso sparisce e il contante torna da versare', async () => {
    stato.ordini = [contante('pq-0212')];
    const host = await apri();
    const prima = stato.letture.returns;
    stato.resiCaduti = false;
    const avviso = Array.from(host.querySelectorAll('[role="alert"]')).find((a) => /controllare resi e reclami/.test(a.textContent ?? ''));
    const riprova = Array.from(avviso?.querySelectorAll('button') ?? []).find((b) => /Riprova/.test(b.textContent ?? ''));
    expect(riprova).toBeDefined();
    const { act } = await import('react');
    await act(async () => { riprova!.click(); await new Promise((ok) => setTimeout(ok, 30)); });
    expect(stato.letture.returns, '«Riprova» non rilegge').toBeGreaterThan(prima);
    expect(host.textContent).not.toContain('controllare resi e reclami');
    expect(host.textContent).not.toContain('Fermo: resi e reclami non letti');
    expect(lunedi(host)).toMatch(/25,00/);
    expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent?.includes('Bonifico fatto'))).toBe(true);
  });

  it('con la lettura riuscita un reso aperto resta «reclamo o contestazione», senza avviso', async () => {
    stato.resiCaduti = false;
    stato.ordini = [contante('pq-0212', { internal_dispute_status: 'OPEN' })];
    const host = await apri();
    expect(host.textContent).toContain('Fermo: reclamo o contestazione');
    expect(host.textContent).not.toContain('controllare resi e reclami');
    expect(riquadri(host)[0]).toMatch(/0,00/);
  });
});
