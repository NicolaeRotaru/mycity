import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-013) — L'AMMINISTRATORE ANNULLA MENTRE IL FATTORINO CONFERMA I CONTANTI.
 *
 * Ordine in contanti da 24 € di Pane Quotidiano, in consegna. Alle 18:40:00 l'amministratore preme
 * «Annulla» (la rotta legge l'ordine: incasso vuoto); alle 18:40:00,3 il fattorino conferma i 24 € alla
 * porta (`scriviIncasso`: cash_confirmed_at e PAID, stato che resta OUT_FOR_DELIVERY). La scrittura che
 * prende il turno dell'annullo guardava solo lo stato: passava, e l'ordine restava annullato coi soldi
 * in tasca al fattorino, il pane di nuovo a scaffale e il credito restituito.
 *
 * Adesso «incasso non ancora registrato» sta dentro la scrittura: vince una sola delle due, e chi
 * annulla legge CONTANTI_INCASSATI (la strada del reclamo, come se la rotta l'avesse letto prima).
 * Il database finto applica davvero filtri e scritture (tests/unit/carrello-finto.ts).
 */

vi.mock('@/lib/stripe/payout', () => ({ refundOrder: vi.fn(async () => ({ refundId: 're_1', importoCents: 0 })) }));
vi.mock('@/lib/stripe/client', async (orig) => ({ ...(await orig<object>()), isStripeConfigured: () => true }));
vi.mock('@/lib/stripe/rimborsi-da-dividere', () => ({ ilCarrelloAspettaLaDivisione: async () => false }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
let db: ReturnType<typeof finto>;
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => db }));

import { annullaERimborsa } from '@/lib/ordini/annulla';
import { finto, carrello } from './carrello-finto';

const riga = () => db.tabelle.orders.find((r) => r.id === 'pane')!;
const chiamate: string[] = [];

beforeEach(() => {
  db = finto({
    orders: carrello(['pane'], [2100], 'cod').map((r) => ({
      ...r, delivery_status: 'OUT_FOR_DELIVERY', rider_id: 'rider-1', wallet_applied_cents: 300,
    })),
  });
  chiamate.length = 0;
  db.rpc = (async (nome: string) => {
    chiamate.push(nome);
    return { data: null, error: null };
  }) as typeof db.rpc;
});

describe('R18-013 — annullo dell amministratore e incasso alla porta nello stesso istante', () => {
  it('l incasso arriva fra la lettura e la scrittura: niente annullo, CONTANTI_INCASSATI, merce e credito fermi', async () => {
    const lettoDallaRotta = { ...riga() } as never; // incasso ancora vuoto
    // Il fattorino conferma i contanti (le stesse colonne di scriviIncasso): lo stato non cambia.
    Object.assign(riga(), { cash_confirmed_at: '2026-11-28T17:40:00.300Z', payment_status: 'PAID', cash_collected_cents: 2400 });

    const esito = await annullaERimborsa(db as never, lettoDallaRotta, {
      reason: 'Ordine annullato dall’amministrazione', motivoCredito: 'order_admin_canceled', merceNonTorna: true,
    });

    expect(esito).toEqual({ ok: false, motivo: 'CONTANTI_INCASSATI' });
    expect(riga()).toMatchObject({ delivery_status: 'OUT_FOR_DELIVERY', payment_status: 'PAID' });
    expect(chiamate, 'credito restituito o merce rimessa su un ordine incassato').toEqual([]);
  });

  it('controprova: senza incasso l annullo passa come prima', async () => {
    const esito = await annullaERimborsa(db as never, { ...riga() } as never, {
      reason: 'Ordine annullato dall’amministrazione', motivoCredito: 'order_admin_canceled', merceNonTorna: true,
    });
    expect(esito).toMatchObject({ ok: true });
    expect(riga().delivery_status).toBe('CANCELED');
    expect(chiamate).toContain('wallet_credit');
  });

  it('da uno stato in cui non si incassa (ordine nuovo) la scrittura resta quella di prima', async () => {
    Object.assign(riga(), { delivery_status: 'NEW' });
    const esito = await annullaERimborsa(db as never, { ...riga() } as never, { reason: 'Ordine annullato dal cliente' });
    expect(esito).toMatchObject({ ok: true });
    expect(riga().delivery_status).toBe('CANCELED');
  });
});
