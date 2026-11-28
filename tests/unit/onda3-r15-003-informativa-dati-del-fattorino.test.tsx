import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * onda3 R15-003 — L'INFORMATIVA DICE TUTTI I DATI CHE I MODULI D'ISCRIZIONE CHIEDONO.
 *
 * L'elenco della sezione 2 era scritto sui documenti caricati, non sui campi dei moduli. Il modulo del
 * fattorino chiede anche data di nascita, codice fiscale, tipo di mezzo, targa e scadenze di patente e
 * polizza; la candidatura del negozio la data di nascita di chi lo gestisce. Un fattorino che chiede
 * «cosa avete di me» trovava un'informativa che non nominava metà dei dati che aveva dato (art. 13 GDPR).
 *
 * La prova parte dai moduli veri: ogni colonna del profilo che scrivono deve avere le sue parole nella
 * sezione 2 e una riga di conservazione nella tabella della sezione 3.
 */

vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));

const RADICE = process.cwd();
const sorgente = (file: string) => readFileSync(path.join(RADICE, file), 'utf8');

/** Le colonne che i moduli scrivono nel profilo, e come l'informativa le deve chiamare. */
const DATI_DEI_MODULI: Array<{ colonna: string; modulo: string; chi: RegExp; parole: RegExp }> = [
  { colonna: 'legal_birth_date', modulo: 'app/rider/onboarding/page.tsx', chi: /Rider/, parole: /data di nascita/i },
  { colonna: 'legal_fiscal_code', modulo: 'app/rider/onboarding/page.tsx', chi: /Rider/, parole: /codice fiscale/i },
  { colonna: 'rider_vehicle_type', modulo: 'app/rider/onboarding/page.tsx', chi: /Rider/, parole: /mezzo/i },
  { colonna: 'rider_vehicle_plate', modulo: 'app/rider/onboarding/page.tsx', chi: /Rider/, parole: /targa/i },
  { colonna: 'rider_license_expires_on', modulo: 'app/rider/onboarding/page.tsx', chi: /Rider/, parole: /scadenza[^<]*patente/i },
  { colonna: 'rider_insurance_expires_on', modulo: 'app/rider/onboarding/page.tsx', chi: /Rider/, parole: /polizza/i },
  { colonna: 'legal_birth_date', modulo: 'app/api/seller/apply/route.ts', chi: /Venditor/, parole: /data di nascita/i },
];

const testo = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, ' ');

async function informativa() {
  const { default: PrivacyPage } = await import('@/app/privacy/page');
  const html = renderToStaticMarkup(createElement(PrivacyPage));
  const inizio = html.indexOf('id="dati"');
  const fine = html.indexOf('id="finalita"');
  expect(inizio, 'la sezione 2 non c’è').toBeGreaterThan(-1);
  expect(fine).toBeGreaterThan(inizio);
  const voci = (html.slice(inizio, fine).match(/<li>[\s\S]*?<\/li>/g) ?? []).map(testo);
  const righe = (html.slice(fine).match(/<tr>[\s\S]*?<\/tr>/g) ?? []).map(testo);
  expect(voci.length, 'la sezione 2 senza voci: la prova non guarda niente').toBeGreaterThan(5);
  expect(righe.length, 'la tabella non c’è: la prova non guarda niente').toBeGreaterThan(5);
  return { voci, righe };
}

describe('onda3 R15-003 · l’informativa e i moduli d’iscrizione', () => {
  it('i moduli scrivono davvero queste colonne (se un modulo smette, la prova va aggiornata)', () => {
    for (const d of DATI_DEI_MODULI) expect(sorgente(d.modulo), `${d.modulo} non scrive ${d.colonna}`).toContain(d.colonna);
  });

  it('IL CASO CHE ROMPEVA — la sezione 2 nomina ogni dato che il fattorino e il negozio scrivono nel modulo', async () => {
    const { voci } = await informativa();
    for (const d of DATI_DEI_MODULI) {
      const voce = voci.find((v) => d.chi.test(v.split(':')[0]) && d.parole.test(v));
      expect(voce, `nessuna voce dei dati ${d.chi.source} nomina «${d.parole.source}» (${d.colonna}, ${d.modulo})`).toBeTruthy();
    }
  });

  it('IL CASO CHE ROMPEVA — la tabella dice quanto restano i dati del modulo, anche per una domanda respinta', async () => {
    const { righe } = await informativa();
    const riga = righe.find((r) => /Iscrizione di Venditori e Rider/i.test(r));
    expect(riga, 'nessuna riga di conservazione per i dati scritti nel modulo d’iscrizione').toBeTruthy();
    for (const parole of [/data di nascita/i, /codice fiscale/i, /targa/i, /mezzo/i, /patente/i, /polizza/i]) expect(riga).toMatch(parole);
    expect(riga).toMatch(/cancellazione dell'account/);
    expect(riga).toMatch(/respinta/);
  });
});
