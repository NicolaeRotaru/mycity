import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbFinto } from '@/tests/unit/agenzia/_supabase-finto';
import { NEGOZIO, preparaDb } from '@/tests/unit/agenzia/_sito-dal-pulsante-finto';
import { dbDelNegozio, ID } from '@/tests/unit/agenzia/_banco-del-sito-del-pulsante';

/**
 * DECIMO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — IL SERVER NON INDOVINA (11/12/2026).
 *
 * Le prove dei collaudatori 9-B (server9.test.ts: M-2; difetti9.test.tsx: m-1, m-3) e 9-A (D2) portate nel ramo. Ogni
 * prova qui è rossa su ebc424e e verde dopo la cura.
 *  · M-2 (medio): la lettura dell'abbonamento cade. Prima valeva «gratis»: l'abbonato al dodicesimo sito del mese si
 *    sentiva dire «il massimo della versione gratis è 10», e alla pressione il database riceveva «gratis» e lo fermava.
 *    Adesso una lettura caduta non decide niente: il riquadro dice «non riesco a leggere», la corsa non parte.
 *  · D2 (A): l'abbonamento si leggeva con 20 righe qualsiasi, senza ordine. Con più di 20 abbonamenti chiusi quello
 *    attivo poteva restare fuori. Adesso si chiedono solo le righe attive o in ritardo.
 *  · m-3 (B): la riga del sito del pulsante non letta nel preventivo valeva «non ha il sito». La pagina «Sito web», che
 *    la legge da sé, diceva «ce l'hai già»; le altre tre «non hai un sito». Adesso il preventivo non risponde, come
 *    quando non legge i prodotti. La tabella che non c'è ancora resta «no»: senza la migrazione nessun sito esiste.
 *  · m-1 (B): «Questa volta non conta nel tuo mese» all'abbonato, che un tetto al mese non ce l'ha.
 */
const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto, utente: '', archiviata: false as boolean | null, risposta: null as null | { data: unknown; error: unknown },
  usati: 0, oggi: 0, oggiNegozio: 0 as number | undefined, chiamate: [] as { nome: string; a: Record<string, unknown> }[], guasti: {} as Record<string, number>,
  /** Le tabelle la cui lettura cade col tempo scaduto di Postgres (un guasto vero, non la tabella che manca). */
  cadono: [] as string[],
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/n8n', () => ({ adCollegato: () => true, avviaLavoro: vi.fn(async () => ({ ok: true })), leggiLavoro: vi.fn(async () => ({ stato: 'in_corso' })) }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('@/tests/unit/agenzia/_sito-dal-pulsante-finto');
  const tempoScaduto = { data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } };
  const catenaCaduta = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    for (const k of ['select', 'eq', 'limit', 'order', 'in', 'not']) c[k] = () => c;
    c.maybeSingle = async () => tempoScaduto;
    c.then = (ok: (v: unknown) => unknown) => Promise.resolve(tempoScaduto).then(ok);
    return c;
  };
  return {
    getAdminSupabase: () => {
      const a = adminFinto(stato as never) as unknown as { from: (t: string) => unknown };
      const from = a.from.bind(a);
      return { ...a, from: (t: string) => (stato.cadono.includes(t) ? catenaCaduta() : from(t)) };
    },
    getCurrentUser: async () => ({ id: NEGOZIO }), getServerSupabase: async () => ({}),
  };
});

const { statoPerIlNegozio, generaIlSito, negozioAbbonato } = await import('@/lib/agenzia/sito-dal-pulsante');
const { fraseDelConto, pulsanteFermo, FRASI, MOTIVI, NON_CONTATO, NON_CONTATO_ABBONATO, motivoDaMostrare } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
const { getAdminSupabase } = await import('@/lib/supabase/server');
const { leggiPreventivo } = await import('@/lib/agenzia/leggi-preventivo');
const { haIlSitoDelPulsante } = await import('@/lib/agenzia/sito-del-pulsante-conta');

const ABBONATO_QUANDO_VUOI = 'Con l’abbonamento puoi generarlo quando vuoi, fino a 3 volte al giorno.';

beforeEach(() => {
  stato.db = preparaDb(); stato.utente = NEGOZIO; stato.archiviata = false; stato.risposta = null;
  stato.usati = 0; stato.oggi = 0; stato.oggiNegozio = 0; stato.chiamate = []; stato.guasti = {}; stato.cadono = [];
  stato.db.tabelle.abbonamenti_servizi = [{ seller_id: NEGOZIO, stato: 'active', fascia: 'business' }];
});

describe('M-2 — la lettura dell’abbonamento cade: non vale né «gratis» né «abbonato»', () => {
  // Le tre prove del collaudatore 9-B (server9.test.ts), parola per parola.
  it('(9-B) abbonato con 12 siti nel mese: il riquadro non gli dice «il massimo della versione gratis è 10» e il pulsante non si ferma', async () => {
    stato.usati = 12; stato.cadono = ['abbonamenti_servizi'];
    const s = await statoPerIlNegozio(NEGOZIO);
    const frase = s ? fraseDelConto(s) : null;
    const fermo = s ? pulsanteFermo(s.conto) : false;
    expect({ fermo, frase }, `abbonato=${s?.abbonato} · frase: «${frase}»`).toEqual({ fermo: false, frase: s ? ABBONATO_QUANDO_VUOI : null });
  });
  it('(9-B) abbonato con 12 siti nel mese, preme: al database non va «gratis» (che lo fermerebbe al decimo)', async () => {
    stato.usati = 12; stato.cadono = ['abbonamenti_servizi'];
    await generaIlSito(NEGOZIO);
    const presa = stato.chiamate.find((c) => c.nome === 'chiedi_sito_dal_pulsante');
    expect(presa ? presa.a.p_abbonato : 'nessuna presa').not.toBe(false);
  });
  it('(9-B) controprova: con la lettura buona l’abbonato a 12 ha il pulsante acceso e la frase senza mese', async () => {
    stato.usati = 12;
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s && fraseDelConto(s)).toBe(ABBONATO_QUANDO_VUOI);
  });

  // Le stesse, con l'esito preciso: cosa dice il server e cosa non fa.
  it('lo stato non si inventa: nessuna risposta, e la pagina dice «non riesco a leggere il tuo sito adesso»', async () => {
    stato.usati = 12; stato.cadono = ['abbonamenti_servizi'];
    expect(await statoPerIlNegozio(NEGOZIO)).toBeNull();
    expect(stato.chiamate.some((c) => c.nome === 'conto_sito_dal_pulsante'), 'il conto del mese non si chiede con una versione inventata').toBe(false);
  });
  it('la pressione non parte, e la risposta dice il vero: «Non riesco a leggere il tuo abbonamento adesso»', async () => {
    stato.usati = 12; stato.cadono = ['abbonamenti_servizi'];
    const r = await generaIlSito(NEGOZIO);
    expect(r).toEqual({ esito: 'guasto', messaggio: 'Non riesco a leggere il tuo abbonamento adesso: riprova fra poco.' });
    expect(FRASI.abbonamentoNonLetto).toBe('Non riesco a leggere il tuo abbonamento adesso: riprova fra poco.');
    expect(stato.chiamate.filter((c) => c.nome === 'chiedi_sito_dal_pulsante'), 'nessuna corsa presa').toEqual([]);
  });
  it('anche per un negozio che non può premere (sospeso): nessuno stato col conto di una versione inventata', async () => {
    (stato.db.tabelle.profiles as Array<Record<string, unknown>>)[0].approval_status = 'suspended';
    stato.usati = 12; stato.cadono = ['abbonamenti_servizi'];
    expect(await statoPerIlNegozio(NEGOZIO)).toBeNull();
    expect(stato.chiamate.some((c) => c.nome === 'conto_sito_dal_pulsante')).toBe(false);
  });
  it('controprova: il negozio sospeso con la lettura buona legge perché non può premere', async () => {
    (stato.db.tabelle.profiles as Array<Record<string, unknown>>)[0].approval_status = 'suspended';
    const s = await statoPerIlNegozio(NEGOZIO);
    expect(s?.puoGenerare).toBe(false);
    expect(s?.perche).toBe(FRASI.negozioFermo);
    expect(s?.abbonato).toBe(true);
  });
  it('anche per un negozio gratis: con la lettura caduta non parte nessuna corsa', async () => {
    stato.db.tabelle.abbonamenti_servizi = []; stato.cadono = ['abbonamenti_servizi'];
    const r = await generaIlSito(NEGOZIO);
    expect(r.esito).toBe('guasto');
    expect(stato.chiamate.some((c) => c.nome === 'chiedi_sito_dal_pulsante')).toBe(false);
  });
  it('controprova: con la lettura buona il gratis parte, e al database va «gratis»', async () => {
    stato.db.tabelle.abbonamenti_servizi = [];
    const r = await generaIlSito(NEGOZIO);
    expect(r.esito).toBe('partito');
    expect(stato.chiamate.find((c) => c.nome === 'chiedi_sito_dal_pulsante')?.a.p_abbonato).toBe(false);
  });
});

describe('D2 (9-A) — l’abbonamento attivo si trova anche dopo 20 abbonamenti chiusi', () => {
  const chiusi = (n: number) => Array.from({ length: n }, (_, i) => ({ seller_id: NEGOZIO, stato: 'canceled', fascia: 'base', creato_il: `2025-01-${String((i % 28) + 1).padStart(2, '0')}T10:00:00Z` }));
  it('20 abbonamenti chiusi e poi quello attivo, il ventunesimo: abbonato', async () => {
    stato.db.tabelle.abbonamenti_servizi = [...chiusi(20), { seller_id: NEGOZIO, stato: 'active', fascia: 'business', creato_il: '2026-12-01T10:00:00Z' }];
    expect(await negozioAbbonato(getAdminSupabase() as never, NEGOZIO)).toBe(true);
  });
  it('lo stesso col pagamento in ritardo: abbonato', async () => {
    stato.db.tabelle.abbonamenti_servizi = [...chiusi(25), { seller_id: NEGOZIO, stato: 'past_due', fascia: 'business', creato_il: '2026-12-01T10:00:00Z' }];
    expect(await negozioAbbonato(getAdminSupabase() as never, NEGOZIO)).toBe(true);
  });
  it('controprova: solo abbonamenti chiusi, o di un altro negozio: non abbonato', async () => {
    stato.db.tabelle.abbonamenti_servizi = [...chiusi(21), { seller_id: '0de1905e-7000-4000-8000-0000000000ff', stato: 'active', fascia: 'business' }];
    expect(await negozioAbbonato(getAdminSupabase() as never, NEGOZIO)).toBe(false);
  });
  it('la lettura caduta è «non lo so» (null), non «no»', async () => {
    stato.cadono = ['abbonamenti_servizi'];
    expect(await negozioAbbonato(getAdminSupabase() as never, NEGOZIO)).toBeNull();
  });
});

describe('m-3 (9-B) — la riga del sito del pulsante non letta: il preventivo non dice «non hai un sito»', () => {
  const conIlSito = () => { stato.db = dbDelNegozio({ sitoDelPulsante: true }); };
  it('la lettura cade col tempo scaduto: il preventivo non risponde (come quando non legge i prodotti)', async () => {
    conIlSito(); stato.cadono = ['siti_dal_pulsante'];
    await expect(leggiPreventivo(ID)).rejects.toThrow('riga del sito del pulsante non letta');
  });
  it('la domanda sola risponde «non lo so» (null), non «no»', async () => {
    conIlSito(); stato.cadono = ['siti_dal_pulsante'];
    expect(await haIlSitoDelPulsante(getAdminSupabase() as never, ID)).toBeNull();
  });
  it('controprova: la tabella che non c’è ancora vale «no», e il preventivo risponde', async () => {
    conIlSito(); stato.db.tabelleMancanti.push('siti_dal_pulsante');
    expect(await haIlSitoDelPulsante(getAdminSupabase() as never, ID)).toBe(false);
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.sitoDelPulsante).toBe(false);
  });
  it('controprova: con la lettura buona il sito del pulsante conta', async () => {
    conIlSito();
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.sitoDelPulsante).toBe(true);
    expect(preventivo.giaAPosto).toContain('sito_web');
  });
});

describe('m-1 (9-B) — all’abbonato il riquadro non parla del «tuo mese»', () => {
  const nonPartite = [MOTIVI.nonPartito, MOTIVI.nostro];
  const restituite = [MOTIVI.nonAmmesso, MOTIVI.codiceInterno, MOTIVI.nonFinito, MOTIVI.fuoriTempo];
  it.each(nonPartite)('abbonato, corsa non partita: «%s» finisce con «non conta, nemmeno fra le 3 di oggi»', (motivo) => {
    const t = motivoDaMostrare(motivo, true) as string;
    expect(t).not.toMatch(/nel tuo mese/);
    expect(t).toBe(`${motivo.slice(0, -NON_CONTATO.length)}Questa volta non conta, nemmeno fra le 3 volte di oggi.`);
  });
  it.each(restituite)('abbonato, corsa partita senza sito: «%s» dice che conta solo fra le 3 di oggi', (motivo) => {
    const t = motivoDaMostrare(motivo, true) as string;
    expect(t).not.toMatch(/nel tuo mese/);
    expect(t).toBe(`${motivo.slice(0, -NON_CONTATO.length)}Con l’abbonamento non hai un tetto al mese: questa volta conta solo fra le 3 di oggi.`);
  });
  it('le due fini sono quelle scritte, e ogni motivo finisce con la frase del mese che si cambia', () => {
    expect(NON_CONTATO_ABBONATO).toEqual({
      nonPartita: 'Questa volta non conta, nemmeno fra le 3 volte di oggi.',
      restituita: 'Con l’abbonamento non hai un tetto al mese: questa volta conta solo fra le 3 di oggi.',
    });
    for (const m of Object.values(MOTIVI)) expect(m.endsWith(NON_CONTATO), m).toBe(true);
  });
  it('controprova: al negozio gratis il motivo resta com’è, col suo mese', () => {
    for (const m of Object.values(MOTIVI)) expect(motivoDaMostrare(m, false)).toBe(m);
    expect(motivoDaMostrare(null, true)).toBeNull();
    // Una frase che non è un motivo (l'avviso dei tetti, la sessione) passa com'è anche per l'abbonato.
    expect(motivoDaMostrare(FRASI.sessioneScaduta, true)).toBe(FRASI.sessioneScaduta);
  });
});
