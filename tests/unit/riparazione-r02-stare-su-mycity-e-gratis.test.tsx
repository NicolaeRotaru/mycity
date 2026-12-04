import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 4/12/2026 — STARE SU MYCITY È GRATIS: NESSUN CANONE CHE ARRIVA DOPO IL PRIMO INCASSO.
 *
 * Su sette pagine, Termini compresi, ai negozi dicevamo «Nessun canone finché non incassi con
 * MyCity»: letta da un negoziante vuol dire «un canone c'è, parte quando incasso». Dal 2/12 non è
 * così: stare su MyCity è gratis (lib/agenzia/solo-mycity.ts; Nicola, 1/12: «My City è gratuita,
 * sono i servizi che offriamo a avere dei costi») e l'abbonamento da 50 € al mese è spento
 * (ABBONAMENTO_NEGOZI_ACCESO = false: la cassa dell'abbonamento lo rifiuta). Si paga solo la
 * commissione sul venduto.
 *
 * Tutte le pagine leggono la frase da app/seller/earnings/commissione.ts: la prova guarda la frase
 * e alcune delle pagine vere che la stampano (Termini, /sell, /come-funziona, il modulo per
 * chiedere di vendere, la spiegazione di Guadagni).
 */

vi.mock('@/components/StoreLocationPickerLazy', () => ({ default: () => null }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));

/** Un canone promesso a dopo: «finché non incassi», «dopo il primo incasso». */
const CANONE_RIMANDATO = /finch[eé]\s+non\s+incass|canone[^.]*(dopo|primo)[^.]*incass|incass[^.]*\bcanone\b/i;

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

afterEach(() => {
  vi.restoreAllMocks();
});

function diceCheEGratis(t: string, dove: string) {
  expect(t, `${dove}: promette ancora un canone che arriva dopo il primo incasso`).not.toMatch(CANONE_RIMANDATO);
  expect(t, `${dove}: non dice che stare su MyCity è gratis`).toContain('Stare su MyCity è gratis, senza canone.');
}

describe('con l’abbonamento spento, ai negozi diciamo che stare su MyCity è gratis', () => {
  it('l’interruttore dell’abbonamento è spento (il caso che le pagine mostrano oggi)', async () => {
    const { ABBONAMENTO_NEGOZI_ACCESO } = await import('@/lib/funzioni-al-lancio');
    expect(ABBONAMENTO_NEGOZI_ACCESO).toBe(false);
  });

  it('la frase del prezzo e la frase del canone', async () => {
    const m = await import('@/app/seller/earnings/commissione');
    diceCheEGratis(m.frasePrezzoNegozi(false), 'frasePrezzoNegozi');
    diceCheEGratis(m.FRASE_PREZZO_NEGOZI, 'FRASE_PREZZO_NEGOZI');
    diceCheEGratis(m.CANONE_NEGOZI, 'CANONE_NEGOZI');
    // La commissione resta detta, accanto: gratis non vuol dire «niente commissione».
    expect(m.FRASE_PREZZO_NEGOZI).toContain(`${m.COMMISSIONE_PERCENTO}% solo su quello che vendi tramite MyCity`);
  });

  it('la spiegazione della pagina Guadagni', async () => {
    const m = await import('@/app/seller/earnings/commissione');
    const spiegazione = m.spiegazioneCommissione(false, false).map(m.testoIntero).join(' ');
    diceCheEGratis(spiegazione, 'Guadagni');
  });

  it('i Termini, al §9', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { default: TermsPage } = await import('@/app/terms/page');
    const t = testo(renderToStaticMarkup(createElement(TermsPage)));
    const p9 = t.slice(t.indexOf('9. Obblighi dei Venditori'), t.indexOf('10. Obblighi dei Rider'));
    expect(p9.length, 'la prova deve trovare il §9 dei Termini').toBeGreaterThan(100);
    diceCheEGratis(p9, 'Termini §9');
  });

  it('l’anteprima di /sell su Google e sui social', async () => {
    const { metadata } = await import('@/app/sell/layout');
    for (const a of [metadata.description, metadata.openGraph?.description, metadata.twitter?.description]) {
      diceCheEGratis(String(a), `anteprima di /sell «${String(a).slice(0, 40)}…»`);
    }
  });

  it('la pagina /come-funziona', async () => {
    const { default: ComeFunzionaPage } = await import('@/app/come-funziona/page');
    diceCheEGratis(testo(renderToStaticMarkup(createElement(ComeFunzionaPage))), '/come-funziona');
  });

  it('il modulo per chiedere di vendere', async () => {
    const { default: SellerApplicationForm } = await import('@/components/SellerApplicationForm');
    const t = testo(renderToStaticMarkup(createElement(SellerApplicationForm)));
    diceCheEGratis(t, 'modulo di /sell');
    // Con l'abbonamento spento il modulo non fa accettare nessun addebito mensile.
    expect(t).not.toMatch(/addebito mensile/i);
  });
});
