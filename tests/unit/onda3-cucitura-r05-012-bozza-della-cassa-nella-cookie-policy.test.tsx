import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * CUC-R05-012 — La bozza della cassa (`mc_checkout_draft`, app/checkout/page.tsx) tiene nel browser
 * nome, indirizzo e telefono di chi compila la cassa da ospite e va ad accedere: da «Ordina» nella
 * memoria del browser, dal link «Ho già un account» solo nella scheda. La cookie policy elencava gli
 * altri dati che il sito salva nel browser (mc_sid, mc_notifiche_spente_all_uscita…) ma non questa,
 * che è proprio quella coi dati di contatto. Qui si disegna la pagina vera e si legge la riga.
 */

vi.mock('@/components/CookieBanner', () => ({ openConsentBanner: () => {} }));

const leggi = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

async function rigaDellaPolicy(nome: string): Promise<{ celle: string[]; tabella: number }> {
  const { default: CookiesPage } = await import('@/app/cookies/page');
  const html = renderToStaticMarkup(createElement(CookiesPage));
  const tabelle = html.split('<table').slice(1);
  for (let i = 0; i < tabelle.length; i++) {
    for (const tr of tabelle[i].match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
      const celle = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/g) ?? []).map((td) =>
        td.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim(),
      );
      if (celle[0] === nome) return { celle, tabella: i };
    }
  }
  return { celle: [], tabella: -1 };
}

describe('CUC-R05-012 — la cookie policy dichiara la bozza della cassa', () => {
  it('mc_checkout_draft sta fra i tecnici di prima parte, con cosa tiene, quando si cancella e dove sta', async () => {
    const { celle, tabella } = await rigaDellaPolicy('mc_checkout_draft');
    expect(celle, 'la tabella dei cookie tecnici deve avere la riga mc_checkout_draft').toHaveLength(4);
    expect(tabella, 'tecnico, sempre attivo: prima tabella').toBe(0);
    const [, finalita, durata, fornitore] = celle;
    for (const dato of ['nome', 'indirizzo', 'telefono']) expect(finalita).toContain(dato);
    expect(finalita).toMatch(/Si cancella appena la cassa lo riprende/);
    expect(finalita).toMatch(/quando esci dall'account/);
    expect(finalita).toMatch(/«Ho già un account» sta solo nella scheda/);
    expect(durata).toMatch(/Finché la cassa non lo riprende/);
    expect(durata).toMatch(/sessione/);
    expect(fornitore).toBe('Prima parte (archivio locale o della scheda)');
  });

  it('la dichiarazione dice il vero: la cassa la scrive nelle due memorie e la toglie appena la riprende', () => {
    const cassa = leggi('app/checkout/page.tsx');
    expect(cassa).toMatch(/sessionStorage\.setItem\('mc_checkout_draft'/);
    expect(cassa).toMatch(/localStorage\.setItem\('mc_checkout_draft'/);
    expect(cassa).toMatch(/localStorage\.removeItem\('mc_checkout_draft'\);\s*sessionStorage\.removeItem\('mc_checkout_draft'\);/);
    // All'uscita dall'account la toglie il fornitore delle domande (ogni SIGNED_OUT).
    expect(leggi('components/providers/QueryProvider.tsx')).toMatch(/const BOZZA_DELLA_CASSA = 'mc_checkout_draft';/);
  });
});
