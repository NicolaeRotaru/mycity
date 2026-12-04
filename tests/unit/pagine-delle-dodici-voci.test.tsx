/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';

/**
 * 4/12/2026, notte — LE PAGINE DELLE DODICI VOCI NEL PANNELLO DEL NEGOZIO.
 *
 * Nicola: «crea anche tutte le pagine dentro la pagina del venditore». Scelta firmata: una pagina
 * «Le 12 voci» con una scheda per voce, e tre pagine nuove dove mancavano (I tuoi numeri, Vendite al
 * banco, Persone del negozio); le persone sono un elenco e basta. Qui si guarda quello che il
 * negoziante vede: che ogni voce porti dove si lavora, che una pagina non mostri un modulo che non
 * salverebbe, che la pagina delle persone dica subito che nessuno riceve un'email.
 */

type Pagina = ComponentType<Record<string, unknown>>;
const g = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  for (const k of ['__DATI_QUERY__', '__ESITO_QUERY__', '__MUTAZIONI__', '__MUTAZIONI_VERE__', '__MUTAZIONI_IN_VOLO__']) delete g[k];
});

async function aspetta(fine: () => boolean, ms = 4000): Promise<void> {
  const limite = Date.now() + ms;
  while (Date.now() < limite && !fine()) {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }
}

const chiave = (o: { queryKey?: unknown[] }) => (o.queryKey ?? []).join('/');

function scrivi(campo: HTMLInputElement, valore: string) {
  const imposta = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  imposta.call(campo, valore);
  campo.dispatchEvent(new Event('input', { bubbles: true }));
}

const vuote = { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null, venditeOnlineAnnoCents: 0, collaboratoriAttivi: 0, gestionaleConCassa: false, schedaDallaFotoUsata: false };

describe('la pagina «Le 12 voci»', () => {
  it('una scheda per voce, ognuna col suo ancoraggio; chi non ce l’ha sa dove si lavora, chi ce l’ha non riceve compiti', async () => {
    const P = (await monta('app/seller/dodici-voci/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('preventivo-agenzia')
        ? { attivo: null }
        : chiave(o).includes('dodici-voci')
          ? { numeriDisponibili: true, haVenduto: true, dichiarati: { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null }, fondamenta: vuote }
          : chiave(o).includes('canali') ? {} : undefined;
    const s = accendi(P);
    await aspetta(() => /su 12/.test(testoVisibile(s.radice)));
    const voci = [...s.radice.querySelectorAll('[data-testid="dodici-voci-elenco"] > li')];
    const link = (id: string) => s.radice.querySelector(`li#${id} a`)?.getAttribute('href') ?? null;
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]')?.textContent;
    const t = testoVisibile(s.radice);
    const esiti = { linea: link('linea'), clienti: link('clienti'), sito: link('sito'), collaboratori: link('collaboratori'), gestionale: link('gestionale'), vendite: link('vendite_un_percento'), scheda: link('scheda_dalla_foto') };
    s.smonta();
    expect(voci.map((v) => v.id)).toHaveLength(12);
    // Ha venduto (lo dice la lettura, la dashboard qui non c'è): analisi e clienti.
    expect(punti).toBe('2');
    expect(esiti.clienti, 'una voce già presa non dà compiti').toBeNull();
    expect(esiti.linea).toBe('/seller/numeri');
    expect(esiti.vendite).toBe('/seller/numeri');
    expect(esiti.sito, 'una voce che arriva con l’abbonamento manda agli abbonamenti').toBe('/seller/abbonamento');
    expect(esiti.collaboratori).toBe('/seller/persone');
    expect(esiti.gestionale).toBe('/seller/vendite-al-banco');
    expect(esiti.scheda, 'la scheda dalla foto spenta non ha dove usarla').toBeNull();
    expect(t, 'qui il modulo dei numeri non è «qui sotto»').not.toMatch(/qui sotto/);
  }, 120000);

  it('senza l’abbonamento letto non fa il conto, e lo dice', async () => {
    const P = (await monta('app/seller/dodici-voci/page.tsx')).default as Pagina;
    g.__ESITO_QUERY__ = (o: { queryKey?: unknown[] }) => (chiave(o).includes('preventivo-agenzia') ? { isError: true } : {});
    const s = accendi(P);
    await aspetta(() => /abbonamento/.test(testoVisibile(s.radice)));
    const t = testoVisibile(s.radice);
    const punti = s.radice.querySelector('[data-testid="dodici-voci-punti"]');
    s.smonta();
    expect(punti).toBeNull();
    expect(t).toMatch(/Non sono riuscito a leggere il tuo abbonamento/);
  }, 120000);
});

describe('la pagina «I tuoi numeri»', () => {
  it('prima della migrazione dice che non è attiva, senza un modulo che non salverebbe', async () => {
    const P = (await monta('app/seller/numeri/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = { numeriDisponibili: false, haVenduto: null, dichiarati: null, fondamenta: vuote };
    const s = accendi(P);
    await aspetta(() => /I tuoi numeri/.test(testoVisibile(s.radice)));
    const nonAttiva = s.radice.querySelector('[data-testid="numeri-non-attivi"]');
    const modulo = s.radice.querySelector('[data-testid="numeri-del-negozio"]');
    s.smonta();
    expect(nonAttiva).not.toBeNull();
    expect(modulo).toBeNull();
  }, 120000);

  it('con la tabella c’è il modulo, coi numeri già scritti', async () => {
    const P = (await monta('app/seller/numeri/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = { numeriDisponibili: true, haVenduto: true, dichiarati: { incassoAnnuoEuro: 90000, lineaMbps: 20, personeCheLavorano: 2 }, fondamenta: vuote };
    const s = accendi(P);
    await aspetta(() => !!s.radice.querySelector('[data-testid="numeri-del-negozio"]'));
    const linea = (s.radice.querySelector('#numeri-lineaMbps') as HTMLInputElement | null)?.value;
    s.smonta();
    expect(linea).toBe('20');
  }, 120000);
});

describe('la pagina «Vendite al banco»', () => {
  it('dice chiaro che a mano non vale per il gestionale, mostra i giorni e il totale dei 30 giorni', async () => {
    const P = (await monta('app/seller/vendite-al-banco/page.tsx')).default as Pagina;
    const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
    g.__DATI_QUERY__ = {
      disponibili: true,
      righe: [
        { giorno: oggi, origine: 'a_mano', totale_cents: 45050, scontrini: 38 },
        { giorno: oggi, origine: 'cassa', totale_cents: 10000, scontrini: null },
      ],
    };
    const s = accendi(P);
    await aspetta(() => !!s.radice.querySelector('[data-testid="banco-elenco"]'));
    const t = testoVisibile(s.radice);
    const righe = s.radice.querySelectorAll('[data-testid="banco-elenco"] tbody tr').length;
    const aiuto = s.radice.querySelector('#banco-giorno-aiuto')?.textContent;
    s.smonta();
    expect(t).toMatch(/quelle scritte a mano no/);
    expect(righe).toBe(2);
    expect(t).toMatch(/550,50/);
    expect(t).toMatch(/Scritto da te/);
    expect(t).toMatch(/Dalla cassa/);
    expect(aiuto, 'oggi è già scritto: salvando si aggiorna').toMatch(/già scritto/);
  }, 120000);

  it('un incasso scritto male si ferma sul campo, prima di arrivare al database', async () => {
    const P = (await monta('app/seller/vendite-al-banco/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = { disponibili: true, righe: [] };
    g.__MUTAZIONI_VERE__ = true;
    g.__MUTAZIONI_IN_VOLO__ = [];
    const s = accendi(P);
    await aspetta(() => !!s.radice.querySelector('[data-testid="banco-modulo"]'));
    await act(async () => { scrivi(s.radice.querySelector('#banco-incasso') as HTMLInputElement, 'quattrocento'); });
    await act(async () => { (s.radice.querySelector('[data-testid="banco-modulo"]') as HTMLFormElement).requestSubmit(); });
    await act(async () => { await Promise.allSettled(g.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]); });
    const aiuto = s.radice.querySelector('#banco-incasso-aiuto')?.textContent;
    const invalido = s.radice.querySelector('#banco-incasso')?.getAttribute('aria-invalid');
    const vuoto = s.radice.querySelector('[data-testid="banco-vuoto"]');
    s.smonta();
    expect(aiuto).toMatch(/per esempio 450 oppure 450,50/);
    expect(invalido).toBe('true');
    expect(vuoto).not.toBeNull();
  }, 120000);

  it('prima della migrazione non mostra il modulo', async () => {
    const P = (await monta('app/seller/vendite-al-banco/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = { disponibili: false, righe: [] };
    const s = accendi(P);
    await aspetta(() => !!s.radice.querySelector('[data-testid="banco-non-attivo"]'));
    const modulo = s.radice.querySelector('[data-testid="banco-modulo"]');
    s.smonta();
    expect(modulo).toBeNull();
  }, 120000);
});

describe('la pagina «Persone del negozio»', () => {
  it('dice in cima che nessuno riceve un’email; si archivia, non si cancella', async () => {
    const P = (await monta('app/seller/persone/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('persone')
        ? { disponibili: true, persone: [
            { id: 'p1', email: 'marta@forno.it', stato: 'invitato', invitato_il: '2026-12-04T20:00:00Z' },
            { id: 'p2', email: 'luca@forno.it', stato: 'archiviato', invitato_il: '2026-12-04T20:01:00Z' },
          ] }
        : { numeriDisponibili: true, haVenduto: true, dichiarati: { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: 3 }, fondamenta: vuote };
    g.__MUTAZIONI__ = [];
    const s = accendi(P);
    await aspetta(() => !!s.radice.querySelector('[data-testid="persone-elenco"]'));
    const avviso = s.radice.querySelector('[data-testid="persone-avviso"]')?.textContent ?? '';
    const t = testoVisibile(s.radice);
    const bottoni = [...s.radice.querySelectorAll('[data-testid="persone-elenco"] button')].map((b) => b.textContent);
    await act(async () => { (s.radice.querySelector('[data-testid="persone-elenco"] li[data-stato="invitato"] button') as HTMLButtonElement).click(); });
    const scritto = (g.__MUTAZIONI__ as unknown[]).slice();
    s.smonta();
    expect(avviso).toMatch(/nessuno riceve un’email/);
    expect(t).toMatch(/lavorate in 3/);
    expect(t).toMatch(/2 su 20/);
    expect(bottoni.join(' ')).not.toMatch(/Elimina|Cancella/);
    expect(scritto).toEqual([{ id: 'p1', stato: 'archiviato' }]);
  }, 120000);

  it('un’email scritta male si ferma sul campo; a venti persone il campo si chiude', async () => {
    const P = (await monta('app/seller/persone/page.tsx')).default as Pagina;
    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('persone') ? { disponibili: true, persone: [] } : undefined;
    g.__MUTAZIONI_VERE__ = true;
    g.__MUTAZIONI_IN_VOLO__ = [];
    const s = accendi(P);
    await aspetta(() => !!s.radice.querySelector('[data-testid="persone-modulo"]'));
    await act(async () => { scrivi(s.radice.querySelector('#persone-email') as HTMLInputElement, 'marta@'); });
    await act(async () => { (s.radice.querySelector('[data-testid="persone-modulo"]') as HTMLFormElement).requestSubmit(); });
    await act(async () => { await Promise.allSettled(g.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]); });
    const aiuto = s.radice.querySelector('#persone-email-aiuto')?.textContent;
    const vuoto = s.radice.querySelector('[data-testid="persone-vuoto"]');
    s.smonta();
    expect(aiuto).toMatch(/Scrivi un’email intera/);
    expect(vuoto).not.toBeNull();

    g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
      chiave(o).includes('persone')
        ? { disponibili: true, persone: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, email: `p${i}@forno.it`, stato: i < 5 ? 'archiviato' : 'invitato', invitato_il: '2026-12-04T20:00:00Z' })) }
        : undefined;
    const pieno = accendi(P);
    await aspetta(() => !!pieno.radice.querySelector('[data-testid="persone-elenco"]'));
    const chiuso = (pieno.radice.querySelector('#persone-email') as HTMLInputElement).disabled;
    const testo = testoVisibile(pieno.radice);
    pieno.smonta();
    expect(chiuso).toBe(true);
    expect(testo).toMatch(/archiviate comprese: è il massimo/);
  }, 120000);
});
