// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { disegna } from './aiuti/cabina-admin';

/**
 * 4/12/2026 — LA PAGINA GUADAGNI DICE UN GIORNO SOLO PER IL BONIFICO DEI CONTANTI.
 *
 * Il riquadro «Contanti alla consegna» diceva «il bonifico parte dopo la verifica della sua cassa:
 * non è a fine giornata, è quando la cassa torna e viene controllata», e subito sotto i «Bonifici»
 * dicevano «il bonifico sul tuo IBAN te lo facciamo ogni lunedì». Due giorni diversi per gli stessi
 * soldi. Il codice fa il lunedì: il pannello Admin → Bonifici versa i contanti con la cassa del
 * fattorino già controllata e consegnati entro la domenica prima (`ordiniDaVersareLunedi`,
 * lib/guadagni/negozio.ts). La prova disegna la pagina vera coi dati finti, con la carta spenta
 * com'è al lancio, e legge i due riquadri.
 */

const stato = vi.hoisted(() => ({ righe: [] as unknown[] }));
function catena(tabella: string): unknown {
  const risposta = () => ({ data: tabella === 'orders' ? stato.righe : { billing_iban: 'IT60X0542811101000000123456' }, error: null });
  const p: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === 'then' ? (ok: (r: unknown) => unknown) => Promise.resolve(risposta()).then(ok) : () => p),
    apply: () => p,
  });
  return p;
}
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (t: string) => catena(t),
    auth: { getUser: async () => ({ data: { user: { id: 'pane-quotidiano' } } }), getSession: async () => ({ data: { session: null } }) },
  },
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k, useLocale: () => 'it' }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/components/seller/StripeConnectButton', () => ({ default: () => null }));
vi.mock('@/components/seller/StripeDashboardButton', () => ({ default: () => null }));

// Un contrassegno consegnato coi soldi ancora dal fattorino, uno con la cassa già controllata.
const contanti = (id: string, payout_status: string) => ({
  id,
  created_at: '2026-11-25T10:00:00.000Z',
  delivered_at: '2026-11-25T11:00:00.000Z',
  delivery_status: 'DELIVERED',
  payment_method: 'cod',
  payment_status: 'PAID',
  payout_status,
  payout_at: null,
  total_price: 23,
  seller_payout_cents: 1800,
  seller_payout_reversed_cents: 0,
  refunded_amount_cents: 0,
  application_fee_cents: 200,
  stripe_transfer_id: null,
  stripe_reversal_id: null,
  pickup_in_store: false,
  wallet_applied_cents: 0,
});

let chiudi: (() => void) | null = null;
beforeEach(() => {
  // Solo l'orologio: i tempi di React Query restano veri.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-27T10:00:00.000Z'));
});
afterEach(() => {
  chiudi?.();
  chiudi = null;
  vi.useRealTimers();
});

async function riquadri(): Promise<{ contanti: string; bonifici: string }> {
  stato.righe = [contanti('aaaa1111-dal-fattorino', 'AWAITING_REMITTANCE'), contanti('bbbb2222-cassa-controllata', 'HELD')];
  const mod = (await import('@/app/seller/earnings/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  const titoli = [...r.host.querySelectorAll('h2')];
  const riquadro = (nome: string) => {
    const h = titoli.find((t) => (t.textContent ?? '').includes(nome));
    expect(h, `la pagina deve avere il riquadro «${nome}»`).toBeTruthy();
    // Il riquadro è la card che contiene il titolo: per «Bonifici» il titolo sta un livello più dentro.
    let card = h!.parentElement as HTMLElement;
    while (card && !/rounded|border/.test(card.className)) card = card.parentElement as HTMLElement;
    return (card?.textContent ?? '').replace(/\s+/g, ' ');
  };
  return { contanti: riquadro('Contanti alla consegna'), bonifici: riquadro('Bonifici') };
}

describe('Guadagni: il bonifico dei contanti ha un giorno solo', () => {
  it('la carta è spenta (il lancio): è il caso che la pagina mostra oggi', async () => {
    const { CARTA_ACCESA } = await import('@/lib/funzioni-al-lancio');
    expect(CARTA_ACCESA).toBe(false);
  });

  it('il riquadro dei contanti dice il lunedì, come i Bonifici, e la cassa controllata è la condizione', async () => {
    const { contanti: c, bonifici: b } = await riquadri();
    expect(b, 'i Bonifici dicono il lunedì').toMatch(/ogni lunedì/);
    expect(c, 'il riquadro dei contanti deve dire lo stesso giorno dei Bonifici').toMatch(/bonifico del lunedì/);
    expect(c, 'il riquadro dei contanti dice ancora un altro giorno: «quando la cassa torna»').not.toMatch(
      /quando la cassa|fine giornata|parte dopo la verifica/i,
    );
    // La cassa del fattorino resta detta, come condizione per entrare nel bonifico del lunedì.
    expect(c).toMatch(/cassa è già stata controllata/);
    expect(c).toMatch(/lunedì dopo/);
  });

  it('su tutta la pagina, ogni giorno detto per il bonifico è il lunedì', async () => {
    const { contanti: c, bonifici: b } = await riquadri();
    const giorni = `${c} ${b}`.match(/(lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica|fine giornata)/gi) ?? [];
    // «domenica» compare solo come confine della settimana («consegne fino alla domenica prima»).
    const giorniDelBonifico = giorni.filter((g) => !/^domenica$/i.test(g));
    expect(giorniDelBonifico.length).toBeGreaterThan(0);
    for (const g of giorniDelBonifico) expect(g.toLowerCase()).toBe('lunedì');
  });
});
