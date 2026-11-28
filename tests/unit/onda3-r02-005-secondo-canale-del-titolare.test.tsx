import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 28/11/2026 (onda 3, R02-005) — SENZA LA CASELLA VERA, L'UNICO RECAPITO ERA IL MODULO WEB.
 *
 * Finché NEXT_PUBLIC_TITOLARE_EMAIL_PRIVACY manca, informativa e cookie policy mandano al modulo
 * dei contatti. Le linee guida sulla trasparenza (WP260, art. 13.1.a GDPR) chiedono di preferenza
 * più canali: appena la sede (NEXT_PUBLIC_TITOLARE_INDIRIZZO) o la PEC ci sono, la posta e la PEC
 * sono canali veri e le due pagine li devono dire. Senza sede la posta non si inventa.
 * Pagine vere disegnate, variabili d'ambiente finte.
 */

vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));

const VARIABILI = [
  'NOME', 'INDIRIZZO', 'PIVA', 'REA', 'PEC', 'CAPITALE', 'EMAIL_PRIVACY', 'REFERENTE_PRIVACY',
  'EMAIL_DPO', 'EMAIL_RESI', 'EMAIL_RECLAMI', 'EMAIL_LEGALE', 'EMAIL_SICUREZZA', 'EMAIL_SEGNALAZIONI',
];

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

function conLeVariabili(valori: Record<string, string>) {
  for (const v of VARIABILI) vi.stubEnv(`NEXT_PUBLIC_TITOLARE_${v}`, '');
  for (const [k, v] of Object.entries(valori)) vi.stubEnv(`NEXT_PUBLIC_TITOLARE_${k}`, v);
  vi.resetModules();
}

async function informativa(): Promise<string> {
  const { default: PrivacyPage } = await import('@/app/privacy/page');
  return testo(renderToStaticMarkup(createElement(PrivacyPage)));
}

async function cookie(): Promise<string> {
  const { default: CookiesPage } = await import('@/app/cookies/page');
  return testo(renderToStaticMarkup(createElement(CookiesPage)));
}

/** Il testo della sezione dell'informativa che comincia col titolo dato, fino alla sezione dopo. */
function sezione(pagina: string, titolo: string, dopo: string): string {
  const da = pagina.indexOf(titolo);
  const a = pagina.indexOf(dopo, da + titolo.length);
  expect(da, `manca la sezione «${titolo}»`).toBeGreaterThanOrEqual(0);
  return pagina.slice(da, a < 0 ? undefined : a);
}

const SEDE = 'Via Prova 3, 29121 Piacenza (PC)';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('R02-005 · con la sede, informativa e cookie policy danno anche la posta', () => {
  it('IL CASO CHE ROMPEVA — sezione 1: accanto al modulo c’è l’indirizzo a cui scrivere per posta', async () => {
    conLeVariabili({ INDIRIZZO: SEDE });
    const s1 = sezione(await informativa(), '1. Titolare del trattamento', '2. Categorie di dati trattati');
    expect(s1).toContain(`Per posta: Nicolae Rotaru (MyCity), ${SEDE}`);
  });

  it('IL CASO CHE ROMPEVA — sezione 5: i diritti si esercitano anche per posta', async () => {
    conLeVariabili({ INDIRIZZO: SEDE });
    const s5 = sezione(await informativa(), "5. Diritti dell'interessato", '6. Misure di sicurezza');
    expect(s5).toContain(`per posta a Nicolae Rotaru (MyCity), ${SEDE}`);
  });

  it('IL CASO CHE ROMPEVA — cookie policy: oltre al modulo, la posta', async () => {
    conLeVariabili({ INDIRIZZO: SEDE });
    expect(await cookie()).toContain(`oppure per posta a Nicolae Rotaru (MyCity), ${SEDE}`);
  });

  it('con la PEC la cookie policy la offre, e la sezione 5 la dice come canale per i diritti', async () => {
    conLeVariabili({ PEC: 'titolare@pec.example.it' });
    expect(await cookie()).toMatch(/oppure alla PEC titolare@pec\.example\.it/);
    const s5 = sezione(await informativa(), "5. Diritti dell'interessato", '6. Misure di sicurezza');
    expect(s5).toMatch(/scrivendo alla PEC titolare@pec\.example\.it/);
  });

  it('controprova: senza sede la posta non c’è e nessun indirizzo viene inventato', async () => {
    conLeVariabili({});
    expect(await informativa()).not.toMatch(/per posta|Per posta/);
    expect(await cookie()).not.toMatch(/per posta/);
  });
});
