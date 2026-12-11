import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * Gli allarmi del fattorino fermo in consegna (OUT_FOR_DELIVERY, tetto di dieci) e della merce pronta senza
 * fattorino (READY, tetto di venti) leggevano senza un ordine: con più casi vecchi del tetto, Postgres ne
 * restituisce quelli che vuole, e i casi fermi da giorni (già avvisati) tengono i posti a quello fermo da poco.
 * Come per gli ASSIGNED, la lettura è ordinata prima del tetto, i più recenti per primi.
 *
 * Il finto database applica davvero i filtri, l'ordine e il tetto (vedi _onda3-r16-finto-sorvegliante.ts).
 * Orologio finto (solo `Date`), dati finti.
 */

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase } = await import('./_onda3-r16-finto-sorvegliante');
  return { getAdminSupabase: () => fintoSupabase() };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { riempi, type Riga } from './_onda3-r16-finto-sorvegliante';

/** Venerdì 4 dicembre 2026, 18:00 a Piacenza (UTC+1). */
const ADESSO = new Date('2026-12-04T17:00:00.000Z');
const minutiFa = (m: number) => new Date(ADESSO.getTime() - m * 60_000).toISOString();
const GIORNI = (g: number) => g * 24 * 60;

const id = (prefisso: string, i: number) => `${prefisso}${String(i).padStart(7, '0')}-aaaa-4aaa-8aaa-000000000000`;

function inConsegna(idOrdine: string, ritiratoMinutiFa: number): Riga {
  return {
    id: idOrdine,
    delivery_status: 'OUT_FOR_DELIVERY',
    created_at: minutiFa(ritiratoMinutiFa + 120),
    ready_at: minutiFa(ritiratoMinutiFa + 60),
    picked_up_at: minutiFa(ritiratoMinutiFa),
    rider_id: 'fattorino-1',
    profiles: { full_name: 'Fattorino di prova' },
  };
}

function prontoSenzaFattorino(idOrdine: string, prontoMinutiFa: number): Riga {
  return {
    id: idOrdine,
    delivery_status: 'READY',
    created_at: minutiFa(prontoMinutiFa + 60),
    ready_at: minutiFa(prontoMinutiFa),
    rider_id: null,
    pickup_in_store: false,
  };
}

async function giro() {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return (await res.json()) as { details?: Array<{ key: string; type: string }> };
}

const salvato = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.AI_GLOBAL_DAILY_BUDGET_EUR;
  delete process.env.VERCEL_ENV;
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
});

describe('RIDER_STUCK: le consegne ferme da giorni non tengono il posto al fattorino fermo da poco', () => {
  it('con dodici consegne vecchie e un fattorino fermo da 50 minuti, quello nuovo suona', async () => {
    const vecchie = Array.from({ length: 12 }, (_, i) => inConsegna(id('c', i), GIORNI(3) + i));
    const nuovo = 'd1000001-aaaa-4aaa-8aaa-000000000001';
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [...vecchie, inConsegna(nuovo, 50)] });

    const chiavi = ((await giro()).details ?? []).map((d) => d.key);
    expect(chiavi, 'dodici consegne vecchie riempiono il tetto e il nuovo fermo non suona').toContain(`RIDER_STUCK|${nuovo}`);
  });

  it('con una sola consegna ferma suona come prima, e quella da meno di 45 minuti non suona', async () => {
    riempi({
      profiles: [{ id: 'admin-1', role: 'admin' }],
      orders: [inConsegna('e1000001-aaaa-4aaa-8aaa-000000000001', 50), inConsegna('e1000002-aaaa-4aaa-8aaa-000000000002', 10)],
    });
    const chiavi = ((await giro()).details ?? []).map((d) => d.key);
    expect(chiavi).toContain('RIDER_STUCK|e1000001-aaaa-4aaa-8aaa-000000000001');
    expect(chiavi).not.toContain('RIDER_STUCK|e1000002-aaaa-4aaa-8aaa-000000000002');
  });
});

describe('PRONTO_SENZA_FATTORINO: i pronti dimenticati da giorni non tengono il posto a quello fermo da poco', () => {
  it('con venticinque pronti vecchi e uno pronto da 150 minuti, quello nuovo suona', async () => {
    const vecchi = Array.from({ length: 25 }, (_, i) => prontoSenzaFattorino(id('b', i), GIORNI(3) + i));
    const nuovo = 'd2000001-aaaa-4aaa-8aaa-000000000001';
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [...vecchi, prontoSenzaFattorino(nuovo, 150)] });

    const chiavi = ((await giro()).details ?? []).map((d) => d.key);
    expect(chiavi, 'venticinque pronti vecchi riempiono il tetto e il nuovo non suona').toContain(`PRONTO_SENZA_FATTORINO|${nuovo}`);
  });
});

describe('più giri: il caso più vecchio mai avvisato non resta fuori per sempre', () => {
  // Undici consegne ritirate da 46 a 56 minuti fa: tutte oltre la soglia dei 45 minuti, una più del tetto di dieci.
  // Al primo giro il tetto lascia fuori la più vecchia (56 minuti). Le altre dieci, avvisate, restano ferme per
  // sei ore: al giro dopo il tetto non deve più riempirsi con loro, e la più vecchia deve avere il suo avviso.
  const undici = () => Array.from({ length: 11 }, (_, i) => inConsegna(id('f', i), 46 + i));
  const piuVecchia = id('f', 10);

  it('cinque minuti dopo il primo giro la consegna lasciata fuori suona', async () => {
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: undici() });

    const primo = ((await giro()).details ?? []).map((d) => d.key);
    expect(primo.filter((k) => k.startsWith('RIDER_STUCK|'))).toHaveLength(10);
    expect(primo, 'al primo giro il tetto lascia fuori la piu vecchia').not.toContain(`RIDER_STUCK|${piuVecchia}`);

    vi.setSystemTime(new Date(ADESSO.getTime() + 5 * 60_000));
    const secondo = ((await giro()).details ?? []).map((d) => d.key);
    expect(secondo, 'le dieci gia avvisate non tengono il posto alla piu vecchia').toEqual([`RIDER_STUCK|${piuVecchia}`]);
  });

  it('anche un\'ora dopo il primo giro la consegna lasciata fuori suona, e poi niente si ripete', async () => {
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: undici() });
    await giro();

    vi.setSystemTime(new Date(ADESSO.getTime() + 60 * 60_000));
    const dopoUnOra = ((await giro()).details ?? []).map((d) => d.key);
    expect(dopoUnOra).toEqual([`RIDER_STUCK|${piuVecchia}`]);

    vi.setSystemTime(new Date(ADESSO.getTime() + 65 * 60_000));
    expect(((await giro()).details ?? []).map((d) => d.key)).toEqual([]);
  });

  it('lo stesso per i pronti senza fattorino: ventuno pronti da 130 a 150 minuti, al secondo giro suona il piu vecchio', async () => {
    const ventuno = Array.from({ length: 21 }, (_, i) => prontoSenzaFattorino(id('p', i), 130 + i));
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: ventuno });

    const primo = ((await giro()).details ?? []).map((d) => d.key).filter((k) => k.startsWith('PRONTO_SENZA_FATTORINO|'));
    expect(primo).toHaveLength(20);

    vi.setSystemTime(new Date(ADESSO.getTime() + 5 * 60_000));
    const secondo = ((await giro()).details ?? []).map((d) => d.key);
    expect(secondo).toEqual([`PRONTO_SENZA_FATTORINO|${id('p', 20)}`]);
  });
});
