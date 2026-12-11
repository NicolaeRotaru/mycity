/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi, attendi, clicca } from './aiuti/schermo';
import { FRASI, MOTIVI, NON_CONTATO, OGGI_FINITO, fraseTettoMese, fraseTettoNegozio, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

const NON_LETTO = 'Non riesco a leggere il tuo sito adesso: riprovo da solo fra poco.';

/**
 * IL PULSANTE «GENERA IL MIO SITO», A SCHERMO — 09/12/2026 (migrazione 999zt).
 *
 * Il riquadro della pagina «Sito web» si monta per davvero (components/seller/GeneraIlSito.tsx), con lo stato che
 * manda la rotta, e si legge come lo legge una persona: il pulsante giusto, l'attesa di 5-15 minuti col controllo
 * ogni 21 secondi, il link al sito online, il motivo e «Riprova», il conto del mese e il tetto del giorno. Niente
 * sigle, niente codici.
 */

const globali = globalThis as Record<string, unknown>;
afterEach(() => {
  document.body.innerHTML = '';
  for (const k of ['__DATI_QUERY__', '__ESITO_QUERY__', '__OPZIONI_QUERY__', '__RILETTURE__', '__MUTAZIONI_VERE__', '__MUTAZIONI_IN_VOLO__', '__CACHE_SCRITTA__']) globali[k] = undefined;
  vi.unstubAllGlobals();
});

const base: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 5, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 },
};
const INDIRIZZO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';

async function aSchermo(stato: Partial<StatoPerIlNegozio> | null) {
  globali.__OPZIONI_QUERY__ = [];
  globali.__DATI_QUERY__ = () => ({ stato: stato ? { ...base, ...stato } : null, errore: stato ? null : NON_LETTO });
  const mod = await monta('components/seller/GeneraIlSito.tsx');
  const s = accendi(mod.default as never, {});
  await attendi();
  const pulsanti = Array.from(s.radice.querySelectorAll('button'));
  return { s, testo: testoVisibile(s.radice), pulsanti, nomi: pulsanti.map((b) => testoVisibile(b)) };
}

describe('il riquadro del sito dal pulsante', () => {
  it('senza sito: «Genera il mio sito», fino a 5 pagine, e il conto del mese', async () => {
    const { s, testo, nomi } = await aSchermo({});
    expect(nomi).toEqual(['Genera il mio sito']);
    expect(testo).toContain('fino a 5 pagine');
    expect(testo).toContain('Puoi generarlo ancora 10 volte su 10 questo mese.');
    s.smonta();
  }, 60000);

  it('mentre si scrive: di solito 5-15 minuti, a volte fino a 45, il sito di prima resta online, nessun pulsante, e la pagina ricontrolla ogni 21 secondi', async () => {
    const { s, testo, pulsanti } = await aSchermo({ stato: 'in_corso', online: true, indirizzo: INDIRIZZO, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 } });
    // Quinto collaudo (M2): «ci vogliono 5-15 minuti» non era vero fino ai 45.
    expect(testo).toContain('Il tuo sito è in preparazione: di solito 5-15 minuti, a volte fino a 45.');
    expect(testo).toContain('Intanto resta online il sito di prima.');
    expect(pulsanti).toHaveLength(0);
    const opzioni = (globali.__OPZIONI_QUERY__ as { refetchInterval?: (q: unknown) => unknown }[])[0];
    expect(opzioni.refetchInterval?.({ state: { data: { stato: { ...base, stato: 'in_corso' } } } })).toBe(21_000);
    expect(opzioni.refetchInterval?.({ state: { data: { stato: { ...base, stato: 'pronto' } } } })).toBe(false);
    // Quinto collaudo (M1): una lettura fallita durante l'attesa non spegne il controllo.
    expect(opzioni.refetchInterval?.({ state: { data: { stato: null, errore: NON_LETTO } } })).toBe(21_000);
    // E con la pagina aperta in due schede, tornando sull'altra si rilegge.
    expect((opzioni as { refetchOnWindowFocus?: unknown }).refetchOnWindowFocus).toBe('always');
    s.smonta();
  }, 60000);

  it('pronto: il link al sito online e «Rifai il sito», col conto che scende', async () => {
    const { s, testo, nomi } = await aSchermo({ stato: 'pronto', online: true, indirizzo: INDIRIZZO, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 } });
    const link = s.radice.querySelector('a');
    expect(link?.getAttribute('href')).toBe(INDIRIZZO);
    expect(testoVisibile(link)).toBe('Apri il tuo sito');
    expect(testo).toContain('Il tuo sito è online');
    expect(nomi).toEqual(['Rifai il sito']);
    expect(testo).toContain('Puoi rifarlo ancora 9 volte su 10 questo mese.');
    s.smonta();
  }, 60000);

  it('andato storto: il motivo in parole semplici, il sito di prima resta online, e «Riprova»', async () => {
    const motivo = MOTIVI.nonAmmesso;
    const { s, nomi } = await aSchermo({ stato: 'errore', online: true, indirizzo: INDIRIZZO, motivo });
    const allarme = s.radice.querySelector('[role="alert"]');
    expect(testoVisibile(allarme)).toBe(`${motivo} Il sito di prima resta online.`);
    expect(nomi).toEqual(['Riprova']);
    s.smonta();
  }, 60000);

  it('i siti del giorno finiti: «Oggi i siti sono finiti: riprova domani» e il pulsante spento', async () => {
    const { s, testo, pulsanti } = await aSchermo({ conto: { usati: 2, tetto: 10, rimasti: 8, oggiCePosto: false, provatiOggi: 0, tettoOggi: 3 } });
    expect(testo).toContain('Oggi i siti sono finiti: riprova domani.');
    expect(pulsanti[0]?.disabled).toBe(true);
    s.smonta();
  }, 60000);

  // Nono collaudo — Nicola, 10/12/2026: «tieni 10 modifiche al mese gratis e nell'abbonamento invece sono
  // illimitate». Il mese finito c'è solo per la versione gratis: all'abbonato il database manda `tetto: null`.
  it('il mese finito (versione gratis): lo dice, e il pulsante spento', async () => {
    const { s, testo, pulsanti } = await aSchermo({ online: true, indirizzo: INDIRIZZO, stato: 'pronto', conto: { usati: 10, tetto: 10, rimasti: 0, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 } });
    expect(testo).toContain('Questo mese hai già fatto il sito 10 volte: il massimo della versione gratis è 10.');
    expect(testo).toContain('fino a 5 pagine');
    expect(pulsanti[0]?.disabled).toBe(true);
    s.smonta();
  }, 60000);

  // Al confine: gratis 9, 10 e 11 nel mese; abbonato 30, 100 e 150 nel mese senza blocco, ma fermo alla 4ª del giorno.
  // Con mese e giorno pieni insieme la pagina dice il motivo vero, una volta sola: per il gratis il mese, che domani
  // non si sblocca.
  const MESE_GRATIS = (usati: number) => `Questo mese hai già fatto il sito ${usati} volte: il massimo della versione gratis è 10. Dal primo del mese prossimo puoi rifarlo.`;
  const GIORNO_NEGOZIO = 'Oggi hai già provato 3 volte: riprova domani.';
  const ABBONATO_LIBERO = 'Con l’abbonamento puoi rifarlo quando vuoi, fino a 3 volte al giorno.';
  const gratis = (usati: number, provatiOggi = 0) => ({ usati, tetto: 10, rimasti: Math.max(0, 10 - usati), oggiCePosto: true, provatiOggi, tettoOggi: 3 });
  const abbonato = (usati: number, provatiOggi = 0, oggiCePosto = true) => ({ usati, tetto: null, rimasti: null, oggiCePosto, provatiOggi, tettoOggi: 3 });
  it.each([
    ['gratis al 9º sito del mese', false, gratis(9), 'Puoi rifarlo ancora 1 volta su 10 questo mese.', false, [GIORNO_NEGOZIO]],
    ['gratis al 10º sito del mese', false, gratis(10), MESE_GRATIS(10), true, ['Puoi rifarlo']],
    ['gratis all’11º (tornato dall’abbonamento)', false, gratis(11), MESE_GRATIS(11), true, ['Puoi rifarlo']],
    ['gratis, mese e giorno pieni insieme: il motivo è il mese', false, gratis(10, 3), MESE_GRATIS(10), true, [GIORNO_NEGOZIO, OGGI_FINITO]],
    ['gratis, 9 su 10 e i 3 di oggi: il motivo è il giorno', false, gratis(9, 3), GIORNO_NEGOZIO, true, ['Questo mese hai già', 'Puoi rifarlo']],
    ['abbonato al 30º sito del mese', true, abbonato(30), ABBONATO_LIBERO, false, ['questo mese', GIORNO_NEGOZIO]],
    ['abbonato al 100º, con 2 pressioni oggi', true, abbonato(100, 2), ABBONATO_LIBERO, false, ['questo mese', GIORNO_NEGOZIO]],
    ['abbonato al 150º e i 3 di oggi: fermo alla 4ª del giorno', true, abbonato(150, 3), GIORNO_NEGOZIO, true, ['questo mese', 'quando vuoi']],
    ['abbonato, i siti di tutti finiti', true, abbonato(150, 1, false), OGGI_FINITO, true, ['questo mese', 'quando vuoi']],
  ] as const)('%s: la frase vera, una volta sola', async (_c, abbonatoSi, conto, frase, spento, maiInsieme) => {
    const { s, testo, pulsanti } = await aSchermo({ online: true, indirizzo: INDIRIZZO, stato: 'pronto', abbonato: abbonatoSi, pagine: abbonatoSi ? 7 : 5, conto });
    expect(testo.split(frase).length - 1, testo).toBe(1);
    for (const altra of maiInsieme) expect(testo, `non insieme a «${altra}»`).not.toContain(altra);
    expect(pulsanti[0]?.disabled).toBe(spento);
    s.smonta();
  }, 60000);

  it('pulsante non ancora acceso, o chi non può premere senza un perché: il riquadro non c’è', async () => {
    for (const stato of [{ acceso: false }, { acceso: false, puoGenerare: false, perche: FRASI.spento }, { puoGenerare: false, perche: null }]) {
      const { s, testo } = await aSchermo(stato);
      expect(testo, JSON.stringify(stato)).toBe('');
      s.smonta();
    }
  }, 60000);

  // Quinto collaudo: il perché del server si perdeva, e il negozio senza nome non sapeva cosa fare.
  it.each([FRASI.senzaNome, FRASI.dallOrdine, FRASI.nonApprovato])('chi non può premere legge perché, senza pulsante: «%s»', async (perche) => {
    const { s, testo, pulsanti } = await aSchermo({ puoGenerare: false, perche });
    expect(testo).toContain(perche);
    expect(pulsanti).toHaveLength(0);
    s.smonta();
  }, 60000);

  it('lo stato non si legge: lo dice e lascia riprovare, e «Riprova» chiede di rileggere', async () => {
    globali.__RILETTURE__ = [];
    const { s, testo, pulsanti, nomi } = await aSchermo(null);
    expect(testo).toContain(NON_LETTO);
    expect(nomi).toEqual(['Riprova']);
    clicca(pulsanti[0]);
    expect(globali.__RILETTURE__).toEqual([['seller', 'sito-generato']]);
    s.smonta();
  }, 60000);

  // Sesto collaudo (B-m2): la lettura che non riesce LANCIA, così react-query tiene l'ultima lettura buona. «Non letto»
  // con «Riprova» solo se una lettura buona non c'è mai stata (prima della prima, la rete caduta).
  it('la lettura che lancia (rete caduta, tempo scaduto): la domanda va in errore, e senza una lettura buona il riquadro dice «non letto» con «Riprova»', async () => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<unknown> }[])[0];
    for (const guasto of [new TypeError('fetch failed'), new DOMException('tempo scaduto', 'TimeoutError')]) {
      vi.stubGlobal('fetch', async () => { throw guasto; });
      await expect(opzioni.queryFn()).rejects.toBe(guasto);
    }
    s.smonta();
    globali.__DATI_QUERY__ = undefined;
    globali.__ESITO_QUERY__ = { isError: true, isSuccess: false };
    const mod = await monta('components/seller/GeneraIlSito.tsx');
    const dopo = accendi(mod.default as never, {});
    await attendi();
    expect(testoVisibile(dopo.radice)).toContain(NON_LETTO);
    expect(Array.from(dopo.radice.querySelectorAll('button')).map((b) => testoVisibile(b))).toEqual(['Riprova']);
    dopo.smonta();
  }, 60000);

  it('la lettura che non riesce con una lettura buona di prima: il riquadro resta quello buono, col link al sito e senza «non letto»', async () => {
    globali.__DATI_QUERY__ = () => ({ stato: { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO }, errore: null });
    globali.__ESITO_QUERY__ = { isError: true, isSuccess: false };
    const mod = await monta('components/seller/GeneraIlSito.tsx');
    const s = accendi(mod.default as never, {});
    await attendi();
    const testo = testoVisibile(s.radice);
    expect(testo).toContain('Apri il tuo sito');
    expect(testo).not.toContain(NON_LETTO);
    s.smonta();
  }, 60000);

  it('n8n giù: la risposta del pulsante e il motivo riletto dicono la stessa frase, e si legge una volta sola', async () => {
    globali.__MUTAZIONI_VERE__ = true;
    globali.__MUTAZIONI_IN_VOLO__ = [];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: MOTIVI.nonPartito } }), { status: 503 }));
    const { s, pulsanti } = await aSchermo({ stato: 'da_collegare', motivo: MOTIVI.nonPartito });
    clicca(pulsanti[0]);
    await Promise.all(globali.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]);
    await attendi();
    expect(testoVisibile(s.radice).split(MOTIVI.nonPartito).length - 1).toBe(1);
    s.smonta();
  }, 60000);

  // Ricollaudo del 10/12: pagina aperta da prima, il tetto scatta intanto. Il pulsante risponde 409 con la frase del
  // tetto, la pagina rilegge lo stato col tetto pieno, e la frase usciva due volte (l'avviso e la riga del riquadro).
  it.each([
    ['del giorno', { usati: 2, tetto: 10, rimasti: 8, oggiCePosto: false, provatiOggi: 0, tettoOggi: 3 }, OGGI_FINITO],
    ['del mese', { usati: 10, tetto: 10, rimasti: 0, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 }, fraseTettoMese(10, 10, false)],
    ['dei 3 del negozio', { usati: 3, tetto: 10, rimasti: 7, oggiCePosto: true, provatiOggi: 3, tettoOggi: 3 }, fraseTettoNegozio(3)],
  ])('il tetto %s scattato con la pagina aperta: la frase si legge una volta sola', async (_quale, contoPieno, frase) => {
    globali.__MUTAZIONI_VERE__ = true;
    globali.__MUTAZIONI_IN_VOLO__ = [];
    let conto: StatoPerIlNegozio['conto'] = { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 };
    vi.stubGlobal('fetch', async () => {
      conto = contoPieno;
      return new Response(JSON.stringify({ ok: false, error: { message: frase } }), { status: 409 });
    });
    const { s, pulsanti } = await aSchermo({});
    globali.__DATI_QUERY__ = () => ({ stato: { ...base, conto }, errore: null });
    clicca(pulsanti[0]);
    await Promise.all(globali.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]);
    await attendi();
    expect(testoVisibile(s.radice).split(frase).length - 1).toBe(1);
    s.smonta();
  }, 60000);

  it('un avviso che il riquadro non dice già si mostra (il pulsante che risponde con un guasto)', async () => {
    globali.__MUTAZIONI_VERE__ = true;
    globali.__MUTAZIONI_IN_VOLO__ = [];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: 'Non riesco a generare il sito adesso. Riprova fra poco.' } }), { status: 503 }));
    const { s, pulsanti } = await aSchermo({});
    clicca(pulsanti[0]);
    await Promise.all(globali.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]);
    await attendi();
    expect(testoVisibile(s.radice.querySelector('[role="alert"]'))).toBe('Non riesco a generare il sito adesso. Riprova fra poco.');
    s.smonta();
  }, 60000);

  // Ricollaudo del 10/12: un 403 (non è un negozio) finiva nel riquadro «non letto» col testo tecnico del middleware.
  // Adesso il riquadro non si mostra. Il 401 (sessione scaduta), dal sesto collaudo (B-m1), lo dice in parole semplici.
  it('la lettura che risponde 403: il riquadro non si mostra, niente testo tecnico', async () => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<{ stato: StatoPerIlNegozio | null; errore: string | null }> }[])[0];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: 'Forbidden', code: 'FORBIDDEN' } }), { status: 403 }));
    const letto = await opzioni.queryFn();
    s.smonta();
    expect(letto.errore).toBeNull();
    expect(letto.stato).toMatchObject({ acceso: false, puoGenerare: false });
    globali.__DATI_QUERY__ = () => letto;
    const mod = await monta('components/seller/GeneraIlSito.tsx');
    const dopo = accendi(mod.default as never, {});
    await attendi();
    expect(testoVisibile(dopo.radice)).toBe('');
    dopo.smonta();
  }, 60000);

  it('la lettura che risponde 401: il riquadro dice che la sessione è scaduta, niente testo tecnico', async () => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<{ stato: StatoPerIlNegozio | null; errore: string | null }> }[])[0];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: 'Authentication required', code: 'UNAUTHORIZED' } }), { status: 401 }));
    const letto = await opzioni.queryFn();
    s.smonta();
    expect(letto).toEqual({ stato: null, errore: FRASI.sessioneScaduta });
    globali.__DATI_QUERY__ = () => letto;
    const mod = await monta('components/seller/GeneraIlSito.tsx');
    const dopo = accendi(mod.default as never, {});
    await attendi();
    expect(testoVisibile(dopo.radice)).toContain('La tua sessione è scaduta: rientra e riprova.');
    expect(testoVisibile(dopo.radice)).not.toContain('Authentication');
    dopo.smonta();
  }, 60000);

  // Ricollaudo del 10/12 (B3-b): un 503 della lettura è un guasto passeggero, non «non sei un negozio». Dal sesto
  // collaudo la domanda va in errore col nostro testo: il testo del server o del middleware non arriva al negozio.
  it('la lettura che risponde 503: la domanda va in errore col nostro testo, mai quello del server', async () => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<{ stato: StatoPerIlNegozio | null; errore: string | null }> }[])[0];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: 'Service Unavailable' } }), { status: 503 }));
    await expect(opzioni.queryFn()).rejects.toThrow(NON_LETTO);
    s.smonta();
  }, 60000);

  // Regola del 10/12 alle 11:57: la corsa finita senza sito non conta. Il riquadro lo dice e il conto è già risalito.
  it('la corsa finita senza sito: «non è arrivato», «non conta», «Riprova», e il conto pieno', async () => {
    const { s, testo, nomi } = await aSchermo({ stato: 'errore', motivo: MOTIVI.fuoriTempo, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 } });
    expect(testo).toContain('Il sito nuovo non è arrivato in tempo.');
    expect(testo).toContain(NON_CONTATO);
    expect(testo).toContain('Puoi generarlo ancora 10 volte su 10 questo mese.');
    expect(nomi).toEqual(['Riprova']);
    s.smonta();
  }, 60000);

  it('niente sigle né codici in nessuno stato', async () => {
    for (const stato of [{}, { stato: 'in_corso' as const }, { stato: 'pronto' as const, online: true, indirizzo: INDIRIZZO }, ...Object.values(MOTIVI).map((motivo) => ({ stato: 'errore' as const, motivo }))]) {
      const { s, testo } = await aSchermo(stato);
      expect(testo, JSON.stringify(stato)).not.toMatch(/n8n|AR-\d|business|premium|999z|[0-9a-f]{8}-[0-9a-f]{4}/i);
      // Collaudo del 10/12: nemmeno la sigla «AD».
      expect(testo, JSON.stringify(stato)).not.toMatch(/\bAD\b/);
      s.smonta();
    }
  }, 60000);
});

describe('quinto collaudo: il riquadro dice una cosa sola, in parole semplici', () => {
  // M4: dopo una restituzione col giorno pieno uscivano «puoi riprovare», [Riprova] spento e «riprova domani».
  it.each([
    ['i siti del giorno di tutti finiti', { oggiCePosto: false, provatiOggi: 1 }, OGGI_FINITO],
    ['i 3 del negozio finiti', { oggiCePosto: true, provatiOggi: 3 }, fraseTettoNegozio(3)],
  ])('corsa restituita e %s: il motivo, il pulsante spento, e UNA riga su quando riprovare', async (_caso, oggi, frase) => {
    const { s, testo, pulsanti } = await aSchermo({ stato: 'errore', motivo: MOTIVI.fuoriTempo, conto: { usati: 0, tetto: 10, rimasti: 10, tettoOggi: 3, ...oggi } });
    expect(testo).toContain(MOTIVI.fuoriTempo);
    expect(testo).not.toMatch(/puoi riprovare|Puoi generarlo|Puoi rifarlo/i);
    expect(testo.split(frase).length - 1).toBe(1);
    expect(testo.split('riprova domani').length - 1).toBe(1);
    expect(pulsanti.map((b) => b.disabled)).toEqual([true]);
    s.smonta();
  }, 60000);

  it('corsa restituita col posto: il motivo, «Riprova» acceso, e la riga del conto', async () => {
    const { s, testo, pulsanti } = await aSchermo({ stato: 'errore', motivo: MOTIVI.nonFinito, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 2, tettoOggi: 3 } });
    expect(testo).toContain(MOTIVI.nonFinito);
    expect(testo).toContain('Puoi generarlo ancora 10 volte su 10 questo mese.');
    expect(testo).not.toContain('riprova domani');
    expect(pulsanti.map((b) => b.disabled)).toEqual([false]);
    s.smonta();
  }, 60000);

  it('mentre l’AD scrive, nessuna riga sul conto: anche col terzo tentativo del giorno in corso', async () => {
    const { s, testo } = await aSchermo({ stato: 'in_corso', conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 3, tettoOggi: 3 } });
    expect(testo).not.toContain('riprova domani');
    expect(testo).not.toContain('Puoi generarlo');
    s.smonta();
  }, 60000);

  const premiCon = async (risposta: () => Response) => {
    globali.__MUTAZIONI_VERE__ = true;
    globali.__MUTAZIONI_IN_VOLO__ = [];
    globali.__CACHE_SCRITTA__ = [];
    vi.stubGlobal('fetch', async () => risposta());
    const { s, pulsanti } = await aSchermo({});
    clicca(pulsanti[0]);
    await Promise.all(globali.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]);
    await attendi();
    return s;
  };

  it.each([
    [429, 'Too many requests, please try again later', FRASI.troppiClic],
    [503, 'Service temporarily unavailable', FRASI.guasto],
    [500, 'Internal Server Error', FRASI.guasto],
  ])('il pulsante che risponde %i col testo del middleware: il negozio legge una frase semplice', async (codice, tecnico, frase) => {
    const s = await premiCon(() => new Response(JSON.stringify({ ok: false, error: { message: tecnico } }), { status: codice }));
    expect(testoVisibile(s.radice.querySelector('[role="alert"]'))).toBe(frase);
    expect(testoVisibile(s.radice)).not.toContain(tecnico);
    s.smonta();
  }, 60000);

  it('il pulsante che risponde 403: il riquadro si nasconde, come per la lettura, e nessun testo tecnico', async () => {
    const s = await premiCon(() => new Response(JSON.stringify({ ok: false, error: { message: 'Forbidden' } }), { status: 403 }));
    const scritte = globali.__CACHE_SCRITTA__ as [unknown, { stato: StatoPerIlNegozio | null; errore: string | null }][];
    expect(scritte.map(([chiave]) => chiave)).toEqual([['seller', 'sito-generato']]);
    expect(scritte[0][1]).toMatchObject({ errore: null, stato: { acceso: false, puoGenerare: false } });
    expect(testoVisibile(s.radice)).not.toContain('Forbidden');
    s.smonta();
  }, 60000);

  // Sesto collaudo (B-m1): il 401 nascondeva il riquadro senza una parola.
  it('il pulsante che risponde 401: il riquadro dice che la sessione è scaduta, e non si nasconde', async () => {
    const s = await premiCon(() => new Response(JSON.stringify({ ok: false, error: { message: 'Authentication required' } }), { status: 401 }));
    expect(testoVisibile(s.radice.querySelector('[role="alert"]'))).toBe('La tua sessione è scaduta: rientra e riprova.');
    expect(globali.__CACHE_SCRITTA__ ?? []).toEqual([]);
    expect(testoVisibile(s.radice)).not.toContain('Authentication');
    s.smonta();
  }, 60000);
});
