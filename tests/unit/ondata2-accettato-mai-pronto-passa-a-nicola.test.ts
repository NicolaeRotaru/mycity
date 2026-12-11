import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ondata 2 (Nicola, 2/12/2026 17:15) — L'ordine accettato e mai segnato «Pronto» passa a Nicola.
 *
 * Il sito NON lo annulla e NON rimborsa da solo. Gli allarmi ACCETTATO_MAI_PRONTO (punto 5d) e
 * RITIRATO_MAI_IN_CONSEGNA (punto 6b) del sorvegliante c'erano già; qui si prova:
 *  ① la guardia della scelta: expire-stale-orders non tocca mai un ordine ACCEPTED né PICKED_UP;
 *  ② la regola generale: ogni stato di consegna non finale ha un allarme con un tempo massimo. La
 *     lista degli stati si legge dal vincolo del database (orders_delivery_status_check): uno stato
 *     nuovo senza allarme fa diventare rossa la prova;
 *  ③ il testo dell'allarme dice a Nicola cosa fare: chiamare il negozio e, se non può prepararlo,
 *     annullare l'ordine a mano dalla sua pagina.
 *
 * Il finto database applica davvero i filtri della lettura (vedi _onda3-r16-finto-sorvegliante.ts).
 * Dati finti: nessuna persona vera.
 */

const refundOrderMock = vi.fn(async (_opts: unknown) => ({ refundId: 're_finto', reversedCents: 0 }));

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase } = await import('./_onda3-r16-finto-sorvegliante');
  return { getAdminSupabase: () => fintoSupabase() };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/stripe/payout', () => ({ refundOrder: (arg: unknown) => refundOrderMock(arg) }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { POST as scadenzaOrdini } from '@/app/api/cron/expire-stale-orders/route';
import { sendEmail } from '@/lib/email/client';
import { db, riempi, type Riga } from './_onda3-r16-finto-sorvegliante';

type Dettaglio = { key: string; type: string; detail: string };

async function giroDelSorvegliante() {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return { http: res.status, dettagli: ((await res.json()) as { details?: Dettaglio[] }).details ?? [] };
}

async function giroDellaScadenza() {
  const res = await (scadenzaOrdini as unknown as (req: Request) => Promise<Response>)(
    new Request('http://localhost/api/cron/expire-stale-orders', { method: 'POST' }),
  );
  return res.status;
}

/** Lunedì 16 novembre 2026, 11:30 a Piacenza (UTC+1). */
const ADESSO = new Date('2026-11-16T10:30:00.000Z');
const minutiFa = (m: number) => new Date(ADESSO.getTime() - m * 60_000).toISOString();
const TRE_GIORNI = 3 * 24 * 60;

const campanelleAdmin = () => (db.notifications ?? []).filter((n) => n.user_id === 'admin-1');

function ordine(id: string, o: Riga): Riga {
  return {
    id,
    user_id: 'cliente-1',
    seller_id: 'negozio-1',
    delivery_status: 'ACCEPTED',
    created_at: minutiFa(60),
    accepted_at: null,
    ready_at: null,
    picked_up_at: null,
    delivered_at: null,
    canceled_at: null,
    delivery_slot: null,
    rider_id: null,
    pickup_in_store: false,
    payment_method: 'card',
    payment_status: 'paid',
    stripe_payment_intent: 'pi_finto',
    total_price: 18.4,
    profiles: { store_name: 'Bottega di prova', full_name: 'Fattorino di prova' },
    ...o,
  };
}

const salvato = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [] });
  refundOrderMock.mockClear();
  vi.mocked(sendEmail).mockClear();
  vi.mocked(sendEmail).mockImplementation(async () => ({ ok: true, id: 'finta' }));
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.AI_GLOBAL_DAILY_BUDGET_EUR;
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
});

describe('③ ordine accettato e mai «Pronto»: l allarme va agli amministratori e dice cosa fare', () => {
  it('fascia finita da 10 minuti: allarme in campanella e per email, che dice di chiamare il negozio e annullare a mano; nessun annullo', async () => {
    const id = 'a3000001-aaaa-4aaa-8aaa-000000000001';
    // Nato alle 8:00 per «Oggi · 9:00–11:00», accettato alle 8:10: alle 11:10 la fascia è finita da 10 minuti.
    vi.setSystemTime(new Date('2026-11-16T10:10:00.000Z'));
    db.orders = [ordine(id, { created_at: '2026-11-16T07:00:00.000Z', accepted_at: '2026-11-16T07:10:00.000Z', delivery_slot: 'Oggi · 9:00–11:00' })];

    const { http, dettagli } = await giroDelSorvegliante();

    expect(http).toBe(200);
    const allarme = dettagli.find((d) => d.key === `ACCETTATO_MAI_PRONTO|${id}`);
    expect(allarme, 'accettato con la fascia finita da 10 minuti e nessun allarme').toBeDefined();
    expect(allarme!.detail).toContain('finita da 10 min');
    expect(allarme!.detail, 'l allarme non dice a Nicola di chiamare il negozio').toMatch(/chiama il negozio/i);
    expect(allarme!.detail, 'l allarme non dice a Nicola di annullare a mano dalla pagina dell ordine').toMatch(/annulla l'ordine a mano dalla sua pagina/i);
    expect(campanelleAdmin(), 'la campanella dell amministratore non ha suonato').toHaveLength(1);
    expect(vi.mocked(sendEmail)).toHaveBeenCalled();

    // Il sito non annulla e non rimborsa: né il sorvegliante né la scadenza degli ordini.
    expect(await giroDellaScadenza()).toBe(200);
    const dopo = db.orders.find((r) => r.id === id)!;
    expect(dopo.delivery_status).toBe('ACCEPTED');
    expect(dopo.canceled_at).toBeNull();
    expect(refundOrderMock).not.toHaveBeenCalled();
  });
});

describe('① expire-stale-orders non tocca mai un ordine ACCEPTED né PICKED_UP', () => {
  it('accettato da 3 giorni e ritirato da 3 giorni: restano com erano, nessun rimborso', async () => {
    const accettato = ordine('a3000002-aaaa-4aaa-8aaa-000000000002', {
      created_at: minutiFa(TRE_GIORNI + 10),
      accepted_at: minutiFa(TRE_GIORNI),
      delivery_slot: 'Oggi · 9:00–11:00',
    });
    const ritirato = ordine('c3000003-aaaa-4aaa-8aaa-000000000003', {
      delivery_status: 'PICKED_UP',
      created_at: minutiFa(TRE_GIORNI + 30),
      accepted_at: minutiFa(TRE_GIORNI + 20),
      ready_at: minutiFa(TRE_GIORNI + 10),
      picked_up_at: minutiFa(TRE_GIORNI),
      rider_id: 'fattorino-1',
      payment_method: 'cod',
      payment_status: 'pending',
      stripe_payment_intent: null,
    });
    const prima = [{ ...accettato }, { ...ritirato }];
    db.orders = [accettato, ritirato];

    expect(await giroDellaScadenza()).toBe(200);

    expect(db.orders, 'la scadenza degli ordini ha toccato un ordine accettato o ritirato').toEqual(prima);
    expect(refundOrderMock).not.toHaveBeenCalled();
    expect((db.notifications ?? []).length, 'nessun avviso di annullo per ordini che non scadono').toBe(0);
  });
});

/**
 * Gli stati del vincolo orders_delivery_status_check, dall'ULTIMA migrazione che lo definisce.
 *
 * R08-010 — Il lettore capisce le due forme con cui il vincolo si scrive: `delivery_status IN ('a', ...)`
 * (come nelle nostre migrazioni) e `delivery_status = ANY (ARRAY['a'::text, ...])` (come lo scrive pg_dump).
 * Prima leggeva solo la prima: con la seconda non trovava niente e la prova passava a vuoto. Adesso,
 * se in nessuna migrazione c'è il vincolo, la prova fallisce invece di passare a vuoto.
 * La cartella è `migrations/`; `MIGRAZIONI_DI_PROVA` la sposta (serve alla prova che controlla il lettore).
 */
function statiDiConsegnaDelDatabase(): string[] {
  const cartella = process.env.MIGRAZIONI_DI_PROVA ?? join(process.cwd(), 'migrations');
  let ultimo: string[] | null = null;
  for (const f of readdirSync(cartella).filter((n) => n.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(cartella, f), 'utf8').replace(/--[^\n]*/g, '');
    const inizio = /CONSTRAINT\s+orders_delivery_status_check\s+CHECK\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = inizio.exec(sql))) {
      // Il corpo del CHECK, fino alla parentesi che chiude quella aperta qui (le parentesi di IN (...),
      // ANY (ARRAY[...]) e ((...)::text[]) stanno dentro).
      let profondita = 1;
      let i = m.index + m[0].length;
      const da = i;
      for (; i < sql.length && profondita > 0; i++) {
        if (sql[i] === '(') profondita++;
        else if (sql[i] === ')') profondita--;
      }
      const corpo = sql.slice(da, i - 1);
      if (!/delivery_status/i.test(corpo)) continue;
      ultimo = [...corpo.matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
    }
  }
  if (!ultimo || ultimo.length === 0) {
    throw new Error(`Nessun vincolo orders_delivery_status_check con degli stati trovato in ${cartella}: la prova non può dire niente.`);
  }
  return ultimo;
}

/** Gli stati da cui l'ordine non si muove più da solo: consegnato o annullato. */
const STATI_FINALI = ['DELIVERED', 'CANCELED'];

describe('② ogni stato di consegna non finale ha un allarme con un tempo massimo', () => {
  const stati = statiDiConsegnaDelDatabase();
  const nonFinali = stati.filter((s) => !STATI_FINALI.includes(s));

  it('la lista degli stati si legge davvero dal database', () => {
    for (const s of STATI_FINALI) expect(stati).toContain(s);
    expect(nonFinali.length).toBeGreaterThanOrEqual(6);
  });

  it.each(nonFinali)('%s: fermo da 3 giorni suona, appena entrato no', async (stato) => {
    const conFattorino = ['ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'].includes(stato);
    const tempi = (m: number): Riga => ({
      delivery_status: stato,
      created_at: minutiFa(m + 3),
      accepted_at: minutiFa(m + 2),
      ready_at: minutiFa(m + 1),
      picked_up_at: minutiFa(m),
      rider_id: conFattorino ? 'fattorino-1' : null,
    });
    const fermo = ordine('f3000004-aaaa-4aaa-8aaa-000000000004', tempi(TRE_GIORNI));
    const fresco = ordine('e3000005-aaaa-4aaa-8aaa-000000000005', tempi(1));

    db.orders = [fermo];
    const vecchio = await giroDelSorvegliante();
    expect(vecchio.http).toBe(200);
    expect(
      vecchio.dettagli.filter((d) => d.key.endsWith(`|${fermo.id}`)).map((d) => d.type),
      `un ordine fermo da 3 giorni in ${stato} non fa suonare nessun allarme`,
    ).not.toEqual([]);

    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [fresco] });
    const nuovo = await giroDelSorvegliante();
    expect(nuovo.http).toBe(200);
    expect(
      nuovo.dettagli.filter((d) => d.key.endsWith(`|${fresco.id}`)).map((d) => d.type),
      `l allarme di ${stato} suona subito: manca il tempo massimo`,
    ).toEqual([]);
  });
});
