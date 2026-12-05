import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * 5/12/2026 — «Scrivi la scheda dalla foto» pronta da accendere (Nicola: «Preparala, interruttore tuo»).
 *
 * Ogni prova qui sotto diventa rossa se la correzione manca:
 *  1. l'interruttore suo: con la sola scheda accesa passa solo la foto, il resto resta fermo;
 *     con tutto spento la rotta risponde 503 prima di qualunque chiamata;
 *  2. il tetto del negozio per la giornata: un negozio finito non ferma gli altri, e un valore
 *     rotto nella variabile non toglie il tetto;
 *  3. il rifiuto del modello: diventa un errore suo, con il costo comunque contato;
 *  4. il modello della foto: claude-haiku-5-5, con la sua riga prezzi, e le rotte lo usano
 *     insieme allo strumento, al negozio e a uno spazio di risposta che basta alle etichette.
 */

const stato = vi.hoisted(() => ({ aiNegozi: false, scheda: false }));

vi.mock('@/lib/funzioni-al-lancio', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/funzioni-al-lancio')>();
  return {
    ...actual,
    get AI_NEGOZI_ACCESA() { return stato.aiNegozi; },
    get SCHEDA_DALLA_FOTO_ACCESA() { return stato.scheda; },
  };
});

vi.mock('@/lib/scheda-dalla-foto', () => ({
  get SCHEDA_DALLA_FOTO_ATTIVA() { return stato.scheda || stato.aiNegozi; },
  STRUMENTO_SCHEDA_DALLA_FOTO: 'scheda-dalla-foto',
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), spesa: vi.fn() },
}));

vi.mock('@/lib/ai/tettoSpesa', () => ({
  aggiungiSpesaCents: vi.fn(async () => undefined),
  prenotaSpesaNelContoCondiviso: vi.fn(),
  spesaDiOggiCents: vi.fn(async () => 0),
  statoContoCondiviso: vi.fn(() => ({ condiviso: true })),
  ultimaSpesaNotaCents: vi.fn(() => 0),
}));

const createMock = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: (...a: unknown[]) => createMock(...a) };
  },
}));

import { getAnthropic, __resetAnthropicClient, AiConfigError, MODELS, PRICE_PER_MTOK, estimateCostEur } from '@/lib/ai/client';
import {
  runMessage,
  mapAiError,
  AiRifiutoError,
  AiCallError,
  controllaTettoNegozio,
  tettoNegozioGiornoMicro,
  __azzeraContoNegozi,
} from '@/lib/ai/run';
import { aggiungiSpesaCents } from '@/lib/ai/tettoSpesa';

function rispostaCon(stop_reason: string, content: unknown[] = []) {
  return {
    content,
    stop_reason,
    usage: { input_tokens: 2000, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  };
}

beforeEach(() => {
  stato.aiNegozi = false;
  stato.scheda = false;
  __resetAnthropicClient();
  __azzeraContoNegozi();
  createMock.mockReset();
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
  vi.stubEnv('AI_GLOBAL_DAILY_BUDGET_EUR', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('1 · l interruttore della scheda dalla foto', () => {
  it('con la sola scheda accesa passa la foto e NON gli altri strumenti', () => {
    stato.scheda = true;
    expect(() => getAnthropic('scheda-dalla-foto')).not.toThrow();
    __resetAnthropicClient();
    expect(() => getAnthropic()).toThrow(AiConfigError);
  });

  it('con tutto spento anche la foto resta ferma, chiave o no', () => {
    expect(() => getAnthropic('scheda-dalla-foto')).toThrow(AiConfigError);
  });

  it('un client gia costruito per la foto non apre la porta agli altri strumenti', () => {
    stato.scheda = true;
    getAnthropic('scheda-dalla-foto');
    expect(() => getAnthropic()).toThrow(AiConfigError);
  });

  it('con tutti gli strumenti accesi la foto passa anche senza il suo interruttore (come prima)', () => {
    stato.aiNegozi = true;
    expect(() => getAnthropic('scheda-dalla-foto')).not.toThrow();
  });

  it('runMessage passa lo strumento al client: la rotta della foto arriva al modello', async () => {
    stato.scheda = true;
    createMock.mockResolvedValue(rispostaCon('tool_use', [{ type: 'tool_use', id: 't', name: 'x', input: { ok: 1 } }]));
    const r = await runMessage({ feature: 'prova', model: MODELS.scheda, max_tokens: 100, messages: [{ role: 'user', content: 'x' }], strumento: 'scheda-dalla-foto' });
    expect(r.toolInput).toEqual({ ok: 1 });
    await expect(
      runMessage({ feature: 'prova', model: MODELS.scheda, max_tokens: 100, messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toBeInstanceOf(AiConfigError);
  });
});

describe('2 · il tetto del negozio per la giornata', () => {
  it('predefinito 0,50 €; un valore rotto non toglie il tetto', () => {
    expect(tettoNegozioGiornoMicro(undefined)).toBe(500_000);
    expect(tettoNegozioGiornoMicro('0')).toBe(500_000);
    expect(tettoNegozioGiornoMicro('-3')).toBe(500_000);
    expect(tettoNegozioGiornoMicro('abc')).toBe(500_000);
    expect(tettoNegozioGiornoMicro('2')).toBe(2_000_000);
  });

  it('un negozio che ha finito si ferma, un altro negozio lo stesso giorno continua', async () => {
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.01');
    const giorno = new Date('2026-12-06T10:00:00Z');
    const a1 = await controllaTettoNegozio('f', 'negozio-a', 0.006, giorno);
    await a1.chiudi(0.006);
    await expect(controllaTettoNegozio('f', 'negozio-a', 0.006, giorno)).rejects.toMatchObject({ motivo: 'tetto_negozio' });
    await expect(controllaTettoNegozio('f', 'negozio-b', 0.006, giorno)).resolves.toBeTruthy();
  });

  it('la stima prenotata si corregge con la spesa vera: chi spende poco non resta bloccato', async () => {
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.01');
    const giorno = new Date('2026-12-06T10:00:00Z');
    for (let i = 0; i < 5; i++) {
      const p = await controllaTettoNegozio('f', 'negozio-c', 0.006, giorno);
      await p.chiudi(0.001);
    }
  });

  it('a mezzanotte di Piacenza il conto riparte', async () => {
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.01');
    const p = await controllaTettoNegozio('f', 'negozio-d', 0.009, new Date('2026-12-06T22:30:00Z'));
    await p.chiudi(0.009);
    // 23:30 a Piacenza è ancora il 6: fermo.
    await expect(controllaTettoNegozio('f', 'negozio-d', 0.009, new Date('2026-12-06T22:40:00Z'))).rejects.toBeInstanceOf(AiCallError);
    // 00:10 del 7 a Piacenza: riparte.
    await expect(controllaTettoNegozio('f', 'negozio-d', 0.009, new Date('2026-12-06T23:10:00Z'))).resolves.toBeTruthy();
  });

  it('runMessage con negozioId non chiama il modello quando il negozio ha finito, e lo dice', async () => {
    stato.scheda = true;
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.000001');
    createMock.mockResolvedValue(rispostaCon('end_turn', [{ type: 'text', text: 'ok' }]));
    const err = await runMessage({
      feature: 'vision-extract', model: MODELS.scheda, max_tokens: 3000, strumento: 'scheda-dalla-foto', negozioId: 'negozio-e',
      messages: [{ role: 'user', content: 'x'.repeat(4000) }],
    }).catch((e) => e);
    expect(err).toMatchObject({ motivo: 'tetto_negozio' });
    expect(createMock).not.toHaveBeenCalled();
    const res = mapAiError(err, 'vision-extract');
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toMatch(/il tuo negozio/);
  });
});

describe('3 · il rifiuto del modello', () => {
  it('stop_reason refusal diventa AiRifiutoError, il costo resta contato, il messaggio dice di cambiare foto', async () => {
    stato.scheda = true;
    createMock.mockResolvedValue(rispostaCon('refusal'));
    const err = await runMessage({
      feature: 'vision-extract', model: MODELS.scheda, max_tokens: 100, strumento: 'scheda-dalla-foto',
      messages: [{ role: 'user', content: 'x' }],
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AiRifiutoError);
    expect(aggiungiSpesaCents).toHaveBeenCalled();
    const res = mapAiError(err, 'vision-extract', { perLaFoto: true });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toMatch(/altra foto/);
  });
});

describe('4 · il modello della foto', () => {
  it('claude-haiku-5-5 con la sua riga prezzi: 0,10 $ e 0,50 $ per milione di token', () => {
    expect(MODELS.scheda).toBe('claude-haiku-5-5');
    expect(PRICE_PER_MTOK['claude-haiku-5-5']).toEqual({ input: 0.1, output: 0.5 });
    const eur = estimateCostEur('claude-haiku-5-5', { inputTokens: 1_000_000, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 });
    expect(eur).toBeCloseTo(0.092, 6);
  });

  it('gli altri strumenti restano sul modello di prima', () => {
    expect(MODELS.vision).not.toBe('claude-haiku-5-5');
  });

  it('il pensiero si chiede basso quando la rotta lo dichiara (output_config.effort)', async () => {
    stato.scheda = true;
    createMock.mockResolvedValue(rispostaCon('end_turn', [{ type: 'text', text: 'ok' }]));
    await runMessage({ feature: 'f', model: MODELS.scheda, max_tokens: 100, strumento: 'scheda-dalla-foto', effort: 'low', messages: [{ role: 'user', content: 'x' }] });
    expect(createMock.mock.calls[0][0]).toMatchObject({ output_config: { effort: 'low' } });
  });
});

describe('5 · la stima che prenota il tetto conta le ricerche sul web', () => {
  it('tre ricerche dichiarate pesano nella stima (circa 2,8 centesimi in piu)', async () => {
    const { stimaCostoChiamataCents } = await import('@/lib/ai/run');
    const base = { model: MODELS.scheda, max_tokens: 100, messages: [{ role: 'user' as const, content: 'x' }] };
    const senza = stimaCostoChiamataCents(base);
    const con = stimaCostoChiamataCents({ ...base, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] as never });
    expect(con - senza).toBeGreaterThanOrEqual(2);
  });
});

/** Un Upstash finto: INCRBY, DECRBY, EXPIRE, MGET sulla pipeline REST. */
function upstashFinto(opzioni: { erroreSu?: string } = {}) {
  const db = new Map<string, number>();
  const fetchFinto = vi.fn(async (_url: string, init: { body: string }) => {
    const comandi = JSON.parse(init.body) as string[][];
    const out = comandi.map(([cmd, k, v]) => {
      if (opzioni.erroreSu && cmd === opzioni.erroreSu) return { error: 'ERR finto' };
      if (cmd === 'INCRBY') { db.set(k, (db.get(k) ?? 0) + Number(v)); return { result: db.get(k) }; }
      if (cmd === 'DECRBY') { db.set(k, (db.get(k) ?? 0) - Number(v)); return { result: db.get(k) }; }
      if (cmd === 'EXPIRE') return { result: 1 };
      if (cmd === 'MGET') return { result: comandi[0].slice(1).map((x) => db.get(x) ?? null) };
      return { result: null };
    });
    return new Response(JSON.stringify(out), { status: 200 });
  });
  vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.finto');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 't');
  vi.stubGlobal('fetch', fetchFinto);
  const contoNegozio = (id: string) => [...db.entries()].find(([k]) => k.startsWith(`ai:negozio:${id}:`))?.[1] ?? 0;
  return { db, contoNegozio };
}

describe('6 · il tetto del negozio nel conto condiviso (Upstash, come in produzione)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('la spesa vera sostituisce la stima nel conto (chiudi)', async () => {
    const r = upstashFinto();
    const p = await controllaTettoNegozio('f', 'n1', 0.006);
    expect(r.contoNegozio('n1')).toBe(6000);
    await p.chiudi(0.000322);
    expect(r.contoNegozio('n1')).toBe(322);
  });

  it('oltre il tetto la prenotazione si restituisce (DECRBY) e il conto resta quello di prima', async () => {
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.01');
    const r = upstashFinto();
    const p = await controllaTettoNegozio('f', 'n2', 0.008);
    await p.chiudi(0.008);
    await expect(controllaTettoNegozio('f', 'n2', 0.008)).rejects.toMatchObject({ motivo: 'tetto_negozio' });
    expect(r.contoNegozio('n2')).toBe(8000);
  });

  it('dieci chiamate insieme contro un tetto da tre: ne passano tre', async () => {
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.03');
    upstashFinto();
    const esiti = await Promise.allSettled(Array.from({ length: 10 }, () => controllaTettoNegozio('f', 'n3', 0.01)));
    expect(esiti.filter((e) => e.status === 'fulfilled')).toHaveLength(3);
  });

  it('un errore sulla scadenza non lascia la prenotazione appesa', async () => {
    const r = upstashFinto({ erroreSu: 'EXPIRE' });
    const p = await controllaTettoNegozio('f', 'n4', 0.006);
    await p.chiudi(0.001);
    expect(r.contoNegozio('n4')).toBe(1000);
  });

  it('un rifiuto del modello si paga e finisce nel conto del negozio', async () => {
    stato.scheda = true;
    const r = upstashFinto();
    createMock.mockResolvedValue(rispostaCon('refusal'));
    await runMessage({ feature: 'f', model: MODELS.scheda, max_tokens: 100, strumento: 'scheda-dalla-foto', negozioId: 'n5', messages: [{ role: 'user', content: 'x' }] }).catch(() => undefined);
    const vera = estimateCostEur('claude-haiku-5-5', { inputTokens: 2000, outputTokens: 300, cacheWriteTokens: 0, cacheReadTokens: 0 });
    expect(r.contoNegozio('n5')).toBe(Math.ceil(vera * 1_000_000));
  });

  it('se il tetto del sito ferma la chiamata, la prenotazione del negozio torna indietro', async () => {
    stato.scheda = true;
    const r = upstashFinto();
    vi.stubEnv('AI_GLOBAL_DAILY_BUDGET_EUR', '1');
    const { prenotaSpesaNelContoCondiviso } = await import('@/lib/ai/tettoSpesa');
    vi.mocked(prenotaSpesaNelContoCondiviso).mockResolvedValue({ esito: 'tetto' } as never);
    await expect(
      runMessage({ feature: 'f', model: MODELS.scheda, max_tokens: 100, strumento: 'scheda-dalla-foto', negozioId: 'n6', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ motivo: 'tetto_spesa' });
    expect(createMock).not.toHaveBeenCalled();
    expect(r.contoNegozio('n6')).toBe(0);
  });

  it('un negozio senza nome non salta il tetto', async () => {
    stato.scheda = true;
    createMock.mockResolvedValue(rispostaCon('end_turn', [{ type: 'text', text: 'ok' }]));
    await expect(
      runMessage({ feature: 'f', model: MODELS.scheda, max_tokens: 100, strumento: 'scheda-dalla-foto', negozioId: '', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ motivo: 'tetto_negozio' });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('una stima che non e un numero prenota il tetto intero', async () => {
    vi.stubEnv('AI_TETTO_NEGOZIO_GIORNO_EUR', '0.01');
    const r = upstashFinto();
    await controllaTettoNegozio('f', 'n7', Number.NaN);
    expect(r.contoNegozio('n7')).toBe(10_000);
  });
});

describe('7 · sulla scheda dalla foto gli errori non dicono «AI»', () => {
  it('nessun messaggio della foto contiene la parola AI; le altre rotte restano come prima', async () => {
    const errori: unknown[] = [
      new AiCallError('f', 401), new AiCallError('f', 503), new AiCallError('f', 404), new AiCallError('f', 500),
      AiCallError.perTettoSpesa('f'), AiCallError.perSpesaSconosciuta('f'), AiCallError.perTettoNegozio('f'), new AiRifiutoError('f'),
    ];
    for (const e of errori) {
      const testo = JSON.stringify(await mapAiError(e, 'vision-extract', { perLaFoto: true }).json());
      expect(testo, testo).not.toMatch(/\bAI\b|intelligenza artificiale/i);
    }
    expect(JSON.stringify(await mapAiError(new AiCallError('f', 500), 'altro').json())).toMatch(/AI/);
  });
});
