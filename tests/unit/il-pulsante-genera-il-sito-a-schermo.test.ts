/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi, attendi, clicca } from './aiuti/schermo';
import { MOTIVI, NON_CONTATO, OGGI_FINITO, fraseTettoMese, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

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
  for (const k of ['__DATI_QUERY__', '__ESITO_QUERY__', '__OPZIONI_QUERY__', '__RILETTURE__', '__MUTAZIONI_VERE__', '__MUTAZIONI_IN_VOLO__']) globali[k] = undefined;
  vi.unstubAllGlobals();
});

const base: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 5, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true },
};
const INDIRIZZO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';

async function aSchermo(stato: Partial<StatoPerIlNegozio> | null) {
  globali.__OPZIONI_QUERY__ = [];
  globali.__DATI_QUERY__ = () => ({ stato: stato ? { ...base, ...stato } : null, errore: stato ? null : 'Non riesco a leggere il tuo sito adesso. Riprova fra poco.' });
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

  it('mentre si scrive: 5-15 minuti, il sito di prima resta online, nessun pulsante, e la pagina ricontrolla ogni 21 secondi', async () => {
    const { s, testo, pulsanti } = await aSchermo({ stato: 'in_corso', online: true, indirizzo: INDIRIZZO, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true } });
    expect(testo).toContain('Il tuo sito è in preparazione: ci vogliono 5-15 minuti.');
    expect(testo).toContain('Intanto resta online il sito di prima.');
    expect(pulsanti).toHaveLength(0);
    const opzioni = (globali.__OPZIONI_QUERY__ as { refetchInterval?: (q: unknown) => unknown }[])[0];
    expect(opzioni.refetchInterval?.({ state: { data: { stato: { ...base, stato: 'in_corso' } } } })).toBe(21_000);
    expect(opzioni.refetchInterval?.({ state: { data: { stato: { ...base, stato: 'pronto' } } } })).toBe(false);
    s.smonta();
  }, 60000);

  it('pronto: il link al sito online e «Rifai il sito», col conto che scende', async () => {
    const { s, testo, nomi } = await aSchermo({ stato: 'pronto', online: true, indirizzo: INDIRIZZO, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true } });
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
    const { s, testo, pulsanti } = await aSchermo({ conto: { usati: 2, tetto: 10, rimasti: 8, oggiCePosto: false } });
    expect(testo).toContain('Oggi i siti sono finiti: riprova domani.');
    expect(pulsanti[0]?.disabled).toBe(true);
    s.smonta();
  }, 60000);

  it('il mese finito: lo dice, e il pulsante spento', async () => {
    const { s, testo, pulsanti } = await aSchermo({ online: true, indirizzo: INDIRIZZO, stato: 'pronto', abbonato: true, pagine: 7, conto: { usati: 20, tetto: 20, rimasti: 0, oggiCePosto: true } });
    expect(testo).toContain('Questo mese hai già fatto il sito 20 volte, il massimo dell’abbonamento.');
    expect(testo).toContain('fino a 7 pagine');
    expect(pulsanti[0]?.disabled).toBe(true);
    s.smonta();
  }, 60000);

  it('pulsante non ancora acceso, o negozio col sito dall’ordine: il riquadro non c’è', async () => {
    for (const stato of [{ acceso: false }, { puoGenerare: false, perche: 'Il tuo sito lo prepariamo noi insieme al tuo abbonamento: lo trovi in questa pagina.' }]) {
      const { s, testo } = await aSchermo(stato);
      expect(testo, JSON.stringify(stato)).toBe('');
      s.smonta();
    }
  }, 60000);

  it('lo stato non si legge: lo dice e lascia riprovare, e «Riprova» chiede di rileggere', async () => {
    globali.__RILETTURE__ = [];
    const { s, testo, pulsanti, nomi } = await aSchermo(null);
    expect(testo).toContain('Non riesco a leggere il tuo sito adesso. Riprova fra poco.');
    expect(nomi).toEqual(['Riprova']);
    clicca(pulsanti[0]);
    expect(globali.__RILETTURE__).toEqual([['seller', 'sito-generato']]);
    s.smonta();
  }, 60000);

  it('la lettura che lancia (rete caduta, tempo scaduto) diventa «non letto» con «Riprova», invece di far sparire il riquadro', async () => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<unknown> }[])[0];
    for (const guasto of [new TypeError('fetch failed'), new DOMException('tempo scaduto', 'TimeoutError')]) {
      vi.stubGlobal('fetch', async () => { throw guasto; });
      await expect(opzioni.queryFn()).resolves.toEqual({ stato: null, errore: 'Non riesco a leggere il tuo sito adesso. Riprova fra poco.' });
    }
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
    ['del giorno', { usati: 2, tetto: 10, rimasti: 8, oggiCePosto: false }, OGGI_FINITO],
    ['del mese', { usati: 10, tetto: 10, rimasti: 0, oggiCePosto: true }, fraseTettoMese(10, false)],
  ])('il tetto %s scattato con la pagina aperta: la frase si legge una volta sola', async (_quale, contoPieno, frase) => {
    globali.__MUTAZIONI_VERE__ = true;
    globali.__MUTAZIONI_IN_VOLO__ = [];
    let conto: StatoPerIlNegozio['conto'] = { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true };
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

  // Ricollaudo del 10/12: un 401 (sessione scaduta) o un 403 (non è un negozio) finivano nel riquadro «non letto» col
  // testo tecnico del middleware. Adesso il riquadro non si mostra.
  it.each([401, 403])('la lettura che risponde %s: il riquadro non si mostra, niente testo tecnico', async (codice) => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<{ stato: StatoPerIlNegozio | null; errore: string | null }> }[])[0];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: 'Authentication required', code: 'UNAUTHORIZED' } }), { status: codice }));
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

  // Ricollaudo del 10/12 (B3-b): un 503 della lettura è un guasto passeggero, non «non sei un negozio».
  it('la lettura che risponde 503: il riquadro resta, col motivo e «Riprova»', async () => {
    const { s } = await aSchermo({});
    const opzioni = (globali.__OPZIONI_QUERY__ as { queryFn: () => Promise<{ stato: StatoPerIlNegozio | null; errore: string | null }> }[])[0];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, error: { message: 'Non riesco a leggere il tuo sito adesso. Riprova fra poco.' } }), { status: 503 }));
    const letto = await opzioni.queryFn();
    s.smonta();
    expect(letto).toEqual({ stato: null, errore: 'Non riesco a leggere il tuo sito adesso. Riprova fra poco.' });
    globali.__DATI_QUERY__ = () => letto;
    const mod = await monta('components/seller/GeneraIlSito.tsx');
    const dopo = accendi(mod.default as never, {});
    await attendi();
    expect(testoVisibile(dopo.radice)).toContain('Non riesco a leggere il tuo sito adesso.');
    expect(Array.from(dopo.radice.querySelectorAll('button')).map((b) => testoVisibile(b))).toEqual(['Riprova']);
    dopo.smonta();
  }, 60000);

  // Regola del 10/12 alle 11:57: la corsa finita senza sito non conta. Il riquadro lo dice e il conto è già risalito.
  it('la corsa finita senza sito: «non è arrivato», «non conta», «Riprova», e il conto pieno', async () => {
    const { s, testo, nomi } = await aSchermo({ stato: 'errore', motivo: MOTIVI.fuoriTempo, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true } });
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
