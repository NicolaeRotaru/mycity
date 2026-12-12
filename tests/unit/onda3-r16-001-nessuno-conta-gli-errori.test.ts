import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * R16-001 (onda 3) — «Il giorno del lancio un errore del sito non lo vede nessuno: il registratore degli
 * errori è spento e l'unico allarme dipende dalla chiave che manca.»
 *
 * Col registratore (Sentry) spento per scelta, l'unico che vede gli errori del server è il conto
 * dell'allarme ERRORI_DEL_SITO (lib/logger.ts → operational-alerts), che vive in Upstash. Senza le due
 * variabili di Upstash non si conta niente: eppure il semaforo (/api/health) diceva «gli errori del
 * server li conta il sorvegliante», e l'avviso quotidiano del sorvegliante non distingueva i due casi.
 * Adesso tutti e due dicono quando nessuno conta gli errori, e il semaforo lo dice solo a chi ha il
 * segreto (quali chiavi mancano non si dice al mondo).
 *
 * Il finto database applica davvero i filtri (vedi _onda3-r16-finto-sorvegliante.ts).
 */

vi.mock('@/lib/api/middleware', () => ({ withCronAuth: (g: (r: unknown) => unknown) => (r: unknown) => g(r) }));
vi.mock('@/lib/supabase/server', async () => {
  const { fintoSupabase } = await import('./_onda3-r16-finto-sorvegliante');
  return { getAdminSupabase: () => fintoSupabase() };
});
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'finta' })) }));
vi.mock('@/lib/logger', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/logger')>()), logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { GET as salute } from '@/app/api/health/route';
import { POST as sorvegliante } from '@/app/api/cron/operational-alerts/route';
import { riempi } from './_onda3-r16-finto-sorvegliante';

const VARIABILI = ['NEXT_PUBLIC_SENTRY_DSN', 'SENTRY_DSN', 'VERCEL_ENV', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];
const salvato = { ...process.env };

function conUpstash() {
  process.env.UPSTASH_REDIS_REST_URL = 'https://upstash-finto.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'gettone-finto';
}

beforeEach(() => {
  for (const v of VARIABILI) delete process.env[v];
  process.env.SUPPORT_EMAIL = 'allarmi@mycity.test';
  process.env.NEXT_PUBLIC_APP_URL = 'https://mycity.test';
  process.env.LAVORI_A_ORARIO = 'accesi';
  riempi({ profiles: [{ id: 'admin-1', role: 'admin' }], orders: [], categories: [{ id: 'cat-1' }] });
});
afterEach(() => {
  process.env = { ...salvato };
  vi.unstubAllEnvs();
});

async function dettaglioDelRegistratore(): Promise<string> {
  const res = await salute(new Request('https://mycity.test/api/health'));
  const corpo = (await res.json()) as { checks?: Record<string, { error?: string }> };
  return String(corpo.checks?.registratore?.error ?? '');
}

async function avvisoDelRegistratore(): Promise<string> {
  process.env.VERCEL_ENV = 'production';
  const res = await sorvegliante({ url: 'http://localhost/api/cron/operational-alerts', headers: new Headers() } as unknown as NextRequest);
  const corpo = (await res.json()) as { details?: Array<{ type: string; detail: string }> };
  return String((corpo.details ?? []).find((d) => d.type === 'REGISTRATORE_ERRORI_SPENTO')?.detail ?? '');
}

describe('R16-001 · il semaforo non rassicura quando nessuno conta gli errori', () => {
  it('Sentry spento e Upstash mancante: dice che nessuno conta gli errori, e quale chiave manca', async () => {
    const dettaglio = await dettaglioDelRegistratore();
    expect(dettaglio, 'il semaforo dice «li conta il sorvegliante» anche senza il conto').not.toMatch(/li conta il sorvegliante/);
    expect(dettaglio).toMatch(/nessuno conta gli errori del server/);
    expect(dettaglio).toMatch(/UPSTASH_REDIS_REST_URL/);
    expect(dettaglio).toMatch(/NEXT_PUBLIC_SENTRY_DSN/);
  });

  it('mezza coppia di Upstash non conta: il logger vuole tutte e due', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash-finto.test';
    process.env.UPSTASH_REDIS_REST_TOKEN = '   ';
    expect(await dettaglioDelRegistratore()).toMatch(/nessuno conta gli errori del server/);
  });

  it('con Upstash il conto c è: resta la frase di prima, con l allarme ERRORI_DEL_SITO', async () => {
    conUpstash();
    const dettaglio = await dettaglioDelRegistratore();
    expect(dettaglio).toMatch(/li conta il sorvegliante/);
    expect(dettaglio).not.toMatch(/nessuno conta/);
  });

  it('al monitor senza segreto, in produzione, non si dice quale chiave manca', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    process.env.CRON_SECRET = 'segreto-finto';
    const res = await salute(new Request('https://mycity.test/api/health'));
    expect(JSON.stringify(await res.json())).not.toMatch(/UPSTASH|nessuno conta/);
  });
});

describe('R16-001 · l avviso quotidiano del sorvegliante dice quale dei due casi è', () => {
  it('Sentry spento e Upstash mancante: «nessuno conta gli errori del server», con le due cure', async () => {
    const avviso = await avvisoDelRegistratore();
    expect(avviso, 'l avviso non distingue il caso in cui nessuno conta gli errori').toMatch(/nessuno conta gli errori del server/);
    expect(avviso).toMatch(/ERRORI_DEL_SITO non può suonare/);
    expect(avviso).toMatch(/UPSTASH_REDIS_REST_URL/);
    expect(avviso).toMatch(/NEXT_PUBLIC_SENTRY_DSN/);
  });

  it('con Upstash: dice che gli errori li conta il sorvegliante, non che non li vede nessuno', async () => {
    conUpstash();
    const avviso = await avvisoDelRegistratore();
    expect(avviso).toMatch(/ERRORI_DEL_SITO/);
    expect(avviso).not.toMatch(/non lo vede nessuno|nessuno conta/);
    expect(avviso).toMatch(/NEXT_PUBLIC_SENTRY_DSN/);
  });
});
