import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, preparaDb, sitoBuono } from './_sito-dal-pulsante-finto';

/**
 * IL SITO DAL PULSANTE — «RIFAI IL SITO» E «RIPROVA» ARRIVANO DAVVERO ALL'AD (sesto collaudo, grave del collaudatore 5-A).
 *
 * «90 · Chiedi all'AD» tiene in memoria l'ultima risposta buona di ogni flusso e, se arriva la stessa richiesta (la
 * stessa impronta di compito, dati e schema), la ridà senza far lavorare l'AD (nodo «Prepara il lavoro», azione
 * «memoria»). Il lavoro del pulsante era uguale a ogni pressione: «Rifai il sito» ridava il sito di prima, contato, e
 * «Riprova» ridava lo stesso sito scartato. La cura sta solo dal lato del sito: `dati.lavoro_id` col codice della
 * corsa, come fa il flusso 28 (lib/agenzia/sito-dal-pulsante.ts, `lavoroPerLAd`).
 *
 * Qui gira il codice dei nodi n8n (flusso 14 «Controlla il lavoro», flusso 90 «Prepara il lavoro» e «Componi la
 * risposta») sui corpi che il pulsante manda, costruiti con la funzione vera del filo con n8n (`corpoLavoro`). I nodi
 * sono COPIE in tests/unit/agenzia/materiale/ (il repo N8N non c'è in CI): se il flusso cambia, vanno rilette.
 * Prova portata dal collaudatore 5-A (zz-collaudo5a-rifai.test.ts), più il tetto dei 60 KB col campo nuovo.
 */

const MATERIALE = path.join(__dirname, 'materiale');
const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  utente: '',
  archiviata: false as boolean | null,
  risposta: null as null | { data: unknown; error: unknown },
  usati: 0,
  oggi: 0,
  oggiNegozio: 0 as number | undefined,
  chiamate: [] as { nome: string; a: Record<string, unknown> }[],
  corpi: [] as Record<string, unknown>[],
  lavori: {} as Record<string, unknown>,
  guasti: {} as Record<string, number>,
  /** Se c'è, i dati pubblici del negozio sono questi (la prova dei 60 KB). */
  vetrina: null as null | Record<string, unknown>,
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/n8n', async () => {
  const vero = await vi.importActual<typeof import('@/lib/agenti/n8n')>('@/lib/agenti/n8n');
  return {
    ...vero,
    adCollegato: () => true,
    avviaLavoro: vi.fn(async (lavoro: string, venditore: string, nome: string, prima: unknown, job: Parameters<typeof vero.avviaLavoro>[4]) => {
      // Il corpo che arriverebbe al webhook, costruito con la funzione VERA del filo con n8n.
      stato.corpi.push(JSON.parse(JSON.stringify(vero.corpoLavoro(lavoro, venditore, nome, prima, job))));
      return { ok: true };
    }),
    leggiLavoro: vi.fn(async (lavoro: string) => stato.lavori[lavoro] ?? { stato: 'in_corso' }),
  };
});
vi.mock('@/lib/agenzia/bozze-in-attesa', async () => {
  const vero = await vi.importActual<typeof import('@/lib/agenzia/bozze-in-attesa')>('@/lib/agenzia/bozze-in-attesa');
  return { ...vero, datiPubbliciDiUnNegozio: vi.fn(async (id: string) => stato.vetrina ?? vero.datiPubbliciDiUnNegozio(id)) };
});
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('./_sito-dal-pulsante-finto');
  return { getAdminSupabase: () => adminFinto(stato), getCurrentUser: async () => null, getServerSupabase: async () => ({}) };
});

const { generaIlSito, statoPerIlNegozio, lavoroPerLAd, VENDITORE_DEL_PULSANTE } = await import('@/lib/agenzia/sito-dal-pulsante');
const { datiPubbliciDiUnNegozio: datiVeri } = await vi.importActual<typeof import('@/lib/agenzia/bozze-in-attesa')>('@/lib/agenzia/bozze-in-attesa');

/** Fa girare un nodo Code di n8n: `$` restituisce gli elementi dei nodi indicati. */
function nodo(file: string, nodi: Record<string, unknown[] | { eseguito: false }>, memoria: Record<string, unknown>, input: unknown[] = []) {
  const codice = fs.readFileSync(path.join(MATERIALE, file), 'utf8');
  const $ = (nome: string) => {
    const v = nodi[nome];
    if (!v || !Array.isArray(v)) return { isExecuted: false, first: () => undefined, all: () => [] };
    const el = v.map((json) => ({ json }));
    return { isExecuted: true, first: () => el[0], all: () => el };
  };
  const fn = new Function('$', '$getWorkflowStaticData', '$execution', '$input', 'Buffer', codice);
  const out = fn($, () => memoria, { id: 'esec-1', resumeUrl: 'https://n8n.invalid/ritorno' }, { first: () => ({ json: input[0] }) }, Buffer) as { json: Record<string, unknown> }[];
  return out[0].json;
}

/** Il giro del flusso 14 → 90 su un corpo del pulsante; l'AD (se parte) risponde `risultato`. */
function giroN8n(corpo: Record<string, unknown>, memoria: Record<string, unknown>, risultato: unknown) {
  const controllato = nodo('controlla-lavoro-flusso-14.js', { 'Dal sito del venditore': [{ body: corpo }] }, {});
  expect(controllato.valido, String(controllato.motivo)).toBe(true);
  const job = controllato.job as Record<string, unknown>;
  const nodi = { Config: [{ MODALITA: 'vero', TETTO_GIORNO: 40, TETTO_ORA: 25 }], 'Da un altro flusso': [job], Impronte: { eseguito: false as const } };
  const prep = nodo('prepara-lavoro-flusso-90.js', nodi, memoria);
  const finale = nodo('componi-risposta-flusso-90.js', { 'Prepara il lavoro': [prep], 'Aspetta la risposta': [{}] }, memoria, [{ body: { ok: true, risultato } }]);
  return { prep, finale };
}

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO;
  stato.archiviata = false;
  stato.risposta = null;
  stato.usati = 0;
  stato.oggi = 0;
  stato.oggiNegozio = 0;
  stato.chiamate = [];
  stato.corpi = [];
  stato.lavori = {};
  stato.guasti = {};
  stato.vetrina = null;
});

describe('«Rifai il sito» e «Riprova» arrivano all’AD, non alla memoria del 90', () => {
  it('il negozio rifà il sito subito dopo il primo: l’AD lavora davvero, non ridà il sito di prima contandolo', async () => {
    const memoria: Record<string, unknown> = {};
    const primo = sitoBuono();
    const secondoCheLAdScriverebbe = sitoBuono({ titolo: 'Un sito scritto di nuovo' });

    // 1ª pressione: parte, l'AD scrive il primo sito, il sito va online.
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const g1 = giroN8n(stato.corpi[0], memoria, primo);
    expect(g1.prep.azione).toBe('parti');
    stato.lavori[String(stato.corpi[0].lavoro)] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: g1.finale.risultato };
    expect((await statoPerIlNegozio(NEGOZIO))?.stato).toBe('pronto');
    expect(stato.usati).toBe(1);

    // 2ª pressione, «Rifai il sito», con la vetrina invariata.
    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    expect(stato.usati).toBe(2);
    const g2 = giroN8n(stato.corpi[1], memoria, secondoCheLAdScriverebbe);
    expect(g2.finale.dalla_memoria, 'la seconda pressione torna dalla memoria del 90: sito identico, pressione contata').toBe(false);
    expect(g2.prep.azione).toBe('parti');
  });

  it('il sito scartato dai controlli (un telefono): «Riprova» arriva all’AD, non ridà lo stesso sito scartato', async () => {
    const memoria: Record<string, unknown> = {};
    const scartato = sitoBuono({ come_arrivare: 'Chiamate il 333 1234567 per arrivare.' });
    const buono = sitoBuono();

    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const g1 = giroN8n(stato.corpi[0], memoria, scartato);
    expect(g1.prep.azione).toBe('parti');
    stato.lavori[String(stato.corpi[0].lavoro)] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: g1.finale.risultato };
    expect((await statoPerIlNegozio(NEGOZIO))?.stato).toBe('errore');
    expect(stato.chiamate.filter((c) => c.nome === 'sito_dal_pulsante_senza_sito').length).toBe(1);

    expect((await generaIlSito(NEGOZIO)).esito).toBe('partito');
    const g2 = giroN8n(stato.corpi[1], memoria, buono);
    stato.lavori[String(stato.corpi[1].lavoro)] = { stato: 'pronta', venditore: VENDITORE_DEL_PULSANTE, risultato: g2.finale.risultato };
    expect(g2.finale.dalla_memoria, '«Riprova» torna dalla memoria del 90: lo stesso sito scartato').toBe(false);
    expect((await statoPerIlNegozio(NEGOZIO))?.stato).toBe('pronto');
  });

  it('il codice nei dati è quello della corsa presa nel database, e l’AD sa che non va scritto nel sito', async () => {
    await generaIlSito(NEGOZIO);
    const presa = stato.chiamate.find((c) => c.nome === 'chiedi_sito_dal_pulsante')!.a;
    const corpo = stato.corpi[0] as { lavoro: string; dati: { lavoro_id?: string }; compito: string };
    expect(corpo.dati.lavoro_id).toBe(presa.p_lavoro);
    expect(corpo.dati.lavoro_id).toBe(corpo.lavoro);
    expect(corpo.compito).toContain('«dati.lavoro_id» è solo il codice di questa richiesta: non scriverlo nel sito.');
  });

  it('col codice in più il lavoro sta ancora nei 60 KB del flusso 14: al limite si toglie un pezzo della vetrina, non si sfora', async () => {
    const LAVORO = '7a1e0000-0000-4000-8000-0000000000aa';
    const vera = (await datiVeri(NEGOZIO))!;
    const misura = (j: { compito: string; dati: unknown; schema: unknown }) => Buffer.byteLength(JSON.stringify({ compito: j.compito, dati: j.dati, schema: j.schema }), 'utf8');
    // Il lavoro di sempre, e quanto pesa il solo codice della corsa.
    const piccolo = await lavoroPerLAd(NEGOZIO, 'Forno di Prova', 'business', LAVORO);
    const senzaCodice = { ...piccolo, dati: { ...(piccolo.dati as Record<string, unknown>) } };
    delete (senzaCodice.dati as Record<string, unknown>).lavoro_id;
    const codice = misura(piccolo) - misura(senzaCodice);
    expect(codice).toBeGreaterThan(36);
    // Un campo della scheda lungo quanto basta perché SENZA il codice il lavoro intero stia a 5 byte dal tetto, e
    // CON il codice lo superi: chi misurasse prima di aggiungerlo manderebbe un lavoro oltre i 60 KB.
    const vuoto = JSON.stringify({ x: { valore: '', stato: 'confermato', fonte: null } }).length - 2;
    const lungo = 60_000 - 5 - misura(senzaCodice) - vuoto;
    expect(lungo).toBeGreaterThan(1000);
    stato.vetrina = { ...vera, dati: { ...vera.dati, campi_della_scheda: { x: { valore: 'a'.repeat(lungo), stato: 'confermato', fonte: null } } } };

    const job = await lavoroPerLAd(NEGOZIO, 'Forno di Prova', 'business', LAVORO);
    expect((job.dati as { lavoro_id: string }).lavoro_id).toBe(LAVORO);
    expect(misura(job), 'il lavoro col codice supera i 60 KB del flusso 14').toBeLessThanOrEqual(60_000);
    expect((job.dati as { dalla_vetrina: { campi_della_scheda: object } }).dalla_vetrina.campi_della_scheda, 'al limite si tolgono i campi della scheda').toEqual({});
    // E il flusso 14 lo prende.
    const corpo = { lavoro: LAVORO, venditore: VENDITORE_DEL_PULSANTE, nome: 'Sito dal pulsante · Forno di Prova', prima: { nome: 'Forno di Prova' }, ...job };
    const controllato = nodo('controlla-lavoro-flusso-14.js', { 'Dal sito del venditore': [{ body: JSON.parse(JSON.stringify(corpo)) }] }, {});
    expect(controllato.valido, String(controllato.motivo)).toBe(true);
  });
});
