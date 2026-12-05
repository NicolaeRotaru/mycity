import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * L'allarme DELIVERY_STALLED (ordine preso dal fattorino e non ritirato da più di 30 minuti) leggeva
 * dieci ordini ASSIGNED senza un ordine: con più di dieci assegnati fermi, Postgres ne restituisce
 * dieci qualsiasi, e quelli fermi da giorni (già avvisati, in attesa delle sei ore) potevano tenere
 * tutti i posti a quello fermo da poco. Adesso la lettura è ordinata, i più recenti per primi.
 *
 * Il finto database applica davvero i filtri (vedi _onda3-r16-finto-sorvegliante.ts) e qui in più
 * registra la catena di ogni lettura, per vedere filtri e ordine della lettura degli ASSIGNED.
 * Orologio finto (solo `Date`), dati finti.
 */

type Chiamata = { metodo: string; argomenti: unknown[] };
const letture: Chiamata[][] = [];

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase, tabella } = await import('./_onda3-r16-finto-sorvegliante');
  const registra = (nome: string) => {
    const catena: Chiamata[] = [];
    if (nome === 'orders') letture.push(catena);
    const vero = tabella(nome) as Record<string, unknown>;
    const finto: Record<string, unknown> = new Proxy(vero, {
      get(t, p: string) {
        const v = t[p];
        if (typeof v !== 'function' || p === 'then') return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
        return (...argomenti: unknown[]) => {
          catena.push({ metodo: p, argomenti });
          (v as (...a: unknown[]) => unknown)(...argomenti);
          return finto;
        };
      },
    });
    return finto;
  };
  return { getAdminSupabase: () => ({ ...fintoSupabase(), from: (t: string) => registra(t) }) };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { riempi, type Riga } from './_onda3-r16-finto-sorvegliante';

/** Venerdì 4 dicembre 2026, 18:00 a Piacenza (UTC+1). */
const ADESSO = new Date('2026-12-04T17:00:00.000Z');
const minutiFa = (m: number) => new Date(ADESSO.getTime() - m * 60_000).toISOString();

function assegnato(id: string, readyMinutiFa: number): Riga {
  return {
    id,
    delivery_status: 'ASSIGNED',
    created_at: minutiFa(readyMinutiFa + 60),
    ready_at: minutiFa(readyMinutiFa),
    rider_id: 'fattorino-1',
    profiles: { full_name: 'Fattorino di prova' },
  };
}

async function giro() {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return (await res.json()) as { details?: Array<{ key: string; type: string }> };
}

function letturaDegliAssegnati(): Chiamata[] {
  const l = letture.find((c) =>
    c.some((x) => x.metodo === 'eq' && x.argomenti[0] === 'delivery_status' && x.argomenti[1] === 'ASSIGNED'),
  );
  expect(l, 'il giro non legge più gli ordini ASSIGNED').toBeTruthy();
  return l as Chiamata[];
}

const salvato = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  letture.length = 0;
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

describe('DELIVERY_STALLED: gli assegnati fermi da giorni non tengono il posto a quello fermo da poco', () => {
  it('con dodici assegnati vecchi e uno fermo da 40 minuti, quello nuovo suona', async () => {
    const vecchi = Array.from({ length: 12 }, (_, i) =>
      assegnato(`c${String(i).padStart(7, '0')}-aaaa-4aaa-8aaa-000000000000`, 3 * 24 * 60 + i),
    );
    const nuovo = 'd1000001-aaaa-4aaa-8aaa-000000000001';
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [...vecchi, assegnato(nuovo, 40)] });

    const corpo = await giro();
    const chiavi = (corpo.details ?? []).map((d) => d.key);
    expect(chiavi, 'dodici assegnati vecchi riempiono il tetto e il nuovo fermo non suona').toContain(`DELIVERY_STALLED|${nuovo}`);
  });

  it('la lettura degli ASSIGNED ha un ordine, scritto prima del tetto di dieci', async () => {
    riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [] });
    await giro();
    const catena = letturaDegliAssegnati();
    const iOrdine = catena.findIndex((x) => x.metodo === 'order');
    const iTetto = catena.findIndex((x) => x.metodo === 'limit');
    expect(iTetto, 'la lettura degli ASSIGNED non ha più il tetto').toBeGreaterThanOrEqual(0);
    expect(iOrdine, 'la lettura degli ASSIGNED non ha un ordine: dieci righe qualsiasi').toBeGreaterThanOrEqual(0);
    expect(iOrdine).toBeLessThan(iTetto);
    expect(catena[iOrdine].argomenti[0]).toBe('ready_at');
    expect(catena[iOrdine].argomenti[1]).toMatchObject({ ascending: false });
    // Il filtro dei 30 minuti resta (oggi su ready_at: l'ora della presa nella tabella non c'è).
    const filtro = catena.find((x) => x.metodo === 'lt');
    expect(filtro?.argomenti[0]).toBe('ready_at');
    expect(filtro?.argomenti[1]).toBe(minutiFa(30));
  });
});
