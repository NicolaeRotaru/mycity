/**
 * R04-009 — Il contatore degli errori ha un nome solo: quello che il logger scrive è quello che il sorvegliante
 * (operational-alerts) legge. Un Upstash finto in memoria, il logger vero e la rotta vera: un errore del server
 * contato dal logger fa suonare ERRORI_DEL_SITO, in qualunque ambiente e a qualunque ora, anche a cavallo di
 * due ore. Se i due nomi divergono, l'allarme tace: è quello che questa prova guarda.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase } = await import('./_onda3-r16-finto-sorvegliante');
  return { getAdminSupabase: () => fintoSupabase() };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/analytics/sentry', () => ({ captureError: vi.fn() }));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { logger } from '@/lib/logger';
import { riempi } from './_onda3-r16-finto-sorvegliante';

const UPSTASH = 'https://upstash-finto.test';
const salvato = { ...process.env };
/** Il magazzino dell'Upstash finto: chiave → numero. Scrive INCR/INCRBY, legge GET, come il vero. */
const store = new Map<string, number>();

function fetchFinto(url: string | URL, init?: RequestInit): Promise<Response> {
  if (!String(url).startsWith(UPSTASH)) return Promise.reject(new Error(`rete vera chiesta: ${String(url)}`));
  const comandi = JSON.parse(String(init?.body)) as unknown[][];
  const risposte = comandi.map(([cmd, chiave, quanti]) => {
    const k = String(chiave);
    if (cmd === 'INCR') store.set(k, (store.get(k) ?? 0) + 1);
    if (cmd === 'INCRBY') store.set(k, (store.get(k) ?? 0) + Number(quanti));
    return { result: cmd === 'GET' ? (store.has(k) ? String(store.get(k)) : null) : 'OK' };
  });
  return Promise.resolve(new Response(JSON.stringify(risposte), { status: 200 }));
}

async function allarmi() {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  return ((await res.json()) as { details?: Array<{ type: string; detail: string }> }).details ?? [];
}
const finche = async (condizione: () => boolean) => { for (let i = 0; i < 50 && !condizione(); i++) await Promise.resolve(); };

beforeEach(() => {
  for (const v of ['NEXT_PUBLIC_SENTRY_DSN', 'SENTRY_DSN', 'VERCEL_ENV']) delete process.env[v];
  process.env.UPSTASH_REDIS_REST_URL = UPSTASH;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'gettone-finto';
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
  store.clear();
  riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [], categories: [{ id: 'cat-1' }] });
  vi.stubGlobal('fetch', vi.fn(fetchFinto));
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
  vi.unstubAllGlobals();
});

describe('R04-009 il nome che il logger scrive è quello che il sorvegliante legge', () => {
  for (const [ambiente, quando] of [
    ['production', '2026-12-07T09:15:00Z'],
    ['preview', '2026-12-07T09:15:00Z'],
    ['production', '2026-12-07T23:59:30Z'],
  ] as const) {
    it(`${ambiente} alle ${quando}: un errore contato dal logger fa suonare ERRORI_DEL_SITO`, async () => {
      process.env.VERCEL_ENV = ambiente;
      vi.setSystemTime(new Date(quando));
      logger.error('[prova] qualcosa è andato storto');
      await finche(() => store.size > 0);
      expect(store.size, 'il logger non ha contato niente').toBe(1);
      const dettaglio = (await allarmi()).find((d) => d.type === 'ERRORI_DEL_SITO')?.detail ?? '';
      expect(dettaglio, 'il sorvegliante non ha trovato il conto del logger: l\'allarme tace').toMatch(/1 errore/);
    });
  }

  it('controprova: senza errori contati l\'allarme non suona', async () => {
    process.env.VERCEL_ENV = 'production';
    vi.setSystemTime(new Date('2026-12-07T09:15:00Z'));
    expect((await allarmi()).some((d) => d.type === 'ERRORI_DEL_SITO')).toBe(false);
  });
});
