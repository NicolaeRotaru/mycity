import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda 3, R18-010/011) — «ORDINE GIÀ ANNULLATO» SOLO QUANDO È ANNULLATO DAVVERO.
 *
 * L'annullo prende il turno con una scrittura condizionata sullo stato letto dalla rotta. Se il negozio
 * accetta fra la lettura e la scrittura, la scrittura tocca zero righe e l'esito era GIA_ANNULLATO: le
 * rotte del cliente, dell'amministratore e del «cliente assente» scrivevano «Ordine già annullato» su
 * un ordine vivo (palestra: 2 volte su 24 giri). Adesso l'annullo rilegge l'ordine e, se non è
 * annullato, dice lo stato di adesso (`statoAdesso`); la rotta del cliente risponde il motivo vero.
 * Il database finto applica davvero filtri e scritture (tests/unit/carrello-finto.ts).
 */

vi.mock('@/lib/stripe/payout', () => ({ refundOrder: vi.fn(async () => ({ refundId: 're_1', importoCents: 1800 })) }));
vi.mock('@/lib/stripe/client', async (orig) => ({ ...(await orig<object>()), isStripeConfigured: () => true }));
vi.mock('@/lib/stripe/rimborsi-da-dividere', () => ({ ilCarrelloAspettaLaDivisione: async () => false }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/ordini/campanella', () => ({ scriviCampanella: vi.fn(async () => undefined) }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit:
    (_o: unknown, h: (ctx: unknown) => unknown) =>
    async (req: unknown, ctx: { params: Promise<Record<string, string>> }) =>
      h({ req, user: { id: 'u1' }, params: await ctx.params }),
}));

/** Quello che fa un'altra mano fra la lettura della rotta e la scrittura dell'annullo. */
let nelFrattempo: (() => void) | null = null;
let db: ReturnType<typeof finto>;
const conLaMano = () => ({
  ...db,
  from: (t: string) => {
    const q = db.from(t) as Record<string, unknown>;
    if (t !== 'orders') return q;
    const scrivi = q.update as (v: unknown) => unknown;
    q.update = (v: unknown) => {
      nelFrattempo?.();
      nelFrattempo = null;
      return scrivi(v);
    };
    return q;
  },
});
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => conLaMano() }));

import { annullaERimborsa } from '@/lib/ordini/annulla';
import { POST } from '@/app/api/orders/[id]/cancel/route';
import { finto, carrello } from './carrello-finto';

const riga = () => db.tabelle.orders.find((r) => r.id === 'pane')!;
const accetta = () => { riga().delivery_status = 'ACCEPTED'; };

async function annullaDalSito(): Promise<{ status: number; messaggio?: string }> {
  const res = (await (POST as unknown as (r: unknown, c: unknown) => Promise<Response>)(
    new Request('http://localhost/api/orders/pane/cancel', { method: 'POST' }),
    { params: Promise.resolve({ id: 'pane' }) },
  ));
  const corpo = (await res.json()) as { error?: { message?: string } };
  return { status: res.status, messaggio: corpo.error?.message };
}

beforeEach(() => {
  nelFrattempo = null;
});

describe('R18-011 — l annullo che perde il turno dice se l ordine è annullato o solo cambiato', () => {
  for (const pagamento of ['cod', 'card'] as const) {
    it(`${pagamento}: il negozio accetta nel frattempo → turno perso, l ordine resta accettato e l esito lo dice`, async () => {
      db = finto({ orders: carrello(['pane'], [1500], pagamento) });
      const letto = { ...riga() } as never; // NEW
      accetta();
      const esito = await annullaERimborsa(conLaMano() as never, letto, { reason: 'Ordine annullato dal cliente' });
      expect(esito).toEqual({ ok: false, motivo: 'GIA_ANNULLATO', statoAdesso: 'ACCEPTED' });
      expect(riga().delivery_status).toBe('ACCEPTED');
    });
  }

  it('annullato davvero da un altro: GIA_ANNULLATO, senza stato', async () => {
    db = finto({ orders: carrello(['pane'], [1500], 'cod') });
    const letto = { ...riga() } as never;
    riga().delivery_status = 'CANCELED';
    expect(await annullaERimborsa(conLaMano() as never, letto, { reason: 'x' })).toEqual({ ok: false, motivo: 'GIA_ANNULLATO' });
  });

  it('la rotta del cliente: il negozio accetta mentre annulla → 409 col motivo vero, non «già annullato»', async () => {
    db = finto({ orders: carrello(['pane'], [1500], 'cod') });
    nelFrattempo = accetta;
    const r = await annullaDalSito();
    expect(r.status).toBe(409);
    expect(r.messaggio).not.toMatch(/già annullato/i);
    expect(r.messaggio).toMatch(/negozio ha già accettato/i);
    expect(riga().delivery_status).toBe('ACCEPTED');
  });

  it('la rotta del cliente: doppio tocco (annullato dal primo) → 409 «Ordine già annullato», come prima', async () => {
    db = finto({ orders: carrello(['pane'], [1500], 'cod') });
    nelFrattempo = () => { riga().delivery_status = 'CANCELED'; };
    expect(await annullaDalSito()).toEqual({ status: 409, messaggio: 'Ordine già annullato' });
  });
});
