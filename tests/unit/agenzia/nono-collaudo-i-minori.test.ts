import { describe, expect, it } from 'vitest';
import { bozzaSito } from '@/lib/agenzia/contenuti-servizi';
import { offertaSuMisura } from '@/lib/agenzia/offerta-su-misura';
import { contieneIlCodiceDellaCorsa } from '@/lib/agenzia/sito-dal-pulsante';
import { GIA_A_POSTO } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import { cosaManca, FRASE_INDIRIZZO_NOSTRO } from '@/lib/agenzia/preventivo';
import type { SchedaCliente } from '@/lib/agenzia/scheda-cliente';
import type { BozzaSitoOrdine } from '@/lib/agenzia/sito-dell-ordine-ad';
import type { RisultatoSito } from '@/lib/agenzia/analisi';

/**
 * NONO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — I MINORI (10/12/2026).
 *
 * Le prove del collaudatore 8-A (zz-c8a-minori.test.ts: C8A-5, C8A-6) portate nel ramo, più quelle delle altre cure
 * minori di questo giro. Ognuna è rossa su e4b5fdd.
 *  · A-4: la bozza del sito diceva «mycity-marketplace.com è l'indirizzo del sito che hai già: lo teniamo, e il sito
 *    nuovo va lì» quando il flusso 16 aveva trovato un indirizzo nostro (la vetrina o un sito fatto da noi).
 *  · A-5: il codice della corsa scritto con le cifre a larghezza piena (０-９, ａ-ｆ) sfuggiva al controllo.
 *  · B m-1: il link pubblico diceva «lo rifai dalla pagina «Sito web»» anche quando lì il pulsante è fermo per oggi.
 *    Adesso dice dove sta il pulsante, non quando si può premere.
 *  · M-3, l'offerta: la vetrina scritta come sito valeva come «sito suo» e l'offerta proponeva di rifarla.
 */

const NOSTRO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';
const VETRINA = 'https://www.mycity-marketplace.com/store/0de1905e-7000-4000-8000-0000000000bb';
const scheda = (sito: string) => ({ tipo: 'scheda-cliente', campi: { sito_ufficiale: { valore: sito, stato: 'confermato', fonte: 'google' } }, da_confermare: [] }) as unknown as SchedaCliente;

describe('A-4 (C8A-5) — la bozza del sito e un indirizzo nostro trovato dal flusso 16', () => {
  it.each([['un sito fatto da noi', NOSTRO], ['la vetrina su MyCity', VETRINA], ['un /sito/ a metà', 'https://www.mycity-marketplace.com/sito/']])(
    '%s: non dice «è l’indirizzo del sito che hai già»',
    (_c, indirizzo) => {
      const b = bozzaSito('Forno di Prova', 'forno' as never, scheda(indirizzo));
      expect(b.indirizzoEsistente, `«${b.indirizzo} è l’indirizzo del sito che hai già: lo teniamo, e il sito nuovo va lì»`).toBe(false);
      expect(b.indirizzo).not.toContain('mycity-marketplace.com');
    },
  );
  it('controprova: col sito suo confermato lo tiene', () => {
    const b = bozzaSito('Forno di Prova', 'forno' as never, scheda('https://www.fornodiprova.it'));
    expect(b.indirizzoEsistente).toBe(true);
    expect(b.indirizzo).toContain('fornodiprova.it');
  });
});

const CODICE = '3f2a9c4e-1b7d-4e8a-9c3f-0a1b2c3d4e5f';
const sitoCol = (testo: string): BozzaSitoOrdine => ({ origine: 'ad', fascia: 'base', sottotitolo: testo, pagine: [{ titolo: 'Home', percorso: '/', sezioni: [] }] as never, daConfermare: [], fonti: [], note: [], pubblicata: false });
const larghezzaPiena = (t: string) => t.replace(/[0-9a-f]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));

describe('A-5 (C8A-6) — il codice della corsa nei testi pubblici', () => {
  it.each([
    ['con i trattini', `Codice ${CODICE}`, true],
    ['maiuscolo', `Codice ${CODICE.toUpperCase()}`, true],
    ['con spazi invisibili', `Codice ${CODICE.split('').join('​')}`, true],
    ['cifre a larghezza piena (NFKC)', `Codice ${larghezzaPiena(CODICE)}`, true],
    ['cifre a larghezza piena e maiuscole', `Codice ${larghezzaPiena(CODICE).toUpperCase()}`, true],
    ['tagliato a metà (resta online un pezzo)', `Codice ${CODICE.slice(0, 24)}`, false],
  ] as const)('%s', (_c, testo, atteso) => {
    expect(contieneIlCodiceDellaCorsa(sitoCol(testo), CODICE)).toBe(atteso);
  });
});

describe('B m-1 — il link pubblico dice dove sta il pulsante, non quando si può premere', () => {
  it('la frase dice la pagina e il pannello', () => {
    // Decimo collaudo (B m-2): non promette più un pulsante, che il negozio tornato in attesa in quella pagina non ha.
    expect(GIA_A_POSTO.dalPannello).toBe('La pagina «Sito web» del tuo pannello MyCity dice se e quando si può rifare.');
    expect(GIA_A_POSTO.dalPannello).not.toMatch(/pulsante/i);
  });
  it('non promette che lo rifai adesso', () => {
    expect(GIA_A_POSTO.dalPannello).not.toMatch(/lo rifai|puoi rifarlo|quando vuoi|adesso|subito/i);
  });
});

const sitoMisurato = (url: string): RisultatoSito => ({ url, fonte: 'Google PageSpeed Insights', fatta_il: '2026-11-25T10:00:00.000Z', velocita: 30, seo: 50, accessibilita: 60, secondiPerVedere: 7, daSistemare: [] }) as unknown as RisultatoSito;
const base = (website: string) => ({ nome: 'Forno di Prova', tipo: 'artigiano' as const, dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: { instagram: 'forno', website } } });
const sitoDaRifare = (o: ReturnType<typeof offertaSuMisura>) => o.proposte.filter((p) => p.servizio === 'sito_web' && (p.id === 'sito-rifatto' || p.id === 'sito-valorizzato'));

describe('M-3 — l’offerta e la vetrina scritta come sito', () => {
  it.each([['la vetrina', VETRINA], ['un sito fatto da noi', NOSTRO], ['un /sito/ senza le 8 cifre', 'https://www.mycity-marketplace.com/sito/forno-di-prova']])(
    '%s: niente «Rifacciamo il tuo sito», e il sito nuovo si propone',
    (_c, website) => {
      const o = offertaSuMisura({ ...base(website), sito: sitoMisurato(website) });
      expect(sitoDaRifare(o)).toEqual([]);
      expect(o.proposte.some((p) => p.id === 'sito-nuovo'), JSON.stringify(o.proposte.map((p) => p.id))).toBe(true);
    },
  );
  it('controprova: col sito suo fatto da altri, lento, l’offerta propone di rifarlo', () => {
    const o = offertaSuMisura({ ...base('https://www.fornodiprova.it'), sito: sitoMisurato('https://www.fornodiprova.it') });
    expect(sitoDaRifare(o).length).toBe(1);
  });
  it('il preventivo dice cosa è l’indirizzo scritto, vetrina o sito fatto da noi', () => {
    // Come lo chiama leggiPreventivo: i canali senza l'indirizzo nostro, e quale dei due era.
    const riga = (n: 'sito' | 'vetrina-sua' | 'vetrina-altrui' | 'pagina' | null) => cosaManca({ storeLogo: null, storeMedia: [], prodotti: [], socials: { instagram: 'forno' }, indirizzoNostroScritto: n } as never).find((r) => r.id === 'sito_web');
    expect(riga('vetrina-sua')?.perche).toEqual(['La tua attività non ha ancora un sito web suo.', FRASE_INDIRIZZO_NOSTRO['vetrina-sua']]);
    // Decimo collaudo (B M-1): la vetrina di un altro e le altre pagine di MyCity hanno la loro frase.
    expect(riga('vetrina-altrui')?.perche).toEqual(['La tua attività non ha ancora un sito web suo.', FRASE_INDIRIZZO_NOSTRO['vetrina-altrui']]);
    expect(riga('pagina')?.perche).toEqual(['La tua attività non ha ancora un sito web suo.', FRASE_INDIRIZZO_NOSTRO.pagina]);
    expect(riga('sito')?.perche).toEqual(['La tua attività non ha ancora un sito web suo.', FRASE_INDIRIZZO_NOSTRO.sito]);
    expect(riga(null)?.perche).toEqual(['La tua attività non ha ancora un sito web suo.']);
  });
});
