import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R04 — Una pagina o una rotta che va in errore entra nel conto degli errori.
 *
 * Con Sentry spento l'unico sensore degli errori del server è il conto in Upstash che legge l'allarme
 * ERRORI_DEL_SITO, e lo faceva salire solo `logger.error`. Gli errori che una rotta o una pagina lancia
 * senza try Next li consegna a `onRequestError` (instrumentation.ts), che li passava solo a Sentry:
 * senza DSN non succedeva niente e il conto restava a zero. Qui l'aggancio vero, un Upstash finto in
 * memoria e Sentry finto.
 */

const finti = vi.hoisted(() => ({ captureRequestError: vi.fn(), captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/nextjs', () => finti);
vi.mock('@/lib/analytics/sentry', () => ({ captureError: vi.fn() }));

import { onRequestError } from '@/instrumentation';

const UPSTASH = 'https://upstash-finto.test';
const salvato = { ...process.env };
const redis = new Map<string, number>();
const corpiUpstash: string[] = [];

function fetchFinto(url: string | URL, init?: RequestInit): Promise<Response> {
  const indirizzo = String(url);
  if (!indirizzo.startsWith(UPSTASH)) return Promise.reject(new Error(`rete vera chiesta: ${indirizzo}`));
  corpiUpstash.push(String(init?.body));
  const comandi = JSON.parse(String(init?.body)) as unknown[][];
  for (const [cmd, chiave, quanti] of comandi) {
    const k = String(chiave);
    if (cmd === 'INCR') redis.set(k, (redis.get(k) ?? 0) + 1);
    if (cmd === 'INCRBY') redis.set(k, (redis.get(k) ?? 0) + Number(quanti));
  }
  return Promise.resolve(new Response('[]', { status: 200 }));
}

const richiesta = { path: '/api/negozi/pane-quotidiano', method: 'GET', headers: {} };
const contesto = { routerKind: 'App Router', routePath: '/api/negozi/[slug]', routeType: 'route' } as const;
type Argomenti = Parameters<typeof onRequestError>;
const lancia = (messaggio: string) =>
  onRequestError(new Error(messaggio), richiesta as unknown as Argomenti[1], contesto as unknown as Argomenti[2]);
const finche = async (condizione: () => boolean) => { for (let i = 0; i < 50 && !condizione(); i++) await Promise.resolve(); };
const totale = () => [...redis.values()].reduce((a, b) => a + b, 0);

beforeEach(() => {
  for (const v of ['NEXT_PUBLIC_SENTRY_DSN', 'SENTRY_DSN']) delete process.env[v];
  process.env.VERCEL_ENV = 'production';
  process.env.UPSTASH_REDIS_REST_URL = UPSTASH;
  process.env.UPSTASH_REDIS_REST_TOKEN = 'gettone-finto';
  redis.clear();
  corpiUpstash.length = 0;
  finti.captureRequestError.mockClear();
  vi.stubGlobal('fetch', vi.fn(fetchFinto));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T09:15:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...salvato };
  vi.unstubAllGlobals();
});

describe('R04 · un errore che nessuno ha catturato entra nel conto degli errori del sito', () => {
  it('con Sentry spento la rotta che lancia fa salire il conto letto da ERRORI_DEL_SITO', async () => {
    await lancia('Cannot read properties of undefined (reading prezzo)');
    await finche(() => totale() >= 1);
    expect(totale(), 'l errore non catturato non entra nel conto: l allarme ERRORI_DEL_SITO non suona').toBe(1);
    expect([...redis.keys()]).toEqual(['mc:errori-del-sito:production:2026-12-07T09']);
    expect(corpiUpstash.join(' '), 'nel conto è finito il testo dell errore').not.toMatch(/prezzo|negozi/);
  });

  it('Sentry riceve l errore come prima, con i suoi argomenti', async () => {
    await lancia('boom');
    expect(finti.captureRequestError).toHaveBeenCalledTimes(1);
    expect(finti.captureRequestError.mock.calls[0][1]).toEqual(richiesta);
  });

  it('senza Upstash non si va in rete e Sentry lo riceve lo stesso', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    await lancia('boom');
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
    expect(finti.captureRequestError).toHaveBeenCalledTimes(1);
  });
});
