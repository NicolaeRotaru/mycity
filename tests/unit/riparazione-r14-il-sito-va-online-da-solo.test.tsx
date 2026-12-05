import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SitoPronto from '@/components/seller/lavoro-consegnato/SitoPronto';
import AnteprimaServizio from '@/components/seller/AnteprimaServizio';
import { sitoConsegnatoDi } from '@/lib/agenzia/lavoro-consegnato/registro';
import { CAFFE_DI_PIACENZA_ID } from '@/lib/agenzia/lavoro-consegnato/siti';
import { leggiBozzaSalvata } from '@/lib/agenzia/bozza-sito-ad';
import { offertaSuMisura } from '@/lib/agenzia/offerta-su-misura';
import { SchedaInArrivo } from '@/lib/agenzia/scheda-cliente';
import { accessoDopoIlPreventivoTemplate } from '@/lib/email/templates';
import { COMPITO } from '@/lib/agenti/compito';
import socialSdg from '@/lib/agenzia/lavoro-consegnato/sdg/social.json';

/**
 * 5/12/2026 — PRIMA DEL SÌ NON PROMETTIAMO «NIENTE VA ONLINE SENZA IL TUO SÌ».
 *
 * Nel link del preventivo (il riquadro «Il sito è già pronto»), nella bozza del sito, nell'offerta su misura,
 * nell'email dopo il sì, nel compito dell'AD e nel post di SDG dicevamo al titolare che niente esce senza la sua
 * conferma. La regola firmata (agenzia.lavoro-all-accettazione, Nicola 28/11) dice il contrario: dopo il sì il sito
 * va online da solo appena è pronto, senza un'anteprima da approvare; in anteprima arrivano solo i post. La prova
 * disegna i componenti veri e legge i testi veri: nessuna promessa, e al suo posto la frase vera.
 */

/** La promessa: niente esce senza la conferma del titolare. */
const PROMESSA = /senza il tuo s[iì]|prima che (il sito )?vada online|in pubblico va solo|ogni cosa ti arriva in anteprima|con l'anteprima da approvare/i;

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const SITO = sitoConsegnatoDi(CAFFE_DI_PIACENZA_ID)!.sito;
const pronto = (stato: 'online' | 'da_pubblicare') =>
  testo(renderToStaticMarkup(createElement(SitoPronto, {
    sito: { ...SITO, stato, indirizzo: stato === 'online' ? 'https://caffe-di-piacenza.vercel.app' : null },
    versione: 'business',
    attivita: 'Caffè di Piacenza',
  })));

const ID = '0de1905e-7000-4000-8000-000000000001';
const BOZZA_AD = leggiBozzaSalvata({
  tipo: 'bozza-sito',
  id_attivita: ID,
  scritta_il: '2026-12-01T09:00:00Z',
  sezioni: {
    chi_siamo: { testo: 'Un bar di quartiere, con le colazioni fatte in casa ogni mattina.', stato: 'da_confermare' },
    cosa_offriamo: { testo: 'Colazioni, pranzi veloci e aperitivi con prodotti del territorio.', stato: 'da_confermare' },
    dove_siamo: { testo: 'In via Roma 10 a Piacenza, aperti dal lunedì al sabato.', stato: 'da_confermare' },
    contatti: { testo: 'Telefono e WhatsApp per prenotare un tavolo o una torta.', stato: 'da_confermare' },
  },
});

describe('il riquadro «Il sito è già pronto» nel link del preventivo', () => {
  it('non ancora pubblicato: dice che dopo il sì va online senza aspettare i controlli', () => {
    const t = pronto('da_pubblicare');
    expect(t).toContain('Da controllare insieme:');
    expect(t, 'promette ancora che niente va online senza il sì').not.toMatch(PROMESSA);
    expect(t).toContain('Dopo il tuo sì va online appena è pronto, senza aspettare questi controlli: li sistemiamo insieme anche dopo.');
  });

  it('già online: non dice che deve ancora andare online', () => {
    const t = pronto('online');
    expect(t).toContain('Puoi già navigarlo qui sotto.');
    expect(t, 'sotto il sito già online promette ancora che niente va online senza il sì').not.toMatch(PROMESSA);
    expect(t).toContain('Il sito è già online: questi li sistemiamo insieme.');
    expect(t).not.toContain('Dopo il tuo sì va online');
  });
});

describe('la bozza del sito scritta dall’AD', () => {
  it('non promette che il sito aspetta la conferma dei testi', () => {
    expect(BOZZA_AD).not.toBeNull();
    const t = testo(renderToStaticMarkup(createElement(AnteprimaServizio, { id: 'sito_web', nome: 'Ora del Gusto', tipo: 'bar', giorno: '2026-12-01', bozzaAd: BOZZA_AD })));
    expect(t, 'la bozza promette ancora che niente va online senza il sì').not.toMatch(PROMESSA);
    expect(t).toContain('Ogni testo è da confermare: si cambia quando vuoi, anche dopo che il sito è online.');
    expect(t).toContain('Va online appena è pronto, senza aspettare che confermi i testi: li sistemiamo con te anche dopo.');
  });
});

describe('gli altri testi che arrivano al titolare', () => {
  it('l’offerta su misura del sito nuovo', () => {
    const scheda = SchedaInArrivo.parse({
      tipo: 'scheda-cliente',
      id_attivita: ID,
      campi: { indirizzo: { valore: 'Via Roma 10, Piacenza', stato: 'confermato', fonte: 'https://example.org' } },
    });
    const o = offertaSuMisura({ nome: 'Ora del Gusto', tipo: 'bar', sito: null, giudizioSito: null, scheda, dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: null } });
    const sito = o.proposte.find((x) => x.id === 'sito-nuovo');
    expect(sito?.perche).toBe('Non hai un sito tuo, e i dati per farlo li abbiamo già trovati.');
  });

  it('l’email dopo il sì al preventivo', () => {
    const { html } = accessoDopoIlPreventivoTemplate({ negozio: 'Ora del Gusto', link: 'https://example.org/entra' });
    expect(html).not.toMatch(PROMESSA);
    expect(html).toContain('sulla tua vetrina va solo quello che confermi tu');
  });

  it('il compito dell’AD che scrive per il venditore', () => {
    expect(COMPITO).not.toMatch(PROMESSA);
    expect(COMPITO).toContain('i post arrivano in anteprima da approvare, il sito va online appena è pronto');
  });

  it('il post di presentazione di SDG', () => {
    const tutto = JSON.stringify(socialSdg);
    expect(tutto).not.toMatch(PROMESSA);
    expect(tutto).toContain('i post ti arrivano in anteprima su WhatsApp prima di uscire, e li approvi tu');
  });
});
