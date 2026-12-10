import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, adminFinto, preparaDb, sitoBuono, type Riga } from './_sito-dal-pulsante-finto';

/**
 * IL SITO DAL PULSANTE, CON UN n8n VERO DAVANTI — 10/12/2026 (collaudo del pulsante «Genera il mio sito»).
 *
 * Qui n8n NON è finto: è un server HTTP locale vero, e il codice ci parla con la sua `fetch` e i suoi 8 secondi di
 * tempo massimo (lib/agenti/n8n.ts). Il database è la finta condivisa (_sito-dal-pulsante-finto.ts).
 *
 *  ① n8n lento (risponde dopo gli 8 secondi). Il collaudatore l'aveva misurato: tre pressioni, tre lavori veri arrivati
 *     a n8n, e il conto a zero, perché il tempo scaduto si leggeva come «non partito» e la corsa si rimetteva. Adesso:
 *     un lavoro solo, zero richieste di non contarla, il conto sale di 1, e l'esito del lavoro va online.
 *  ② n8n che dice di no (503) o che non si raggiunge (connessione rifiutata): la corsa si rimette e non conta, come prima.
 *  ③ 504 da chi sta davanti a n8n: come il tempo scaduto, il lavoro può essere arrivato. La corsa resta e conta.
 *  ④ il lavoro a orario dei siti (app/api/cron/siti-dei-clienti, ogni 10 minuti) porta online il sito pronto anche se
 *     il negozio non riapre la pagina; prima della 999zt il suo passo è spento e il lavoro resta verde. Parte dalla
 *     corsa più vecchia e si ferma quando il tempo è finito.
 *  ⑤ ricollaudo del 10/12: gli errori in cui n8n di sicuro non ha niente (reset durante il `connect`, connessione
 *     chiusa durante la stretta di mano TLS, certificato non valido) non contano; una risposta che cade a metà del
 *     corpo sì, perché la richiesta è arrivata.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, remaining: 99, retryAfterSec: 0, limit: 100 })),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('./_sito-dal-pulsante-finto');
  return {
    getAdminSupabase: () => adminFinto(stato),
    getCurrentUser: async () => (stato.utente ? { id: stato.utente } : null),
    getServerSupabase: async () => ({}),
  };
});
// Gli indirizzi nome.vercel.app del cron parlano con Vercel: qui non servono.
vi.mock('@/lib/agenzia/sito-finito/indirizzo-vercel', () => ({
  assegnaGliIndirizziMancanti: vi.fn(async () => ({ spento: 'manca la chiave SITI_VERCEL_TOKEN su Vercel', assegnati: [], senzaNome: [], daRiprovare: 0, chiaveRifiutata: false })),
}));

/** Il finto n8n: il flusso 14 (avvio) e il 14b (esito), su una porta vera. */
const n8n = {
  avvio: 'ok' as 'ok' | 'lento' | 'no' | '504' | '524' | 'meta',
  arrivati: [] as { lavoro: string; venditore: string }[],
  letti: [] as string[],
  rimandati: 0,
  esiti: {} as Record<string, unknown>,
};
let server: http.Server;
let porta = 0;
let portaChiusa = 0;
/** ⑤ Due server `net` che chiudono prima che parta la richiesta: uno con un reset, uno chiudendo e basta. */
let reset: net.Server;
let chiude: net.Server;
let portaReset = 0;
let portaChiude = 0;
const prese = new Set<net.Socket>();

beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.on('error', () => undefined);
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/rimando') {
      res.writeHead(302, { location: `http://127.0.0.1:${porta}/dopo-il-rimando` });
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/dopo-il-rimando') {
      n8n.rimandati += 1;
      res.writeHead(200);
      res.end('ok');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/scheda-venditore-risultato') {
      n8n.letti.push(url.searchParams.get('lavoro') ?? '');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(n8n.esiti[url.searchParams.get('lavoro') ?? ''] ?? { stato: 'in_corso' }));
      return;
    }
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      const j = JSON.parse(corpo || '{}') as { lavoro: string; venditore: string };
      n8n.arrivati.push({ lavoro: j.lavoro, venditore: j.venditore });
      const rispondi = (codice: number, x: unknown) => {
        if (res.destroyed || res.writableEnded) return;
        res.writeHead(codice, { 'content-type': 'application/json' });
        res.end(JSON.stringify(x));
      };
      if (n8n.avvio === 'lento') setTimeout(() => rispondi(200, { ok: true }), 9_000).unref();
      else if (n8n.avvio === 'no') rispondi(503, { ok: false, errore: 'coda piena' });
      else if (n8n.avvio === '504') rispondi(504, {});
      else if (n8n.avvio === '524') rispondi(524, {});
      else if (n8n.avvio === 'meta') {
        // La risposta parte e cade a metà del corpo: la richiesta è arrivata, il lavoro può esserci.
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
        res.write('{"ok":tr');
        setTimeout(() => res.socket?.destroy(), 20).unref();
      } else rispondi(200, { ok: true });
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  porta = (server.address() as AddressInfo).port;
  // Una porta su cui non ascolta nessuno: la connessione viene rifiutata (n8n spento).
  const chiuso = http.createServer();
  await new Promise<void>((ok) => chiuso.listen(0, '127.0.0.1', () => ok()));
  portaChiusa = (chiuso.address() as AddressInfo).port;
  await new Promise<void>((ok) => chiuso.close(() => ok()));
  reset = net.createServer((sock) => { prese.add(sock); sock.on('error', () => undefined); sock.resetAndDestroy(); });
  chiude = net.createServer((sock) => { prese.add(sock); sock.on('error', () => undefined); sock.end(); });
  await new Promise<void>((ok) => reset.listen(0, '127.0.0.1', () => ok()));
  await new Promise<void>((ok) => chiude.listen(0, '127.0.0.1', () => ok()));
  portaReset = (reset.address() as AddressInfo).port;
  portaChiude = (chiude.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((ok) => server.close(() => ok()));
  for (const p of prese) p.destroy();
  await new Promise<void>((ok) => reset.close(() => ok()));
  await new Promise<void>((ok) => chiude.close(() => ok()));
});

// La `fetch` vera, ma solo verso 127.0.0.1 (tests/unit/_setup.ts): ogni altro indirizzo resta vietato.
vi.stubGlobal('fetch', (globalThis as Record<string, unknown>).__RETE_LOCALE__);

process.env.N8N_SCHEDA_SEGRETO = 'segreto-di-prova-lungo-almeno-24-caratteri';
process.env.CRON_SECRET = 'segreto-del-cron';

const { generaIlSito, statoPerIlNegozio, aggiornaLeCorseDelPulsante, VENDITORE_DEL_PULSANTE } = await import('@/lib/agenzia/sito-dal-pulsante');
const { avviaLavoro } = await import('@/lib/agenti/n8n');
const cron = await import('@/app/api/cron/siti-dei-clienti/route');

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0;
  stato.oggi = 0;
  stato.chiamate = [];
  n8n.avvio = 'ok';
  n8n.arrivati = [];
  n8n.letti = [];
  n8n.rimandati = 0;
  n8n.esiti = {};
  process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${porta}`;
});

const riga = () => (stato.db.tabelle.siti_dal_pulsante as Riga[]).find((r) => r.seller_id === NEGOZIO);
const chiamate = (nome: string) => stato.chiamate.filter((c) => c.nome === nome);

describe('① n8n lento: il tempo scaduto non è «non partito»', () => {
  it('tre pressioni contro un n8n che risponde dopo 9 secondi: un lavoro solo, zero rimesse, il conto sale di 1, e l’esito va online', async () => {
    n8n.avvio = 'lento';
    const prima = await generaIlSito(NEGOZIO);
    expect(prima.esito).toBe('partito');
    expect(prima.esito === 'partito' && prima.stato.stato).toBe('in_corso');
    const seconda = await generaIlSito(NEGOZIO);
    const terza = await generaIlSito(NEGOZIO);
    expect([seconda.esito, terza.esito]).toEqual(['gia_in_corso', 'gia_in_corso']);

    expect(n8n.arrivati).toHaveLength(1);
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(0);
    expect(stato.usati).toBe(1);
    const lavoro = n8n.arrivati[0].lavoro;
    expect(riga()).toMatchObject({ sito_stato: 'in_corso', lavoro_sito: lavoro });

    // L'AD ha lavorato lo stesso: il suo esito non si perde, perché la riga ha ancora il codice del lavoro.
    n8n.esiti[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.stato).toBe('pronto');
    expect(s?.online).toBe(true);
    expect(s?.conto).toMatchObject({ usati: 1, tetto: 10, rimasti: 9 });
  }, 40_000);

  it('l’avvio dice da sé che il lavoro può essere arrivato; gli ordini di SDG, che guardano solo `ok`, non cambiano', async () => {
    n8n.avvio = 'lento';
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000001', VENDITORE_DEL_PULSANTE, 'x', {}, { flusso: 'f', compito: 'c', dati: {}, schema: {} });
    expect(r).toMatchObject({ ok: false, forseArrivato: true });
  }, 40_000);
});

describe('la rete vera vale solo per il server della prova', () => {
  it('un indirizzo che non è 127.0.0.1 resta vietato', async () => {
    await expect(fetch('https://n8n-shdy.sliplane.app/webhook/scheda-venditore')).rejects.toThrow(/Prova unitaria che va in rete/);
  });

  it('un rimando (302) non si segue: da 127.0.0.1 potrebbe portare fuori dalla macchina', async () => {
    await expect(fetch(`http://127.0.0.1:${porta}/rimando`)).rejects.toThrow();
    expect(n8n.rimandati).toBe(0);
  });
});

describe('② n8n che dice di no, o che non si raggiunge: la corsa si rimette e non conta', () => {
  it('503 da n8n', async () => {
    n8n.avvio = 'no';
    expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
    expect(n8n.arrivati).toHaveLength(1);
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(1);
    expect(stato.usati).toBe(0);
    expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null });
  });

  it('connessione rifiutata (n8n spento): il lavoro di sicuro non è arrivato', async () => {
    process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${portaChiusa}`;
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000002', VENDITORE_DEL_PULSANTE, 'x', {}, { flusso: 'f', compito: 'c', dati: {}, schema: {} });
    expect(r.ok).toBe(false);
    expect(r.forseArrivato).toBeUndefined();
    expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(1);
    expect(stato.usati).toBe(0);
  });
});

describe('③ 504 e 524 da chi sta davanti a n8n', () => {
  it.each(['504', '524'] as const)('%s: il lavoro può essere arrivato, la corsa resta in corso e conta', async (codice) => {
    n8n.avvio = codice;
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    expect(n8n.arrivati).toHaveLength(1);
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(0);
    expect(stato.usati).toBe(1);
    expect(riga()?.sito_stato).toBe('in_corso');
  });
});

describe('⑤ quando n8n di sicuro non ha niente, la pressione non conta; quando la richiesta è arrivata, sì', () => {
  const lavoroDiProva = { flusso: 'f', compito: 'c', dati: {}, schema: {} };

  it('reset durante il `connect` (connect ECONNRESET): non partito, conto a zero', async () => {
    process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${portaReset}`;
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000003', VENDITORE_DEL_PULSANTE, 'x', {}, lavoroDiProva);
    expect(r).toEqual({ ok: false, errore: 'n8n non risponde' });
    expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(1);
    expect(stato.usati).toBe(0);
    expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null });
  });

  it('https verso un server che chiude prima della stretta di mano TLS: non partito, conto a zero', async () => {
    process.env.N8N_SCHEDA_URL = `https://127.0.0.1:${portaChiude}`;
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000004', VENDITORE_DEL_PULSANTE, 'x', {}, lavoroDiProva);
    expect(r).toEqual({ ok: false, errore: 'n8n non risponde' });
    expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(1);
    expect(stato.usati).toBe(0);
  });

  it('certificato non valido (la forma misurata della fetch di Node: cause.code DEPTH_ZERO_SELF_SIGNED_CERT): non partito', async () => {
    const certificato = Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed', { cause: certificato }); });
    try {
      const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000005', VENDITORE_DEL_PULSANTE, 'x', {}, lavoroDiProva);
      expect(r).toEqual({ ok: false, errore: 'n8n non risponde' });
    } finally {
      vi.stubGlobal('fetch', (globalThis as Record<string, unknown>).__RETE_LOCALE__);
    }
  });

  it('la risposta cade a metà del corpo: la richiesta è arrivata, la corsa resta e conta', async () => {
    n8n.avvio = 'meta';
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    expect(n8n.arrivati).toHaveLength(1);
    expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(0);
    expect(stato.usati).toBe(1);
    expect(riga()?.sito_stato).toBe('in_corso');
  });
});

describe('④ il lavoro a orario porta online il sito anche se il negozio non riapre la pagina', () => {
  const chiamaIlCron = async () => {
    const r = await cron.GET(new Request('http://localhost/api/cron/siti-dei-clienti?a_mano=1', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }) as never);
    return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
  };

  it('una corsa in corso con l’esito pronto va online al giro del lavoro, senza nessuna pagina aperta', async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const lavoro = n8n.arrivati[0].lavoro;
    n8n.esiti[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    const r = await chiamaIlCron();
    expect(r.status).toBe(200);
    expect(r.corpo.pulsante).toMatchObject({ raccolte: 1, spento: null, guasto: null });
    expect(riga()?.sito_stato).toBe('pronto');
    expect((riga()?.sito as { pagine: unknown[] }).pagine.length).toBeGreaterThan(0);
  });

  /** Due corse in corso: quella del negozio di prova è la più vecchia, ma nella tabella viene per seconda. */
  const dueCorse = async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const vecchia = riga() as Riga;
    vecchia.aggiornato_il = '2026-12-10T08:00:00.000Z';
    const nuova = { ...vecchia, seller_id: '0de1905e-7000-4000-8000-0000000000bb', lavoro_sito: '9b7c0000-0000-4000-8000-0000000000bb', aggiornato_il: '2026-12-10T09:00:00.000Z' };
    (stato.db.tabelle.siti_dal_pulsante as Riga[]).unshift(nuova);
    n8n.letti = [];
    return { vecchia: String(vecchia.lavoro_sito), nuova: String(nuova.lavoro_sito) };
  };

  it('parte dalla corsa più vecchia: con posto per una sola, legge quella', async () => {
    const { vecchia } = await dueCorse();
    const r = await aggiornaLeCorseDelPulsante(adminFinto(stato) as never, { quante: 1, entroMs: 60_000 });
    expect(n8n.letti).toEqual([vecchia]);
    expect(r).toMatchObject({ spento: null, guasto: null });
  });

  it('a tempo finito non legge più niente', async () => {
    await dueCorse();
    const r = await aggiornaLeCorseDelPulsante(adminFinto(stato) as never, { quante: 10, entroMs: 0 });
    expect(n8n.letti).toEqual([]);
    expect(r).toEqual({ raccolte: 0, spento: null, guasto: null });
  });

  it('prima della 999zt la tabella non c’è: il passo è spento e il lavoro resta verde', async () => {
    stato.db.tabelleMancanti = ['siti_dal_pulsante'];
    const r = await chiamaIlCron();
    expect(r.status).toBe(200);
    expect(r.corpo.pulsante).toMatchObject({ raccolte: 0, spento: 'manca la migrazione 999zt', guasto: null });
  });
});
