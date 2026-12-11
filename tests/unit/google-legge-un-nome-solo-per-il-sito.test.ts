/**
 * 11/12/2026 — GOOGLE LEGGEVA DUE NOMI DIVERSI PER LO STESSO SITO, E SULLA HOME NESSUNO.
 *
 * Google sceglie il nome da mostrare sopra un risultato leggendo l'etichetta
 * `WebSite` (dati strutturati schema.org) sulla home. La nostra home non ne
 * aveva: c'era solo l'`OnlineStore` del layout, che diceva «MyCity Piacenza»,
 * mentre l'anteprima dei link (openGraph siteName) diceva «MyCity». Due nomi a
 * mano in due righe diverse, nessuna etichetta dove Google la cerca.
 *
 * Adesso il nome vive in `lib/seo/nome-del-sito.ts`: la home ci prende il
 * WebSite, il layout ci prende l'OnlineStore e il siteName.
 *
 * Questa prova ESEGUE le due funzioni con le variabili della produzione e
 * controlla che dicano lo stesso nome e lo stesso indirizzo, mai «localhost».
 * In più controlla che home e layout le usino davvero, senza una copia a mano.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { DOMINIO_PUBBLICO } from '@/lib/env';
import {
  NOME_DEL_SITO,
  NOME_DEL_SITO_ESTESO,
  datiStrutturatiDelSito,
  datiStrutturatiDelNegozioOnline,
} from '@/lib/seo/nome-del-sito';

const VARIABILI = [
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL',
  'NEXT_PUBLIC_VERCEL_URL',
  'NEXT_PUBLIC_VERCEL_ENV',
  'VERCEL_ENV',
  'VERCEL',
  'NODE_ENV',
] as const;

/** Riscrive l'ambiente da zero: esistono solo le variabili passate qui. */
function ambiente(valori: Partial<Record<(typeof VARIABILI)[number], string>>) {
  for (const k of VARIABILI) vi.stubEnv(k, undefined);
  for (const [k, v] of Object.entries(valori)) vi.stubEnv(k, v);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('il nome con cui il sito si presenta a Google', () => {
  it('la home porta un WebSite di nome «MyCity», con la variante «MyCity Piacenza»', () => {
    ambiente({ NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'production' });

    const sito = datiStrutturatiDelSito();

    expect(sito['@context']).toBe('https://schema.org');
    expect(sito['@type']).toBe('WebSite');
    expect(sito.name).toBe('MyCity');
    expect(sito.alternateName).toBe('MyCity Piacenza');
    // Google ha tolto la casella di ricerca nel risultato: niente markup morto.
    expect(sito).not.toHaveProperty('potentialAction');
  });

  it('in produzione, anche senza nessuna variabile, il WebSite non nomina mai localhost', () => {
    ambiente({ NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: 'production' });

    const { url } = datiStrutturatiDelSito();

    expect(url).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(url).toBe(DOMINIO_PUBBLICO);
  });

  it("WebSite e OnlineStore dicono lo stesso nome e lo stesso indirizzo, dalla stessa fonte", () => {
    ambiente({ NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://esempio-del-sito.it' });

    const sito = datiStrutturatiDelSito();
    const negozio = datiStrutturatiDelNegozioOnline();

    expect(negozio['@type']).toBe('OnlineStore');
    expect(negozio.name).toBe(sito.name);
    expect(negozio.alternateName).toBe(sito.alternateName);
    expect(negozio.name).toBe(NOME_DEL_SITO);
    expect(negozio.alternateName).toBe(NOME_DEL_SITO_ESTESO);
    expect(negozio.url).toBe(sito.url);
    expect(sito.url).toBe('https://esempio-del-sito.it');
  });

  it('la home usa il WebSite della casa unica e il layout ne prende OnlineStore e siteName', () => {
    const home = readFileSync('app/page.tsx', 'utf8');
    const layout = readFileSync('app/layout.tsx', 'utf8');

    expect(home).toMatch(/JSON\.stringify\(datiStrutturatiDelSito\(\)\)/);
    expect(layout).toMatch(/const orgSchema = datiStrutturatiDelNegozioOnline\(\{ url: APP_URL \}\)/);
    expect(layout).toMatch(/siteName: NOME_DEL_SITO,/);
    // Nessuna copia a mano del nome rimasta nei dati strutturati o nel siteName.
    expect(layout).not.toMatch(/'@type':\s*'OnlineStore'/);
    expect(layout).not.toMatch(/siteName:\s*'/);
  });
});
