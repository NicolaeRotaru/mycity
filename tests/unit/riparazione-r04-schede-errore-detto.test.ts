import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: log }));

const { leggiElencoSchede } = await import('@/lib/agenti/n8n');

/** L'elenco delle schede dice il perché quando non si è letto: «nessuna» (errore null) non è «non so». */
describe('le schede dell agente: guasto e «nessuna» non sono la stessa cosa', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('N8N_SCHEDA_SEGRETO', 'x'.repeat(32));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('n8n risponde con un elenco vuoto: nessuna scheda, nessun errore', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ schede: [] }), { status: 200 }));
    expect(await leggiElencoSchede('a@x.it')).toEqual({ dati: [], errore: null });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('n8n non risponde: errore detto e nel registro', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('boom'); });
    const r = await leggiElencoSchede('a@x.it');
    expect(r.dati).toEqual([]);
    expect(r.errore).toMatch(/non risponde/);
    expect(log.warn).toHaveBeenCalled();
  });

  it('n8n risponde 500: errore detto', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }));
    const r = await leggiElencoSchede('a@x.it');
    expect(r.errore).toMatch(/500/);
    expect(log.warn).toHaveBeenCalled();
  });

  it('le schede lette arrivano', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ schede: [{ lavoro: 'l1', nome: 'Forno', stato: 'pronta', iniziato: 5 }] }), { status: 200 }));
    const r = await leggiElencoSchede('a@x.it');
    expect(r.errore).toBeNull();
    expect(r.dati).toHaveLength(1);
  });
});

