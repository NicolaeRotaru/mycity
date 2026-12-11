/**
 * R04-009 — Il sorvegliante (operational-alerts) legge il contatore degli errori col nome che gli dà il logger,
 * qualunque sia. Qui il nome del logger cambia (`chiaveErroriDellOra` finto: «nome-nuovo:<ora>»): se il sorvegliante
 * tenesse una sua copia del nome, leggerebbe il contatore vecchio e l'allarme tacerebbe. Un Upstash finto in memoria,
 * la rotta vera, l'ora finta.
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
vi.mock('@/lib/logger', async (o) => ({
  ...(await o<typeof import('@/lib/logger')>()),
  chiaveErroriDellOra: (ms: number) => `nome-nuovo:${new Date(ms).toISOString().slice(0, 13)}`,
}));

import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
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

async function erroriDelSito() {
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  const details = ((await res.json()) as { details?: Array<{ type: string; detail: string }> }).details ?? [];
  return details.find((d) => d.type === 'ERRORI_DEL_SITO')?.detail ?? '';
}

beforeEach(() => {
  for (const v of ['NEXT_PUBLIC_SENTRY_DSN', 'SENTRY_DSN']) delete process.env[v];
  process.env.VERCEL_ENV = 'production';
  process.env.UPSTASH_REDIS_REST_URL = UPSTASH;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'gettone-finto';
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
  store.clear();
  riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [], categories: [{ id: 'cat-1' }] });
  vi.stubGlobal('fetch', vi.fn(fetchFinto));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T09:15:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
  vi.unstubAllGlobals();
});

describe('R04-009 il sorvegliante legge il contatore col nome del logger, qualunque sia', () => {
  it('il logger chiama il contatore «nome-nuovo»: un errore contato lì fa suonare ERRORI_DEL_SITO', async () => {
    store.set('nome-nuovo:2026-12-07T09', 1);
    expect(await erroriDelSito(), 'il sorvegliante legge una sua copia del nome: l\'allarme tace').toMatch(/1 errore/);
  });

  it('controprova: il nome vecchio scritto a mano non conta più, se il logger ne usa un altro', async () => {
    store.set('mc:errori-del-sito:production:2026-12-07T09', 1);
    expect(await erroriDelSito()).not.toMatch(/1 errore/);
  });
});
