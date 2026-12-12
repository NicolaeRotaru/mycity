import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbFinto } from './_supabase-finto';
import { NEGOZIO, preparaDb, rpcFinta, sitoBuono, type Riga, type StatoFinto } from './_sito-dal-pulsante-finto';

/**
 * «RIFAI» SU UN PEZZO SOLO DEL SITO — 11/12/2026 (lib/agenzia/ritocco-del-sito.ts, migrazione 999zu).
 *
 * Il negozio sceglie un pezzo (copertina, tre momenti, «Cosa offriamo»…), scrive cosa cambiare, e l'AD risponde con
 * uno di tre esiti. Qui si prova:
 *  (b) con «fatto» cambia SOLO quel pezzo: tutte le altre chiavi del contenuto restano identiche al byte
 *      (JSON.stringify), per ogni pezzo; una risposta che tocca un'altra chiave è rifiutata e il sito resta com'era;
 *  (c) i tre esiti e il conto: «fuori_tema» restituisce la pressione; la domanda e la risposta sono una pressione sola;
 *      la seconda domanda chiude senza modifica e restituisce; un pezzo che non regge i controlli (un prezzo, il codice
 *      della corsa) lascia online il sito di prima e restituisce; il «fatto» va online e il vecchio in archivio;
 *  (d) i compiti: il sito del pulsante chiede il ragionamento in «note» (che il sito non mostra mai) e i nomi dei
 *      prodotti come li direbbe un cliente; il ritocco porta le regole di sempre.
 * Il database è finto (le funzioni della 999zt e della 999zu copiate nel loro effetto); il database vero lo prova
 * tests/sql/rls/il-ritocco-del-sito-la-chat-la-legge-solo-il-suo-negozio.test.sql.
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
  guasti: {} as Record<string, number>,
  corpi: [] as { lavoro: string; job: { compito: string; dati: Record<string, unknown>; schema: unknown } }[],
  lavori: {} as Record<string, unknown>,
  /** Come risponde n8n alla consegna (collaudo dell'11/12, D2: «di sicuro non preso»). */
  avvio: { ok: true } as { ok: boolean; errore?: string; forseArrivato?: true },
  /** Tabelle la cui lettura cade con un guasto passeggero (ricollaudo dell'11/12 sera: il database lento). */
  tabelleGuaste: [] as string[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com', supabaseUrl: () => 'https://abcdefgh.supabase.co' } }));
vi.mock('@/lib/agenti/n8n', async () => {
  const vero = await vi.importActual<typeof import('@/lib/agenti/n8n')>('@/lib/agenti/n8n');
  return {
    ...vero,
    adCollegato: () => true,
    avviaLavoro: vi.fn(async (lavoro: string, _v: string, _n: string, _p: unknown, job: { compito: string; dati: Record<string, unknown>; schema: unknown }) => {
      stato.corpi.push({ lavoro, job });
      return stato.avvio;
    }),
    leggiLavoro: vi.fn(async (lavoro: string) => stato.lavori[lavoro] ?? { stato: 'in_corso' }),
  };
});

/** Le funzioni della 999zu, nel loro effetto, sopra quelle della 999zt (`rpcFinta`). */
function rpcDelRitocco(s: StatoFinto) {
  const base = rpcFinta(s);
  const t = (n: string) => ((s.db.tabelle[n] ??= []) as Riga[]);
  // Il numero della riga come lo dà il database: uno più dell'ultimo, per tabella (il client si rifà a ogni chiamata).
  const nuovoId = (n: string) => Math.max(0, ...t(n).map((x) => Number(x.id) || 0)) + 1;
  const scrivi = (rit: Riga, chi: string, testo: unknown) => {
    if (typeof testo === 'string' && testo.trim()) t('messaggi_ritocco_sito').push({ id: nuovoId('messaggi_ritocco_sito'), ritocco_id: rit.id, seller_id: rit.seller_id, chi, testo, scritto_il: new Date().toISOString() });
  };
  const sitoDi = (seller: unknown) => t('siti_dal_pulsante').find((x) => x.seller_id === seller);
  const inCorso = (rit: Riga) => { const r = sitoDi(rit.seller_id); return !!r && r.sito_stato === 'in_corso' && r.lavoro_sito === rit.lavoro; };
  return vi.fn(async (nome: string, a: Record<string, unknown>) => {
    if (nome === 'chiedi_ritocco_sito_dal_pulsante') {
      s.chiamate.push({ nome, a });
      if (!sitoDi(a.p_seller)?.sito) return { data: { esito: 'senza_sito' }, error: null };
      const r = await base('chiedi_sito_dal_pulsante', { p_seller: a.p_seller, p_abbonato: a.p_abbonato, p_lavoro: a.p_lavoro, p_nome: a.p_nome, p_fascia: a.p_fascia });
      if ((r.data as { esito?: string })?.esito !== 'presa') return r;
      const rit = { id: nuovoId('ritocchi_sito_dal_pulsante'), seller_id: a.p_seller, lavoro: a.p_lavoro, lavoro_ad: a.p_lavoro, pezzo: a.p_pezzo, stato: 'in_corso', domande: 0, aggiornato_il: new Date().toISOString() };
      t('ritocchi_sito_dal_pulsante').push(rit);
      scrivi(rit, 'pagina', a.p_domanda);
      scrivi(rit, 'negozio', a.p_messaggio);
      return r;
    }
    if (nome === 'ritocco_sito_domanda') {
      s.chiamate.push({ nome, a });
      const rit = t('ritocchi_sito_dal_pulsante').find((x) => x.lavoro_ad === a.p_lavoro_ad && x.stato === 'in_corso');
      if (!rit || !inCorso(rit) || (rit.domande as number) >= 1) return { data: false, error: null };
      Object.assign(rit, { stato: 'domanda', domande: 1 });
      scrivi(rit, 'ad', a.p_domanda);
      return { data: true, error: null };
    }
    if (nome === 'ritocco_sito_risposta') {
      s.chiamate.push({ nome, a });
      const rit = t('ritocchi_sito_dal_pulsante').find((x) => x.seller_id === a.p_seller && x.stato === 'domanda' && inCorso(x));
      if (!rit) return { data: { esito: 'nessuna_domanda' }, error: null };
      Object.assign(rit, { stato: 'in_corso', lavoro_ad: a.p_lavoro_ad });
      scrivi(rit, 'negozio', a.p_testo);
      return { data: { esito: 'ripresa', lavoro: rit.lavoro, pezzo: rit.pezzo, ritocco: rit.id }, error: null };
    }
    if (nome === 'ritocco_sito_fatto') {
      s.chiamate.push({ nome, a });
      const rit = t('ritocchi_sito_dal_pulsante').find((x) => x.lavoro === a.p_lavoro && x.lavoro_ad === a.p_lavoro_ad && x.stato === 'in_corso');
      if (!rit || !inCorso(rit)) return { data: false, error: null };
      const r = sitoDi(rit.seller_id)!;
      // Il grilletto della 999zt: il sito di prima va in archivio.
      t('siti_dal_pulsante_archivio').push({ seller_id: r.seller_id, nome_attivita: r.nome_attivita, sito: r.sito });
      Object.assign(r, { sito: a.p_sito, sito_stato: 'pronto', sito_errore: null, nome_richiesto: null, sito_il: new Date().toISOString() });
      rit.stato = 'fatto';
      scrivi(rit, 'ad', a.p_frase);
      return { data: true, error: null };
    }
    if (nome === 'ritocco_sito_non_partito') {
      const rimessa = await base('sito_dal_pulsante_non_partito', { p_lavoro: a.p_lavoro, p_motivo: a.p_motivo });
      s.chiamate.push({ nome, a });
      const rit = t('ritocchi_sito_dal_pulsante').find((x) => x.lavoro === a.p_lavoro && (x.stato === 'in_corso' || x.stato === 'domanda'));
      if (rit) { rit.stato = 'chiuso'; if (rimessa.data === true) scrivi(rit, 'ad', a.p_messaggio); }
      return rimessa;
    }
    if (nome === 'ritocco_sito_senza_modifica') {
      const chiusa = await base('sito_dal_pulsante_senza_sito', { p_lavoro: a.p_lavoro, p_motivo: a.p_motivo });
      s.chiamate.push({ nome, a });
      const rit = t('ritocchi_sito_dal_pulsante').find((x) => x.lavoro === a.p_lavoro && (x.stato === 'in_corso' || x.stato === 'domanda'));
      if (rit) { rit.stato = 'chiuso'; if (chiusa.data === true) scrivi(rit, 'ad', a.p_messaggio); }
      return chiusa;
    }
    return base(nome, a);
  });
}

vi.mock('@/lib/supabase/server', async () => {
  const { adminFinto } = await import('./_sito-dal-pulsante-finto');
  // Una lettura che cade come cade il database lento: `57014`, «statement timeout». Non è la tabella che manca.
  const guasta = (): unknown => {
    const q: unknown = new Proxy({}, {
      get: (_t, k) => (k === 'then'
        ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }).then(ok)
        : () => q),
    });
    return q;
  };
  return {
    getAdminSupabase: () => {
      const admin = adminFinto(stato);
      return { ...admin, from: (t: string) => (stato.tabelleGuaste.includes(t) ? guasta() : admin.from(t)), rpc: rpcDelRitocco(stato) };
    },
    getCurrentUser: async () => null,
    getServerSupabase: async () => ({}),
  };
});

const { esitoDelRitocco, chiediRitocco, rispondiAlRitocco, statoDelRitocco, COMPITO_RITOCCO_SITO, schemaDelRitocco, rispostaDalContenuto } = await import('@/lib/agenzia/ritocco-del-sito');
const { COMPITO_SITO_DAL_PULSANTE, statoPerIlNegozio } = await import('@/lib/agenzia/sito-dal-pulsante');
const { sitoDallaRisposta } = await import('@/lib/agenzia/sito-dell-ordine-ad');
const { PEZZI, ORDINE_DEI_PEZZI, FRASI_RITOCCO, fraseFuoriTema } = await import('@/lib/agenzia/ritocco-del-sito-pagina');
const { MOTIVI, testoDelPulsante } = await import('@/lib/agenzia/sito-dal-pulsante-pagina');
const { paginaDelSito, pagineDelSito } = await import('@/lib/agenzia/sito-finito/costruisci');
type Pezzo = keyof typeof PEZZI;
type Sito = NonNullable<ReturnType<typeof sitoDallaRisposta> extends infer E ? (E extends { ok: true; sito: infer S } ? S : never) : never>;

const NOME = 'Forno di Prova';
const PREMIUM = sitoBuono({
  novita: { titolo: 'Dicembre al forno', paragrafi: ['A dicembre il panettone esce ogni mattina.'] },
  domande: [{ domanda: 'Dove siete?', risposta: 'In Via Roma, in centro.' }],
});
const sitoDi = (grezzo: unknown, fascia: 'business' | 'premium'): Sito => {
  const e = sitoDallaRisposta(grezzo, fascia, NOME);
  if (!e.ok) throw new Error(e.motivo);
  return e.sito;
};

/** Il pezzo riscritto, nella forma che scrive l'AD: un testo nuovo in ogni testo, il resto com'è. */
function pezzoRiscritto(sito: Sito, pezzo: Pezzo): Record<string, unknown> {
  const oggi = rispostaDalContenuto(sito.contenuto!);
  const nuovo: Record<string, unknown> = {
    occhiello: 'pane · focacce · panettone', titolo: 'Il forno a legna sotto casa', sottotitolo: 'Il pane esce caldo ogni mattina, in Via Roma.', palette: 'terracotta',
    momenti_titolo: 'Dal forno alla tavola', momenti_intro: 'Tre momenti, un forno solo.',
    momenti: [
      { titolo: 'Presto', testo: 'Il primo pane della giornata.', disegno: 'pane' },
      { titolo: 'Mezzogiorno', testo: 'La focaccia calda.', disegno: 'panino' },
      { titolo: 'Sera', testo: 'Il dolce per dopo cena.', disegno: 'torta' },
    ],
    perche: [{ titolo: 'Il forno a legna', testo: 'Si sente dal profumo in strada.' }, { titolo: 'Sotto casa', testo: 'In Via Roma, a due passi.' }],
    locale: { titolo: 'Il nostro forno', paragrafi: ['Un forno piccolo, con la vetrina sulla via.'] },
    offerta: [{ categoria: 'Pane', descrizione: 'Il pane di grano duro.', voci: ['Pane di grano duro'], disegno: 'pane' }, { categoria: 'Dolci', descrizione: 'Le torte di casa.', voci: [], disegno: 'torta' }],
    citta: { titolo: 'Via Roma', paragrafi: ['Una via di negozi nel centro.'], vicino: ['Piazza Cavalli', 'Il Duomo'] },
    novita: { titolo: 'Il panettone', paragrafi: ['Il panettone del forno, solo a dicembre.'] },
    domande: [{ domanda: 'Dove siete?', risposta: 'In Via Roma.' }, { domanda: 'Fate il pane ogni giorno?', risposta: 'Sì, ogni mattina.' }],
  };
  const chiavi = PEZZI[pezzo].chiavi.map((k) => ({ momentiTitolo: 'momenti_titolo', momentiIntro: 'momenti_intro', comeArrivare: 'come_arrivare' } as Record<string, string>)[k] ?? k);
  expect(chiavi.every((k) => k in oggi), `le chiavi del pezzo ${pezzo} sono quelle del contenuto`).toBe(true);
  return Object.fromEntries(chiavi.map((k) => [k, nuovo[k]]));
}

// ———————————————————————————————— (b) un pezzo solo, al byte

describe('(b) con «fatto» cambia solo il pezzo scelto: il resto del contenuto è identico al byte', () => {
  const sito = sitoDi(PREMIUM, 'premium');
  it.each(ORDINE_DEI_PEZZI)('pezzo «%s»', (pezzo) => {
    const prima = sito.contenuto!;
    const e = esitoDelRitocco(sito, pezzo, { esito: 'fatto', contenuto: pezzoRiscritto(sito, pezzo), cosa_ho_cambiato: 'Ho cambiato il testo.', domanda: null, messaggio: null }, NOME, ['5e1e0000-0000-4000-8000-00000000c0de'], 0);
    expect(e.esito, JSON.stringify(e)).toBe('fatto');
    if (e.esito !== 'fatto') return;
    const dopo = e.sito.contenuto!;
    const chiavi = PEZZI[pezzo].chiavi as string[];
    for (const k of Object.keys(prima) as (keyof typeof prima)[]) {
      if (chiavi.includes(k)) continue;
      expect(JSON.stringify(dopo[k]), `la chiave «${k}» non si tocca ritoccando «${pezzo}»`).toBe(JSON.stringify(prima[k]));
    }
    expect(Object.keys(dopo), 'stesse chiavi, nello stesso ordine').toEqual(Object.keys(prima));
    expect(chiavi.some((k) => JSON.stringify(dopo[k as keyof typeof dopo]) !== JSON.stringify(prima[k as keyof typeof prima])), `il pezzo «${pezzo}» è cambiato`).toBe(true);
    // Il resto del sito (fuori dal contenuto) resta com'era.
    for (const k of ['sottotitolo', 'daConfermare', 'fonti', 'note', 'fascia', 'origine'] as const) expect(JSON.stringify(e.sito[k])).toBe(JSON.stringify(sito[k]));
  });

  it('una risposta «fatto» che prova a toccare un’altra chiave è rifiutata intera', () => {
    const e = esitoDelRitocco(sito, 'offerta', { esito: 'fatto', contenuto: { ...pezzoRiscritto(sito, 'offerta'), titolo: 'Un titolo che non doveva cambiare' }, cosa_ho_cambiato: 'x', domanda: null, messaggio: null }, NOME, [], 0);
    expect(e.esito).toBe('scartato');
    const manca = esitoDelRitocco(sito, 'copertina', { esito: 'fatto', contenuto: { titolo: 'Solo il titolo' }, cosa_ho_cambiato: 'x', domanda: null, messaggio: null }, NOME, [], 0);
    expect(manca.esito, 'anche un pezzo a metà (mancano chiavi del pezzo) è rifiutato').toBe('scartato');
  });

  it('lo schema per l’AD è stretto: nel «fatto» solo le chiavi del pezzo, niente altro', () => {
    const sc = schemaDelRitocco('copertina');
    expect(sc.properties.esito.enum).toEqual(['fatto', 'domanda', 'fuori_tema']);
    expect(sc.properties.contenuto.additionalProperties).toBe(false);
    expect(Object.keys(sc.properties.contenuto.properties).sort()).toEqual(['occhiello', 'palette', 'sottotitolo', 'titolo']);
  });
});

// ———————————————————————————————— (c) i tre esiti e il conto, con la strada vera

const LAVORO_FINTO = /^[0-9a-f-]{36}$/;
const pronta = (risultato: unknown) => ({ stato: 'pronta', venditore: 'sito.pulsante@mycity-system.local', risultato });

function conSitoOnline() {
  stato.db = preparaDb();
  const sito = sitoDi(sitoBuono(), 'business');
  (stato.db.tabelle.siti_dal_pulsante as Riga[]).push({ seller_id: NEGOZIO, nome_attivita: NOME, nome_richiesto: null, fascia: 'business', sito, sito_stato: 'pronto', lavoro_sito: null, sito_errore: null, sito_il: '2026-12-10T09:00:00Z', aggiornato_il: new Date().toISOString() });
  return sito;
}
const riga = () => (stato.db.tabelle.siti_dal_pulsante as Riga[])[0];
const ultimoLavoro = () => stato.corpi[stato.corpi.length - 1];
const chiamate = (nome: string) => stato.chiamate.filter((c) => c.nome === nome).length;

beforeEach(() => {
  stato.db = preparaDb();
  stato.utente = NEGOZIO; stato.archiviata = false; stato.risposta = null;
  stato.usati = 0; stato.oggi = 0; stato.oggiNegozio = 0;
  stato.chiamate = []; stato.guasti = {}; stato.corpi = []; stato.lavori = {}; stato.avvio = { ok: true }; stato.tabelleGuaste = [];
});

describe('(c) i tre esiti e il conto della pressione', () => {
  it('la richiesta va all’AD col pezzo, il suo testo di oggi, la chat e i dati della vetrina, ed è una pressione', async () => {
    conSitoOnline();
    const r = await chiediRitocco(NEGOZIO, 'offerta', 'Manca la focaccia');
    expect(r.esito, JSON.stringify(r)).toBe('partito');
    expect(stato.usati, 'una pressione').toBe(1);
    const { lavoro, job } = ultimoLavoro();
    expect(lavoro).toMatch(LAVORO_FINTO);
    expect(job.compito).toBe(COMPITO_RITOCCO_SITO);
    expect(job.dati.lavoro_id).toBe(lavoro);
    expect((job.dati.pezzo as { contenuto_di_oggi: Record<string, unknown> }).contenuto_di_oggi).toHaveProperty('offerta');
    expect(job.dati.chat).toEqual([{ chi: 'pagina', testo: PEZZI.offerta.domanda }, { chi: 'negozio', testo: 'Manca la focaccia' }]);
    expect((job.dati.dalla_vetrina as { prodotti: string[] }).prodotti.length).toBeGreaterThan(0);
    expect(JSON.stringify(job.dati), 'mai i dati del titolare').not.toMatch(/RSSMRA80A01G535X|forno@pec\.it|Via Privata 9/);
    // Un sito intero mentre il ritocco è in corso: una corsa alla volta.
    expect((await chiediRitocco(NEGOZIO, 'locale', 'Altro')).esito).toBe('gia_in_corso');
  });

  it('«fuori_tema»: il no gentile nella chat, la pressione torna, il sito resta com’era', async () => {
    const sito = conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Cambiate il mio numero di telefono');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'fuori_tema', contenuto: null, cosa_ho_cambiato: null, domanda: null, messaggio: 'Non posso.' });
    const s = await statoDelRitocco(NEGOZIO);
    expect(stato.usati, 'la pressione torna').toBe(0);
    expect(riga().sito_stato).toBe('errore');
    expect(riga().sito_errore).toBe(MOTIVI.ritoccoNonFatto);
    expect(JSON.stringify(riga().sito)).toBe(JSON.stringify(sito));
    expect(s?.corrente?.stato).toBe('chiuso');
    expect(s?.corrente?.messaggi.at(-1)?.testo).toBe(fraseFuoriTema('offerta'));
    expect(chiamate('ritocco_sito_fatto')).toBe(0);
  });

  it('una domanda sola: la risposta non è una pressione nuova, la seconda domanda chiude senza modifica e restituisce', async () => {
    const sito = conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Manca un prodotto');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'domanda', contenuto: null, cosa_ho_cambiato: null, domanda: 'Quale prodotto manca?', messaggio: null });
    let s = await statoDelRitocco(NEGOZIO);
    expect(s?.corrente?.stato).toBe('domanda');
    expect(s?.corrente?.messaggi.at(-1)).toMatchObject({ chi: 'ad', testo: 'Quale prodotto manca?' });
    expect(stato.usati).toBe(1);

    const primo = ultimoLavoro().lavoro;
    const r = await rispondiAlRitocco(NEGOZIO, 'La focaccia');
    expect(r.esito, JSON.stringify(r)).toBe('partito');
    expect(stato.usati, 'la risposta non consuma di nuovo').toBe(1);
    expect(chiamate('chiedi_sito_dal_pulsante'), 'nessuna corsa nuova').toBe(1);
    const secondo = ultimoLavoro();
    expect(secondo.lavoro, 'un lavoro nuovo per l’AD (la memoria di «Chiedi all’AD» lo riconosce come nuovo)').not.toBe(primo);
    expect(secondo.job.dati.domande_gia_fatte).toBe(1);
    expect((secondo.job.dati.chat as { chi: string }[]).map((m) => m.chi)).toEqual(['pagina', 'negozio', 'ad', 'negozio']);

    stato.lavori[secondo.lavoro] = pronta({ esito: 'domanda', contenuto: null, cosa_ho_cambiato: null, domanda: 'E di che tipo?', messaggio: null });
    s = await statoDelRitocco(NEGOZIO);
    expect(s?.corrente?.stato).toBe('chiuso');
    expect(s?.corrente?.messaggi.at(-1)?.testo).toBe(FRASI_RITOCCO.secondaDomanda);
    expect(stato.usati, 'la pressione torna').toBe(0);
    expect(JSON.stringify(riga().sito)).toBe(JSON.stringify(sito));
  });

  it('un pezzo che non regge i controlli (un prezzo) lascia online il sito di prima e restituisce la pressione', async () => {
    const sito = conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Metti il prezzo della focaccia');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'fatto', contenuto: { offerta: [{ categoria: 'Pane', descrizione: 'La focaccia a 3,50 €.', voci: ['Focaccia'], disegno: 'pane' }] }, cosa_ho_cambiato: 'Ho messo il prezzo.', domanda: null, messaggio: null });
    const s = await statoDelRitocco(NEGOZIO);
    expect(chiamate('ritocco_sito_fatto'), 'non si salva').toBe(0);
    expect(JSON.stringify(riga().sito), 'il sito di prima resta online').toBe(JSON.stringify(sito));
    expect(riga().sito_errore).toBe(MOTIVI.ritoccoNonAmmesso);
    expect(stato.usati).toBe(0);
    expect(s?.corrente?.messaggi.at(-1)?.testo).toBe(FRASI_RITOCCO.scartato);
  });

  it('il codice della corsa scritto nel pezzo: non va online, e la pressione torna', async () => {
    const sito = conSitoOnline();
    await chiediRitocco(NEGOZIO, 'locale', 'Racconta il forno');
    const lavoro = ultimoLavoro().lavoro;
    stato.lavori[lavoro] = pronta({ esito: 'fatto', contenuto: { locale: { titolo: 'Il forno', paragrafi: [`Codice ${lavoro.replace(/-/g, ' ')}.`] } }, cosa_ho_cambiato: 'x', domanda: null, messaggio: null });
    await statoDelRitocco(NEGOZIO);
    // Scritto con le cifre spezzate lo ferma già il controllo dei numeri (`fraseMostrabile`) o quello del codice:
    // in tutti e due i casi il pezzo non va online.
    expect([MOTIVI.ritoccoCodiceInterno, MOTIVI.ritoccoNonAmmesso]).toContain(riga().sito_errore);
    expect(chiamate('ritocco_sito_fatto')).toBe(0);
    expect(JSON.stringify(riga().sito)).toBe(JSON.stringify(sito));
    expect(stato.usati).toBe(0);
  });

  it('una risposta che tocca un’altra chiave arriva dalla strada vera: rifiutata, sito di prima online, pressione restituita', async () => {
    const sito = conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Manca la focaccia');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'fatto', contenuto: { offerta: [{ categoria: 'Pane', descrizione: 'Pane e focaccia.', voci: ['Focaccia'], disegno: 'pane' }], titolo: 'Titolo rubato' }, cosa_ho_cambiato: 'x', domanda: null, messaggio: null });
    await statoDelRitocco(NEGOZIO);
    expect(chiamate('ritocco_sito_fatto')).toBe(0);
    expect(JSON.stringify(riga().sito)).toBe(JSON.stringify(sito));
    expect(stato.usati).toBe(0);
  });

  it('«fatto»: il pezzo nuovo va online, il resto identico al byte, il sito di prima in archivio, e la pressione conta', async () => {
    const sito = conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Manca la focaccia');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'fatto', contenuto: { offerta: [{ categoria: 'Pane e focaccia', descrizione: 'Il pane di grano duro e la focaccia.', voci: ['Pane di grano duro', 'Focaccia'], disegno: 'pane' }] }, cosa_ho_cambiato: 'Ho aggiunto la focaccia.', domanda: null, messaggio: null });
    const s = await statoDelRitocco(NEGOZIO);
    expect(riga().sito_stato).toBe('pronto');
    const nuovo = riga().sito as Sito;
    expect(nuovo.contenuto!.offerta[0].voci).toEqual(['Pane di grano duro', 'Focaccia']);
    for (const k of Object.keys(sito.contenuto!) as (keyof NonNullable<Sito['contenuto']>)[]) {
      if (k !== 'offerta') expect(JSON.stringify(nuovo.contenuto![k]), k).toBe(JSON.stringify(sito.contenuto![k]));
    }
    expect((stato.db.tabelle.siti_dal_pulsante_archivio as Riga[]).map((x) => JSON.stringify(x.sito)), 'il sito di prima in archivio').toEqual([JSON.stringify(sito)]);
    expect(stato.usati, 'un ritocco fatto conta').toBe(1);
    expect(s?.corrente?.stato).toBe('fatto');
    expect(s?.corrente?.messaggi.at(-1)?.testo).toBe(`Ho aggiunto la focaccia. ${FRASI_RITOCCO.fatto}`);
  });

  it('collaudo D2 — n8n non prende il ritocco: la corsa si rimette e non conta, il ritocco si chiude con la frase dell’AD nella chat, una volta sola', async () => {
    const sito = conSitoOnline();
    stato.avvio = { ok: false, errore: 'rifiutato' };
    const r = await chiediRitocco(NEGOZIO, 'offerta', 'Manca la focaccia');
    expect(r.esito).toBe('non_partito');
    expect(stato.usati, 'la richiesta non conta').toBe(0);
    expect(chiamate('ritocco_sito_non_partito')).toBe(1);
    const s = await statoDelRitocco(NEGOZIO);
    expect(s?.corrente?.stato, 'il ritocco è chiuso, non resta «in corso»').toBe('chiuso');
    expect(s?.corrente?.messaggi.at(-1)).toMatchObject({ chi: 'ad', testo: FRASI_RITOCCO.nonPartito });
    expect(s?.corrente?.messaggi.filter((m) => m.testo === FRASI_RITOCCO.nonPartito)).toHaveLength(1);
    expect(JSON.stringify(riga().sito)).toBe(JSON.stringify(sito));
    // Chiamarla di nuovo (un secondo tentativo) non restituisce due volte né riscrive la frase.
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    const lavoro = ultimoLavoro().lavoro;
    const di_nuovo = await getAdminSupabase().rpc('ritocco_sito_non_partito', { p_lavoro: lavoro, p_motivo: 'x', p_messaggio: 'x' });
    expect(di_nuovo.data).toBe(false);
    expect(stato.usati).toBe(0);
  });

  it('collaudo D3 — una domanda dell’AD scartata dai controlli chiude con una frase sulla domanda, non sul «testo nuovo»', async () => {
    conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Manca un prodotto');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'domanda', contenuto: null, cosa_ho_cambiato: null, domanda: 'Mi chiami al 333 1234567?', messaggio: null });
    const s = await statoDelRitocco(NEGOZIO);
    expect(s?.corrente?.stato).toBe('chiuso');
    expect(s?.corrente?.messaggi.at(-1)?.testo).toBe(FRASI_RITOCCO.domandaScartata);
    expect(s?.corrente?.messaggi.at(-1)?.testo).not.toBe(FRASI_RITOCCO.scartato);
    expect(stato.usati).toBe(0);
  });

  it('collaudo D4 — dopo un ritocco scartato il riquadro dice il motivo del pezzo, non del «sito nuovo»', async () => {
    conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Metti il prezzo');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'fatto', contenuto: { offerta: [{ categoria: 'Pane', descrizione: 'Il pane a 2 €.', voci: [], disegno: 'pane' }] }, cosa_ho_cambiato: 'x', domanda: null, messaggio: null });
    await statoDelRitocco(NEGOZIO);
    const st = await statoPerIlNegozio(NEGOZIO);
    expect(st?.motivo).toBe(MOTIVI.ritoccoNonAmmesso);
    expect(st?.motivo).toMatch(/pezzo/);
    expect(st?.motivo).not.toMatch(/sito nuovo/i);
  });

  it('senza un sito online il ritocco non parte e non consuma niente', async () => {
    const r = await chiediRitocco(NEGOZIO, 'offerta', 'Manca la focaccia');
    expect(r.esito).toBe('escluso');
    expect(stato.usati).toBe(0);
    expect(stato.corpi).toHaveLength(0);
  });
});

// ———————————————————————————————— (d) i compiti

describe('(d) i compiti per l’AD', () => {
  it('il sito del pulsante: finito, il ragionamento in «note», ogni sezione sua, i nomi dei prodotti da cliente, niente prodotti inventati, e le regole di sempre', () => {
    const c = COMPITO_SITO_DAL_PULSANTE;
    expect(c).toMatch(/IL SITO È FINITO, MAI UNA BOZZA/);
    expect(c).toMatch(/chi entra .* cosa compra .* perché dovrebbe scegliere lui/);
    expect(c).toMatch(/ragionamento in «note»/);
    expect(c).toMatch(/il sito non lo mostra mai/);
    expect(c).toMatch(/OGNI SEZIONE PARLA DI QUESTO NEGOZIO/);
    expect(c).toMatch(/come li direbbe un cliente al banco: niente grammi/);
    expect(c).toMatch(/non inventarne/);
    for (const regola of ['MAI prezzi', 'MAI telefoni, email, indirizzi web, orari di apertura', 'MAI voti', 'MAI nomi di persone']) expect(c).toContain(regola);
  });

  it('il ragionamento in «note» non arriva mai nell’HTML del sito, in nessuna pagina', () => {
    const NOTA = 'Chi entra: famiglie del quartiere che passano la mattina per il pane fresco.';
    const sito = sitoDi({ ...sitoBuono(), note: [NOTA] }, 'business');
    expect(sito.note).toEqual([NOTA]);
    const dati = { nome: NOME, sottotitolo: sito.sottotitolo, fascia: 'business' as const, contenuto: sito.contenuto, citta: 'Piacenza', indirizzo: 'Via Roma 1', telefono: null, orari: null, social: [], logo: null, foto: [], colore: null, vetrina: null, nascita: '2026-11-01', pagine: sito.pagine, base: '/sito/forno', senzaRiquadriVuoti: true };
    for (const p of pagineDelSito(dati)) {
      const html = paginaDelSito(dati, p.percorso) ?? '';
      expect(html.length).toBeGreaterThan(100);
      expect(html, p.percorso).not.toContain('famiglie del quartiere');
    }
  });

  it('il ritocco porta le regole del sito, l’esito a tre vie e una domanda sola', () => {
    const c = COMPITO_RITOCCO_SITO;
    for (const regola of ['MAI prezzi', 'MAI telefoni, email, indirizzi web, orari di apertura', 'MAI voti', 'MAI nomi di persone', 'MAI prodotti inventati']) expect(c).toContain(regola);
    expect(c).toMatch(/«fatto»/);
    expect(c).toMatch(/«domanda»/);
    expect(c).toMatch(/«fuori_tema»/);
    expect(c).toMatch(/UNA domanda sola/);
    expect(c).toMatch(/come li direbbe un cliente/);
  });
});

// ———————————————————————————————— (e) ricollaudo dell'11/12 sera: un guasto passeggero non spegne il ritocco

describe('(e) la lettura dei ritocchi che cade per un attimo non fa rifare tutto il sito', () => {
  it('guasto passeggero: lo stato non si legge (la rotta risponde 503 e la pagina mostra «Riprova»), non «ritocco spento»', async () => {
    conSitoOnline();
    const buono = await statoDelRitocco(NEGOZIO);
    expect(buono?.acceso, 'prima del guasto il ritocco è acceso').toBe(true);
    stato.tabelleGuaste = ['ritocchi_sito_dal_pulsante'];
    const s = await statoDelRitocco(NEGOZIO);
    // Con `acceso:false` la pagina manda il clic su «Rifai il sito» al sito intero: una pressione spesa per niente.
    expect(s, 'un guasto non è «il ritocco qui non c’è»').toBeNull();
  });

  it('controprova: solo la tabella che manca (prima della 999zu) vuol dire «ritocco spento»', async () => {
    conSitoOnline();
    stato.db.tabelleMancanti.push('ritocchi_sito_dal_pulsante');
    expect(await statoDelRitocco(NEGOZIO)).toEqual({ tipo: 'ritocco', acceso: false, pezzi: [], corrente: null });
  });

  it('dopo la corsa partita, se la rilettura cade, il pulsante resta sul ritocco: mai sul sito intero', async () => {
    const sito = conSitoOnline();
    stato.tabelleGuaste = ['ritocchi_sito_dal_pulsante'];
    const r = await chiediRitocco(NEGOZIO, 'locale', 'Scrivete che siamo aperti dal 1987');
    expect(r.esito, 'il lavoro è partito: non si dice «guasto», il negozio non deve ripremere').toBe('partito');
    const s = r.esito === 'partito' ? r.stato : null;
    expect(s?.acceso, 'il pulsante resta sul ritocco').toBe(true);
    expect(s?.pezzi.length).toBeGreaterThan(0);
    expect(stato.usati, 'una pressione sola').toBe(1);
    expect(stato.corpi.length, 'un lavoro solo all’AD').toBe(1);
    expect(JSON.stringify(riga().sito), 'il sito online non si tocca finché l’AD non risponde').toBe(JSON.stringify(sito));
  });

  it('n8n non prende il ritocco: il motivo parla del pezzo, non del «sito», e la pressione non conta', async () => {
    conSitoOnline();
    stato.avvio = { ok: false, errore: 'n8n giù' };
    const r = await chiediRitocco(NEGOZIO, 'locale', 'Scrivete che siamo aperti dal 1987');
    expect(r).toEqual({ esito: 'non_partito', messaggio: MOTIVI.ritoccoNonPartito });
    expect(MOTIVI.ritoccoNonPartito).not.toMatch(/il sito non è partito/i);
    expect(riga().sito_errore).toBe(MOTIVI.ritoccoNonPartito);
    expect(stato.usati).toBe(0);
  });

  it('n8n non prende la risposta alla domanda dell’AD: il pezzo «non è arrivato» (la pressione era già della prima domanda)', async () => {
    conSitoOnline();
    await chiediRitocco(NEGOZIO, 'offerta', 'Manca un prodotto');
    stato.lavori[ultimoLavoro().lavoro] = pronta({ esito: 'domanda', contenuto: null, cosa_ho_cambiato: null, domanda: 'Quale prodotto manca?', messaggio: null });
    await statoDelRitocco(NEGOZIO);
    stato.avvio = { ok: false, errore: 'n8n giù' };
    const r = await rispondiAlRitocco(NEGOZIO, 'La focaccia');
    expect(r).toEqual({ esito: 'non_partito', messaggio: MOTIVI.ritoccoNonArrivato });
    expect(riga().sito_errore).toBe(MOTIVI.ritoccoNonArrivato);
    expect(stato.usati, 'la pressione del mese torna').toBe(0);
  });

  it('dopo un guasto nostro sul ritocco il pulsante non dice «Riprova»: riprovare non lo risolve', () => {
    expect(testoDelPulsante({ stato: 'da_collegare', online: true, motivo: MOTIVI.ritoccoNostro })).toBe('Rifai il sito');
    // Il servizio che non risponde invece si riprova, come per il sito intero.
    expect(testoDelPulsante({ stato: 'da_collegare', online: true, motivo: MOTIVI.ritoccoNonPartito })).toBe('Riprova');
  });
});
