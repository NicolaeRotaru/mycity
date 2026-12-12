import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nuovoDb, supabaseFinto } from './agenzia/_supabase-finto';

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: log }));

const { elencoSchede } = await import('@/lib/agenti/n8n');
const { leggiMappa } = await import('@/lib/agenti/clienti');

/**
 * Con n8n giu l'elenco delle schede era vuoto, uguale a «non ne hai»; con le email degli agenti
 * non lette l'admin leggeva «un agente». Adesso il guasto si dice e resta nel registro.
 */
describe('le schede dell agente: il guasto resta nel registro', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('N8N_SCHEDA_SEGRETO', 'x'.repeat(32));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('n8n non risponde: l elenco e vuoto ma il registro lo sa', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('boom'); });
    expect(await elencoSchede('a@x.it')).toEqual([]);
    expect(log.warn).toHaveBeenCalled();
  });

  it('n8n risponde 500: il registro lo sa', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 500 }));
    expect(await elencoSchede('a@x.it')).toEqual([]);
    expect(log.warn).toHaveBeenCalled();
  });

  it('n8n risponde con un elenco vuoto: niente nel registro', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ schede: [] }), { status: 200 }));
    expect(await elencoSchede('a@x.it')).toEqual([]);
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('la mappa dell admin: email degli agenti non lette', () => {
  const riga = { osm: 'node/1', nome: 'Forno Uno', tipo: 'panetteria', lat: 45.05, lon: 9.69, distanza_m: 300, punteggio: 80, in_fila: true, prenotata_da: 'u-1', stato: 'preso' };
  const leggi = (agentiMancanti: boolean) => {
    const db = nuovoDb();
    if (agentiMancanti) db.tabelleMancanti.push('agenti');
    db.tabelle.clienti_da_visitare = [riga];
    db.tabelle.agenti = [{ user_id: 'u-1', email: 'agente@x.it' }];
    db.tabelle.profiles = [];
    db.tabelle.attivita_archiviate = [];
    db.tabelle.abbonamenti_servizi = [];
    return leggiMappa(supabaseFinto(db) as never, { id: 'admin-1', admin: true });
  };
  beforeEach(() => vi.clearAllMocks());

  it('se la lettura cade, l avviso lo dice e il registro lo sa', async () => {
    const r = await leggi(true);
    expect(r.avviso ?? '').toMatch(/email degli agenti/);
    expect(log.warn).toHaveBeenCalled();
  });

  it('se la lettura va bene, nessun avviso', async () => {
    const r = await leggi(false);
    expect(r.avviso ?? '').not.toMatch(/email degli agenti/);
    expect(log.warn).not.toHaveBeenCalled();
  });
});
