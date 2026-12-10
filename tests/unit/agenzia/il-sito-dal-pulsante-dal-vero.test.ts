import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import tls from 'node:tls';
import { spawn, type ChildProcess } from 'node:child_process';
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll, afterEach } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, adminFinto, preparaDb, sitoBuono, type Riga } from './_sito-dal-pulsante-finto';
import { certificato, seriale } from '../aiuti/certificati-di-prova';

/**
 * IL SITO DAL PULSANTE, CON UN n8n VERO DAVANTI — 10/12/2026 (collaudo del pulsante «Genera il mio sito»).
 *
 * Qui n8n NON è finto: è un server locale vero (HTTP, HTTPS, o un processo a parte), e il codice ci parla con la sua
 * `fetch` e i suoi 8 secondi di tempo massimo (lib/agenti/n8n.ts). Il database è la finta condivisa
 * (_sito-dal-pulsante-finto.ts), che copia la 999zt; i tetti veri li provano i file tests/sql/rls/il-sito-dal-pulsante-*.
 *
 * LA REGOLA (Nicola, 10/12 alle 11:57): una pressione conta solo se il sito arriva. Se entro 45 minuti il sito non
 * arriva, per qualunque motivo, la pressione del mese torna al negozio; il posto nei 10 al giorno resta usato.
 *
 *  ① n8n lento (risponde dopo gli 8 secondi): un lavoro solo, la corsa resta in corso, e l'esito va online.
 *  ② n8n che dice di no (502, 503) o che non si raggiunge (porta chiusa, nome che non si trova, certificato non
 *     valido, connessione che non si apre): è certo che n8n non ha niente, la corsa si rimette subito e non conta.
 *  ③ i casi nel dubbio (504, 524, 500, una risposta che cade a metà, un reset dopo che la richiesta è arrivata):
 *     la corsa resta in corso col suo codice. Non si restituisce subito: si aspetta il sito o i 45 minuti.
 *  ④ il lavoro a orario dei siti (app/api/cron/siti-dei-clienti, ogni 10 minuti) chiude le corse anche se il
 *     negozio non riapre la pagina: dalla più vecchia, quante ne può, col tempo che gli lascia il cron.
 *  ⑤ i due gravi del terzo collaudo, con n8n in un processo a parte: il reset durante la stretta TLS e il tempo
 *     scaduto mentre la connessione si apre. Contano finché la corsa è in corso; ai 45 minuti la pressione torna.
 */

const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  oggiNegozio: 0 as number | undefined,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/rate-limit', () => ({
  rateLimitAsync: vi.fn(async () => ({ allowed: true, remaining: 99, retryAfterSec: 0, limit: 100 })),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto: finto } = await import('./_sito-dal-pulsante-finto');
  return {
    getAdminSupabase: () => finto(stato),
    getCurrentUser: async () => (stato.utente ? { id: stato.utente } : null),
    getServerSupabase: async () => ({}),
  };
});
// Gli indirizzi nome.vercel.app del cron parlano con Vercel: qui non servono.
vi.mock('@/lib/agenzia/sito-finito/indirizzo-vercel', () => ({
  assegnaGliIndirizziMancanti: vi.fn(async () => ({ spento: 'manca la chiave SITI_VERCEL_TOKEN su Vercel', assegnati: [], senzaNome: [], daRiprovare: 0, chiaveRifiutata: false })),
}));
// Il passo del cron per il pulsante è quello vero; lo si guarda solo per vedere con che tempo e quante corse parte.
vi.mock('@/lib/agenzia/sito-dal-pulsante', async (importOriginal) => {
  const vero = await importOriginal<typeof import('@/lib/agenzia/sito-dal-pulsante')>();
  return { ...vero, aggiornaLeCorseDelPulsante: vi.fn(vero.aggiornaLeCorseDelPulsante) };
});

/** Il finto n8n: il flusso 14 (avvio) e il 14b (esito), su una porta vera. */
type Avvio = 'ok' | 'lento' | 'no' | '400' | '502' | '500' | '504' | '524' | 'meta' | 'reset';
const n8n = {
  avvio: 'ok' as Avvio,
  arrivati: [] as { lavoro: string; venditore: string }[],
  letti: [] as string[],
  rimandati: 0,
  esiti: {} as Record<string, unknown>,
  /** Se c'è, la lettura dell'esito (flusso 14b) risponde con questo codice e niente corpo. */
  esitoCodice: 0,
};
let server: http.Server;
let porta = 0;
let portaChiusa = 0;
/** Due server `net` che chiudono prima che parta la richiesta: uno con un reset, uno chiudendo e basta. */
let reset: net.Server;
let chiude: net.Server;
let portaReset = 0;
let portaChiude = 0;
const prese = new Set<net.Socket>();
const DOPO_45_MINUTI = 46 * 60_000;
/** Le autorità di cui la `fetch` si fida (Node 22.19+; i tipi di @types/node qui non le hanno ancora). */
const autoritaTls = tls as unknown as { getCACertificates: (quali: 'default') => string[]; setDefaultCACertificates: (certificati: string[]) => void };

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
      if (n8n.esitoCodice) {
        res.writeHead(n8n.esitoCodice);
        res.end();
        return;
      }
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
      else if (['400', '502', '500', '504', '524'].includes(n8n.avvio)) rispondi(Number(n8n.avvio), {});
      else if (n8n.avvio === 'meta') {
        // La risposta parte e cade a metà del corpo, con un reset (read ECONNRESET): la richiesta è arrivata.
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
        res.write('{"ok":tr');
        setTimeout(() => res.socket?.resetAndDestroy(), 20).unref();
      } else if (n8n.avvio === 'reset') {
        // La richiesta è arrivata tutta, poi la connessione salta senza risposta (read ECONNRESET).
        req.socket.resetAndDestroy();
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

// La `fetch` vera, ma solo verso 127.0.0.1 e i nomi `.invalid` (tests/unit/_setup.ts): ogni altro indirizzo resta vietato.
const reteLocale = (globalThis as Record<string, unknown>).__RETE_LOCALE__ as typeof fetch;
vi.stubGlobal('fetch', reteLocale);

process.env.N8N_SCHEDA_SEGRETO = 'segreto-di-prova-lungo-almeno-24-caratteri';
process.env.CRON_SECRET = 'segreto-del-cron';

const { generaIlSito, statoPerIlNegozio, aggiornaLeCorseDelPulsante, VENDITORE_DEL_PULSANTE } = await import('@/lib/agenzia/sito-dal-pulsante');
const { MOTIVI } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
const { avviaLavoro } = await import('@/lib/agenti/n8n');
const cron = await import('@/app/api/cron/siti-dei-clienti/route');

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0;
  stato.oggi = 0;
  stato.oggiNegozio = 0;
  stato.chiamate = [];
  n8n.avvio = 'ok';
  n8n.arrivati = [];
  n8n.letti = [];
  n8n.rimandati = 0;
  n8n.esiti = {};
  n8n.esitoCodice = 0;
  process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${porta}`;
  vi.mocked(aggiornaLeCorseDelPulsante).mockClear();
});

const riga = () => (stato.db.tabelle.siti_dal_pulsante as Riga[]).find((r) => r.seller_id === NEGOZIO);
const chiamate = (nome: string) => stato.chiamate.filter((c) => c.nome === nome);
const lavoroDiProva = { flusso: 'f', compito: 'c', dati: {}, schema: {} };

// Sesto collaudo (A-m5, sopravvissuti EAI_AGAIN, EHOSTUNREACH, ENETUNREACH in lib/agenti/n8n.ts): ogni codice della
// connessione che non si apre vale «di sicuro non arrivato» da solo, anche senza `syscall: 'connect'` accanto (il
// nome che non si risolve per un attimo arriva da `getaddrinfo`).
describe('il filo con n8n: i codici della connessione che non si apre', () => {
  it.each(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'])('%s: «n8n non risponde», di sicuro non arrivato', async (codice) => {
    vi.stubGlobal('fetch', async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: codice } }); });
    try {
      expect(await avviaLavoro('11111111-2222-4333-8444-555555555555', VENDITORE_DEL_PULSANTE, 'Prova', {}, lavoroDiProva)).toEqual({ ok: false, errore: 'n8n non risponde' });
    } finally {
      vi.stubGlobal('fetch', reteLocale);
    }
  });

  it('controprova: un codice che non è fra questi lascia il dubbio', async () => {
    vi.stubGlobal('fetch', async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } }); });
    try {
      expect(await avviaLavoro('11111111-2222-4333-8444-555555555555', VENDITORE_DEL_PULSANTE, 'Prova', {}, lavoroDiProva)).toEqual({ ok: false, errore: 'n8n non risponde', forseArrivato: true });
    } finally {
      vi.stubGlobal('fetch', reteLocale);
    }
  });
});

/**
 * La forma dell'errore che la `fetch` vera dà davvero, per il caso che la prova vuole provare: così la prova non
 * passa per il motivo sbagliato (un certificato scritto male darebbe un altro codice, magari anche lui «sicuro»).
 */
async function formaDellErrore(url: string): Promise<string> {
  try {
    const r = await fetch(url, { method: 'POST', body: '{"lavoro":"forma"}', signal: AbortSignal.timeout(8000) });
    await r.text();
    return `nessun errore (${r.status})`;
  } catch (e) {
    const c = (e as { cause?: { code?: string; syscall?: string } }).cause;
    return `${c?.code ?? (e as Error).name}/${c?.syscall ?? '-'}`;
  }
}

/** La pressione certa che non è arrivata: risposta subito, corsa rimessa, niente conto, niente posto del giorno. */
async function nonPartitoENonConta() {
  expect((await generaIlSito(NEGOZIO)).esito).toBe('non_partito');
  expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(1);
  expect(stato.usati).toBe(0);
  expect(riga()).toMatchObject({ sito_stato: 'da_collegare', lavoro_sito: null });
}

/** La pressione nel dubbio: la corsa resta in corso col suo codice, conta, e nessuno la restituisce subito. */
async function restaInCorso() {
  expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
  expect(chiamate('sito_dal_pulsante_non_partito')).toHaveLength(0);
  expect(chiamate('sito_dal_pulsante_senza_sito')).toHaveLength(0);
  expect(stato.usati).toBe(1);
  expect(riga()?.sito_stato).toBe('in_corso');
  expect(riga()?.lavoro_sito).toMatch(/^[0-9a-f-]{36}$/);
  return String(riga()?.lavoro_sito);
}

/** Ai 45 minuti senza sito la pressione del mese torna; il posto del giorno resta usato. */
async function aiQuarantacinqueMinutiTorna(lavoro: string) {
  const s = await statoPerIlNegozio(NEGOZIO, Date.now() + DOPO_45_MINUTI);
  expect(chiamate('sito_dal_pulsante_senza_sito')).toEqual([{ nome: 'sito_dal_pulsante_senza_sito', a: { p_lavoro: lavoro, p_motivo: MOTIVI.fuoriTempo } }]);
  expect(stato.usati).toBe(0);
  expect(stato.oggi).toBe(1);
  expect(s).toMatchObject({ stato: 'errore', motivo: MOTIVI.fuoriTempo, conto: { usati: 0, rimasti: 10 } });
}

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
    expect(chiamate('sito_dal_pulsante_senza_sito')).toHaveLength(0);
  }, 40_000);

  it('l’avvio dice da sé che il lavoro può essere arrivato; gli ordini di SDG, che guardano solo `ok`, non cambiano', async () => {
    n8n.avvio = 'lento';
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000001', VENDITORE_DEL_PULSANTE, 'x', {}, lavoroDiProva);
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

  it('nemmeno se chi chiama chiede di seguirlo', async () => {
    await expect(fetch(`http://127.0.0.1:${porta}/rimando`, { redirect: 'follow' })).rejects.toThrow();
    expect(n8n.rimandati).toBe(0);
  });
});

describe('② quando è certo che n8n non ha niente, la corsa si rimette subito e non conta', () => {
  // Quinto collaudo (N9): anche il 400, il primo dei 4xx, è un «no» certo.
  it.each([['no', 503], ['502', 502], ['400', 400]] as const)('n8n risponde %s (%i): non partito, conto a zero, posto del giorno libero', async (modo, _codice) => {
    n8n.avvio = modo;
    await nonPartitoENonConta();
    expect(n8n.arrivati).toHaveLength(1);
    expect(stato.oggi).toBe(0);
  });

  it('connessione rifiutata (n8n spento)', async () => {
    process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${portaChiusa}`;
    expect(await formaDellErrore(process.env.N8N_SCHEDA_URL)).toBe('ECONNREFUSED/connect');
    await nonPartitoENonConta();
  });

  it('il nome di n8n non si trova (un indirizzo `.invalid`, che per regola non esiste)', async () => {
    process.env.N8N_SCHEDA_URL = 'http://n8n-che-non-esiste.invalid';
    expect(await formaDellErrore(process.env.N8N_SCHEDA_URL)).toBe('ENOTFOUND/getaddrinfo');
    await nonPartitoENonConta();
  });

  it('reset durante il `connect` (stesso processo: connect ECONNRESET)', async () => {
    process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${portaReset}`;
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000003', VENDITORE_DEL_PULSANTE, 'x', {}, lavoroDiProva);
    expect(r).toEqual({ ok: false, errore: 'n8n non risponde' });
    await nonPartitoENonConta();
  });

  it('https verso un server che chiude prima della stretta di mano TLS', async () => {
    process.env.N8N_SCHEDA_URL = `https://127.0.0.1:${portaChiude}`;
    const r = await avviaLavoro('9b7c0000-0000-4000-8000-000000000004', VENDITORE_DEL_PULSANTE, 'x', {}, lavoroDiProva);
    expect(r).toEqual({ ok: false, errore: 'n8n non risponde' });
    await nonPartitoENonConta();
  });
});

describe('② bis — i certificati, con un server HTTPS vero', () => {
  const autorita = certificato({ cn: 'Autorità di prova', autorita: true });
  const caDiSistema = autoritaTls.getCACertificates('default');
  let https_: https.Server | null = null;
  let ricevuti = 0;
  afterEach(async () => {
    autoritaTls.setDefaultCACertificates(caDiSistema);
    if (https_) {
      https_.closeAllConnections();
      await new Promise<void>((ok) => https_!.close(() => ok()));
      https_ = null;
    }
  });
  /** Un n8n su HTTPS col certificato dato; `fidata` = l'autorità di prova è fra quelle di cui la fetch si fida. */
  const accendi = async (c: ReturnType<typeof certificato>, fidata: boolean) => {
    autoritaTls.setDefaultCACertificates(fidata ? [...caDiSistema, autorita.cert] : caDiSistema);
    ricevuti = 0;
    https_ = https.createServer({ key: c.key, cert: c.cert }, (req, res) => {
      req.resume();
      req.on('end', () => { ricevuti += 1; res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    });
    https_.on('tlsClientError', () => undefined);
    await new Promise<void>((ok) => https_!.listen(0, '127.0.0.1', () => ok()));
    process.env.N8N_SCHEDA_URL = `https://127.0.0.1:${(https_.address() as AddressInfo).port}`;
  };

  it.each([
    ['autofirmato', () => certificato({ cn: '127.0.0.1', ip: '127.0.0.1' }), false, 'DEPTH_ZERO_SELF_SIGNED_CERT/-'],
    ['di un’autorità sconosciuta', () => certificato({ cn: '127.0.0.1', ip: '127.0.0.1', firmatoDa: autorita }), false, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE/-'],
    ['per un altro nome (autorità fidata)', () => certificato({ cn: 'altro.example', dns: 'altro.example', firmatoDa: autorita }), true, 'ERR_TLS_CERT_ALTNAME_INVALID/-'],
  ] as const)('certificato %s: n8n non riceve niente, la corsa si rimette e non conta', async (_caso, fai, fidata, forma) => {
    await accendi(fai(), fidata);
    expect(await formaDellErrore(String(process.env.N8N_SCHEDA_URL))).toBe(forma);
    await nonPartitoENonConta();
    expect(ricevuti).toBe(0);
  });

  // Quinto collaudo: un numero di serie che inizia con 0x00 seguito da un byte sotto 0x80 non è un DER valido.
  it('il numero di serie dei certificati di prova è sempre valido: primo byte fra 0x01 e 0x7f', () => {
    for (const primo of [0x00, 0x01, 0x7e, 0x7f, 0x80, 0xfe, 0xff]) {
      const b = seriale(Buffer.from([primo, 0x05, 1, 2, 3, 4, 5, 6]));
      expect(b[0], `primo byte ${primo}`).toBeGreaterThanOrEqual(0x01);
      expect(b[0], `primo byte ${primo}`).toBeLessThanOrEqual(0x7f);
      expect(b.subarray(1)).toEqual(Buffer.from([0x05, 1, 2, 3, 4, 5, 6]));
    }
  });

  it('controllo: autorità fidata e nome giusto, il lavoro arriva e la corsa parte', async () => {
    await accendi(certificato({ cn: '127.0.0.1', ip: '127.0.0.1', firmatoDa: autorita }), true);
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    expect(ricevuti).toBe(1);
  });
});

describe('③ nel dubbio la corsa resta in corso col suo codice: non si restituisce subito', () => {
  it.each(['504', '524', '500'] as const)('n8n (o chi gli sta davanti) risponde %s', async (codice) => {
    n8n.avvio = codice;
    await restaInCorso();
    expect(n8n.arrivati).toHaveLength(1);
  });

  // Contro la «correzione pigra» (D1-g): un ECONNRESET non vuol dire «mai arrivato».
  it('read ECONNRESET a metà del corpo della risposta: la richiesta è arrivata', async () => {
    n8n.avvio = 'meta';
    expect(await formaDellErrore(`http://127.0.0.1:${porta}/scheda-venditore`)).toBe('ECONNRESET/read');
    n8n.arrivati = [];
    await restaInCorso();
    expect(n8n.arrivati).toHaveLength(1);
  });

  it('read ECONNRESET dopo che n8n ha letto tutta la richiesta: la corsa resta in corso', async () => {
    n8n.avvio = 'reset';
    expect(await formaDellErrore(`http://127.0.0.1:${porta}/scheda-venditore`)).toBe('ECONNRESET/read');
    n8n.arrivati = [];
    const lavoro = await restaInCorso();
    expect(n8n.arrivati.map((x) => x.lavoro)).toEqual([lavoro]);
  });

  // Quinto collaudo (N5): un 5xx della lettura non dice che l'AD ha sbagliato. Si aspetta, fino ai 45 minuti.
  it('la lettura dell’esito che risponde 500: non è un errore, la corsa aspetta e conta', async () => {
    const lavoro = await restaInCorso();
    n8n.esitoCodice = 500;
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(n8n.letti).toContain(lavoro);
    expect(chiamate('sito_dal_pulsante_senza_sito')).toHaveLength(0);
    expect(s?.stato).toBe('in_corso');
    expect(stato.usati).toBe(1);
    await aiQuarantacinqueMinutiTorna(lavoro);
  });

  it('e se poi l’AD scrive il sito, va online e la pressione conta', async () => {
    n8n.avvio = 'reset';
    const lavoro = await restaInCorso();
    n8n.esiti[lavoro] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: sitoBuono() };
    expect((await statoPerIlNegozio(NEGOZIO))?.stato).toBe('pronto');
    expect(stato.usati).toBe(1);
    expect(chiamate('sito_dal_pulsante_senza_sito')).toHaveLength(0);
  });
});

describe('④ il lavoro a orario chiude le corse anche se il negozio non riapre la pagina', () => {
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

  // Sesto collaudo (A-m5, sopravvissuto `!pulsante.guasto`): un guasto del passo del pulsante passava verde.
  it('se il passo del pulsante si guasta, il lavoro a orario risponde 500 e lo dice', async () => {
    const pulito = await chiamaIlCron();
    expect(pulito.status, 'controprova: senza guasti il giro è verde').toBe(200);
    vi.mocked(aggiornaLeCorseDelPulsante).mockResolvedValueOnce({ raccolte: 0, spento: null, guasto: 'guasto finto del pulsante' });
    const r = await chiamaIlCron();
    expect(r.status).toBe(500);
    expect(r.corpo).toMatchObject({ ok: false, guasto: null, pulsante: { guasto: 'guasto finto del pulsante' } });
  });

  it('il cron dà al pulsante fino a dieci corse e quasi tutti i suoi due minuti (m3-d)', async () => {
    await chiamaIlCron();
    const opzioni = vi.mocked(aggiornaLeCorseDelPulsante).mock.calls[0]?.[1];
    expect(opzioni?.quante).toBe(10);
    // Il cron è appena partito: al pulsante resta quasi tutto il tempo (120 secondi meno quel che è passato).
    expect(opzioni?.entroMs).toBeGreaterThan(100_000);
    expect(opzioni?.entroMs).toBeLessThanOrEqual(120_000);
  });

  // Quinto collaudo: con n8n lento gli ordini di SDG prendevano tutti i due minuti e al pulsante restava zero.
  it('quando gli ordini di SDG hanno preso tutti i due minuti, al pulsante restano comunque 20 secondi', async () => {
    const vero = Date.now.bind(Date);
    let salto = 0;
    // Leggere gli ordini «costa» 130 secondi: l'orologio salta lì, dopo che il cron ha segnato la sua partenza.
    Object.defineProperty(stato.db.tabelle, 'ordini_sdg', { configurable: true, get: () => { salto = 130_000; return []; } });
    const spia = vi.spyOn(Date, 'now').mockImplementation(() => vero() + salto);
    try {
      await chiamaIlCron();
    } finally {
      spia.mockRestore();
    }
    expect(salto).toBe(130_000);
    expect(vi.mocked(aggiornaLeCorseDelPulsante).mock.calls[0]?.[1]?.entroMs).toBe(20_000);
  });

  it('ai 45 minuti senza sito il lavoro a orario restituisce la pressione, anche senza la pagina', async () => {
    const lavoro = await restaInCorso();
    (riga() as Riga).aggiornato_il = new Date(Date.now() - DOPO_45_MINUTI).toISOString();
    const r = await chiamaIlCron();
    expect(r.corpo.pulsante).toMatchObject({ raccolte: 1, spento: null, guasto: null });
    expect(chiamate('sito_dal_pulsante_senza_sito')).toEqual([{ nome: 'sito_dal_pulsante_senza_sito', a: { p_lavoro: lavoro, p_motivo: MOTIVI.fuoriTempo } }]);
    expect(stato.usati).toBe(0);
    expect(stato.oggi).toBe(1);
  });

  /**
   * Tre corse in corso. Nella tabella vengono dalla più nuova alla più vecchia, e il negozio della più nuova ha il
   * codice più piccolo: così né l'ordine della tabella né l'ordine per negozio danno la stessa risposta dell'età.
   */
  const treCorse = async () => {
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const vecchia = riga() as Riga;
    vecchia.aggiornato_il = '2026-12-10T08:00:00.000Z';
    const media = { ...vecchia, seller_id: '0de1905e-7000-4000-8000-000000000022', lavoro_sito: '9b7c0000-0000-4000-8000-000000000022', aggiornato_il: '2026-12-10T08:30:00.000Z' };
    const nuova = { ...vecchia, seller_id: '0de1905e-7000-4000-8000-000000000011', lavoro_sito: '9b7c0000-0000-4000-8000-000000000011', aggiornato_il: '2026-12-10T09:00:00.000Z' };
    (stato.db.tabelle.siti_dal_pulsante as Riga[]).unshift(nuova, media);
    n8n.letti = [];
    return { vecchia: String(vecchia.lavoro_sito), media: media.lavoro_sito, nuova: nuova.lavoro_sito };
  };

  it('parte dalla corsa più vecchia: con posto per una sola, legge quella (m3-c)', async () => {
    const { vecchia } = await treCorse();
    const r = await aggiornaLeCorseDelPulsante(adminFinto(stato) as never, { quante: 1, entroMs: 60_000 });
    expect(n8n.letti).toEqual([vecchia]);
    expect(r).toMatchObject({ spento: null, guasto: null });
  });

  it('con posto per due legge le due più vecchie, in ordine, e non la terza (m3-e)', async () => {
    const { vecchia, media } = await treCorse();
    await aggiornaLeCorseDelPulsante(adminFinto(stato) as never, { quante: 2, entroMs: 60_000 });
    expect(n8n.letti).toEqual([vecchia, media]);
  });

  it('a tempo finito non legge più niente', async () => {
    await treCorse();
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

describe('⑤ i due gravi del terzo collaudo, con n8n in un processo a parte', () => {
  /**
   * Il server nello stesso processo nascondeva il primo grave: lì il reset arriva mentre la connessione si apre
   * (connect ECONNRESET, «sicuro»). Da un processo a parte, con un ritardo da rete vera, la fetch vede
   * «read ECONNRESET» durante la stretta TLS: dal tipo di errore non si capisce se la richiesta è partita.
   * Con la regola del 10/12 non importa più: la corsa resta in corso e, senza sito, ai 45 minuti la pressione torna.
   */
  const FIGLIO = `
const net = require('node:net');
const [modo, ritardo] = process.argv.slice(1);
const s = net.createServer((sock) => {
  sock.on('error', () => {});
  if (modo === 'rst') setTimeout(() => sock.resetAndDestroy(), Number(ritardo));
});
s.listen(0, '127.0.0.1', () => process.stdout.write(String(s.address().port) + '\\n'));
`;
  const figli: ChildProcess[] = [];
  afterEach(() => { for (const f of figli.splice(0)) f.kill(); });
  const accendiIlFiglio = (modo: 'rst' | 'muto', ritardo = 0) => new Promise<number>((ok, no) => {
    const f = spawn(process.execPath, ['-e', FIGLIO, modo, String(ritardo)], { stdio: ['ignore', 'pipe', 'ignore'] });
    figli.push(f);
    f.once('error', no);
    f.stdout!.once('data', (d) => ok(Number(String(d).trim())));
  });

  it.each([5, 50])('reset durante la stretta TLS, %i ms dopo la connessione: conta finché è in corso, poi ai 45 minuti torna', async (ritardo) => {
    process.env.N8N_SCHEDA_URL = `https://127.0.0.1:${await accendiIlFiglio('rst', ritardo)}`;
    expect(await formaDellErrore(process.env.N8N_SCHEDA_URL)).toBe('ECONNRESET/read');
    const lavoro = await restaInCorso();
    await aiQuarantacinqueMinutiTorna(lavoro);
  }, 30_000);

  it('tempo scaduto mentre la connessione si apre (TLS muto): conta finché è in corso, poi ai 45 minuti torna', async () => {
    process.env.N8N_SCHEDA_URL = `https://127.0.0.1:${await accendiIlFiglio('muto')}`;
    const lavoro = await restaInCorso();
    // Il controllo dei 45 minuti chiede l'esito a n8n: qui n8n è tornato, e del lavoro non sa niente (in corso).
    process.env.N8N_SCHEDA_URL = `http://127.0.0.1:${porta}`;
    await aiQuarantacinqueMinutiTorna(lavoro);
    expect(n8n.letti).toEqual([lavoro]);
  }, 40_000);
});
