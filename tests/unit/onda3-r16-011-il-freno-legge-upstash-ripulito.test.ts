/**
 * R16-011 (onda 3) — «Il freno contro chi prova mille password vale per ogni copia del sito, perché
 * manca il contatore condiviso.»
 *
 * La cura vera sono le due variabili di Upstash su Vercel (Production), e quella la fa Nicola. Qui la
 * parte del codice: lib/rate-limit.ts leggeva UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN così
 * com'erano. Con un «a capo» incollato in fondo (il caso già visto col segreto dei lavori, R23-009)
 * l'indirizzo diventava `…\n/pipeline` e il gettone un'intestazione che fetch rifiuta: ogni tentativo
 * finiva nel contatore in memoria della singola copia, mentre il semaforo (/api/health, che ripulisce)
 * diceva che Upstash c'era. Il fetch finto qui sotto si comporta come quello vero: rifiuta indirizzi e
 * intestazioni con spazi o «a capo».
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const salvato = { ...process.env };
const chiamate: Array<{ url: string; autorizzazione: string }> = [];

async function carica() {
  vi.resetModules();
  return import('@/lib/rate-limit');
}

/** Un Upstash finto e severo come fetch: un «a capo» nell'indirizzo o nel gettone fa fallire la chiamata. */
function upstashFinto() {
  const conti = new Map<string, number>();
  return vi.fn(async (url: string, init?: RequestInit) => {
    const autorizzazione = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? '');
    if (/\s/.test(url) || /[\r\n]/.test(autorizzazione) || /\/\/pipeline$/.test(url)) {
      throw new TypeError('Failed to parse URL or invalid header value');
    }
    chiamate.push({ url, autorizzazione });
    const comandi = JSON.parse(String(init?.body)) as string[][];
    const risultati = comandi.map(([cmd, chiave]) => {
      if (cmd === 'INCR') {
        const n = (conti.get(chiave) ?? 0) + 1;
        conti.set(chiave, n);
        return { result: n };
      }
      if (cmd === 'EXPIRE') return { result: 1 };
      if (cmd === 'PTTL') return { result: 30_000 };
      return { error: `comando inatteso ${cmd}` };
    });
    return { ok: true, status: 200, json: async () => risultati } as unknown as Response;
  });
}

beforeEach(() => {
  chiamate.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  process.env = { ...salvato };
});

describe('R16-011 — il freno usa Upstash anche con un «a capo» incollato in fondo alle variabili', () => {
  it('indirizzo e gettone con «a capo» e spazi: il conto lo tiene Upstash, non la copia', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash-finto.test\n';
    process.env.UPSTASH_REDIS_REST_TOKEN = ' gettone-finto\n';
    vi.stubGlobal('fetch', upstashFinto());
    const { rateLimitAsync, ripieghiDelFrenoDiRete } = await carica();

    const esito = await rateLimitAsync({ key: 'signin:1.2.3.4', max: 5, windowMs: 60_000 });
    expect(esito.allowed).toBe(true);
    expect(ripieghiDelFrenoDiRete(), 'ogni tentativo finisce nel contatore in memoria della copia').toBe(0);
    expect(chiamate).toEqual([{ url: 'https://upstash-finto.test/pipeline', autorizzazione: 'Bearer gettone-finto' }]);
  });

  it('il conto è quello condiviso: una seconda copia del sito vede i tentativi della prima', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://upstash-finto.test/\n';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'gettone-finto\r\n';
    vi.stubGlobal('fetch', upstashFinto());
    const opzioni = { key: 'signin:5.6.7.8', max: 2, windowMs: 60_000 };
    const primaCopia = await carica();
    await primaCopia.rateLimitAsync(opzioni);
    await primaCopia.rateLimitAsync(opzioni);
    // Una copia nuova (modulo ricaricato): col contatore in memoria ripartirebbe da zero.
    const secondaCopia = await carica();
    const terzo = await secondaCopia.rateLimitAsync(opzioni);
    expect(terzo.allowed, 'il terzo tentativo passa perché ogni copia conta per conto suo').toBe(false);
  });

  it('una variabile di soli spazi vale come assente: niente chiamate a vuoto', async () => {
    process.env.UPSTASH_REDIS_REST_URL = '   ';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'gettone-finto';
    const finto = upstashFinto();
    vi.stubGlobal('fetch', finto);
    const { rateLimitAsync } = await carica();
    expect((await rateLimitAsync({ key: 'signin:9.9.9.9', max: 5, windowMs: 60_000 })).allowed).toBe(true);
    expect(finto).not.toHaveBeenCalled();
  });
});
