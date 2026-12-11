// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { disegna, scrivi, aspetta } from './aiuti/cabina-admin';
import { MessaggioDelNegozio, TESTO_MAX } from '@/lib/ad/richieste-dei-negozi';
import {
  DatiCompilaInAutomatico,
  GOOGLE_MAX,
  LINK_MAX,
  NOME_MAX,
  eUnLinkDiGoogle,
  testoDellaRichiesta,
} from '@/lib/seller/compila-in-automatico';

/**
 * «Compila in automatico» (Nicola, 11/12/2026 10:20): nome e posizione Google obbligatori, sito e social facoltativi.
 * La finestra manda una richiesta all'AD dalla porta di «Scrivi all'AD», e non parte se manca un obbligatorio.
 */

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children) }));

import CompilaInAutomatico from '@/components/seller/CompilaInAutomatico';

describe('il link di Google', () => {
  it.each([
    'https://maps.app.goo.gl/AbC123xyz',
    'https://www.google.com/maps/place/Pane+Quotidiano/@45.05,9.69,17z',
    'https://www.google.it/maps/place/Forno',
    'https://www.google.co.uk/maps/place/Forno',
    'https://maps.google.it/?cid=1',
    'https://maps.google.com/?cid=123',
    'https://goo.gl/maps/abc',
    'https://g.page/forno-piacenza',
    'https://share.google/abc123',
    'https://g.co/kgs/abc',
    'maps.app.goo.gl/AbC123xyz',
  ])('accetta %s', (link) => expect(eUnLinkDiGoogle(link)).toBe(true));

  it.each([
    'https://www.google.com/search?q=forno',
    'https://maps.app.goo.gl.truffa.com/abc',
    'https://truffa.com/maps/google',
    'https://www.facebook.com/forno',
    'via Roma 12, Piacenza',
    'javascript:alert(1)',
    'https://google.us.com/maps',
    'https://google.it.com/maps',
    'https://maps.google.it.com/x',
    'https://google.com@truffa.it/maps',
    'https://maps.app.goo.gl\\@truffa.it/x',
    'https://maps.app.goo.gl/x truffa',
    '',
  ])('rifiuta «%s»', (link) => expect(eUnLinkDiGoogle(link)).toBe(false));
});

describe('i campi', () => {
  it('nome e posizione Google sono obbligatori', () => {
    const r = DatiCompilaInAutomatico.safeParse({ nome: '', google: '', sito: '', instagram: '', facebook: '' });
    expect(r.success).toBe(false);
    const campi = r.success ? [] : r.error.issues.map((i) => i.path[0]);
    expect(campi).toContain('nome');
    expect(campi).toContain('google');
  });

  it('sito e social si possono lasciare vuoti', () => {
    const r = DatiCompilaInAutomatico.safeParse({ nome: 'Pane Quotidiano', google: 'https://maps.app.goo.gl/x' });
    expect(r.success).toBe(true);
  });

  it('un sito scritto male non passa, uno senza https sì', () => {
    const base = { nome: 'Pane Quotidiano', google: 'https://maps.app.goo.gl/x' };
    expect(DatiCompilaInAutomatico.safeParse({ ...base, sito: 'non ho il sito' }).success).toBe(false);
    expect(DatiCompilaInAutomatico.safeParse({ ...base, sito: 'www.panequotidiano.it' }).success).toBe(true);
  });

  it('Instagram senza @ è un nome, non un sito', () => {
    const r = DatiCompilaInAutomatico.parse({ nome: 'Pane Quotidiano', google: 'https://maps.app.goo.gl/x', instagram: 'pane.quotidiano' });
    expect(r.instagram).toBe('https://instagram.com/pane.quotidiano');
    const link = DatiCompilaInAutomatico.parse({ nome: 'Pane Quotidiano', google: 'https://maps.app.goo.gl/x', instagram: 'instagram.com/pq' });
    expect(link.instagram).toBe('instagram.com/pq');
  });

  it('Instagram con la @ diventa il link del profilo', () => {
    const r = DatiCompilaInAutomatico.parse({ nome: 'Pane Quotidiano', google: 'https://maps.app.goo.gl/x', instagram: '@pane.quotidiano' });
    expect(r.instagram).toBe('https://instagram.com/pane.quotidiano');
  });
});

describe('il testo che arriva all\'AD', () => {
  it('nel caso più lungo entra nella porta di «Scrivi all\'AD»', () => {
    // Senza https: il link si allunga di 8 caratteri quando lo scriviamo noi (collaudo dell'11/12).
    const lungo = (n: number) => `maps.app.goo.gl/${'a'.repeat(n - 'maps.app.goo.gl/'.length)}`;
    const dati = DatiCompilaInAutomatico.parse({
      nome: 'N'.repeat(NOME_MAX),
      google: lungo(GOOGLE_MAX),
      sito: `${'s'.repeat(LINK_MAX - 3)}.it`,
      instagram: `instagram.com/${'i'.repeat(LINK_MAX - 14)}`,
      facebook: `${'f'.repeat(LINK_MAX - 3)}.it`,
    });
    const testo = testoDellaRichiesta(dati);
    expect(testo.length).toBeLessThanOrEqual(TESTO_MAX);
    expect(MessaggioDelNegozio.safeParse({ testo }).success).toBe(true);
  });

  it('porta tutti i dati e dice cosa manca', () => {
    const testo = testoDellaRichiesta(
      DatiCompilaInAutomatico.parse({ nome: 'Pane Quotidiano', google: 'maps.app.goo.gl/x', instagram: '@pq' }),
    );
    expect(testo).toContain('Nome del negozio: Pane Quotidiano');
    expect(testo).toContain('Posizione su Google: https://maps.app.goo.gl/x');
    expect(testo).toContain('Instagram: https://instagram.com/pq');
    expect(testo).toContain('Sito web: non ce l\'ho');
  });
});

describe('la finestra', () => {
  let chiudi: (() => void) | null = null;
  afterEach(() => {
    chiudi?.();
    chiudi = null;
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  const clicca = async (el: Element | null | undefined) => {
    expect(el).toBeTruthy();
    await act(async () => { (el as HTMLElement).click(); });
    await aspetta();
  };
  const campo = (etichetta: string) =>
    Array.from(document.querySelectorAll('label')).find((l) => l.textContent?.startsWith(etichetta))?.htmlFor;
  const input = (etichetta: string) => document.getElementById(campo(etichetta) ?? '') as HTMLInputElement;
  const manda = () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Manda all'));

  it('senza la posizione Google non parte niente', async () => {
    const fetchFinto = vi.fn();
    vi.stubGlobal('fetch', fetchFinto);
    const r = await disegna(createElement(CompilaInAutomatico, { nomeAttuale: 'Pane Quotidiano' }));
    chiudi = r.chiudi;
    await clicca(r.host.querySelector('[data-testid="apri-compila-in-automatico"]'));
    expect(input('Nome del negozio').value, 'il nome si riprende dal negozio').toBe('Pane Quotidiano');
    await clicca(manda());
    expect(fetchFinto).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Incolla il link del negozio su Google Maps.');
  });

  it('con nome e posizione manda la richiesta all\'AD e lo dice', async () => {
    const fetchFinto = vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { id: 'r1' } }), { status: 201 }));
    vi.stubGlobal('fetch', fetchFinto);
    const r = await disegna(createElement(CompilaInAutomatico, { nomeAttuale: '' }));
    chiudi = r.chiudi;
    await clicca(r.host.querySelector('[data-testid="apri-compila-in-automatico"]'));
    await scrivi(input('Nome del negozio'), 'Pane Quotidiano');
    await scrivi(input('Posizione su Google Maps'), 'https://maps.app.goo.gl/AbC123');
    await scrivi(input('Instagram'), '@panequotidiano');
    await clicca(manda());
    expect(fetchFinto).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFinto.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/seller/scrivi-all-ad');
    expect(init.method).toBe('POST');
    const testo = (JSON.parse(String(init.body)) as { testo: string }).testo;
    expect(testo).toContain('Posizione su Google: https://maps.app.goo.gl/AbC123');
    expect(testo).toContain('Instagram: https://instagram.com/panequotidiano');
    expect(document.querySelector('[data-testid="compila-mandata"]')?.textContent).toContain('Richiesta arrivata');
    expect(document.activeElement?.getAttribute('data-testid'), 'il fuoco resta nella finestra, sulla conferma').toBe('compila-mandata');

    // Riaperta, un clic solo non rimanda la stessa richiesta: il link di Google va riscritto.
    await clicca(Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Chiudi'));
    await clicca(r.host.querySelector('[data-testid="apri-compila-in-automatico"]'));
    expect(input('Posizione su Google Maps').value).toBe('');
    await clicca(manda());
    expect(fetchFinto).toHaveBeenCalledTimes(1);
  });

  it('se la porta dice di no, il negozio legge il perché', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: 'CONFLICT', message: 'Hai già 5 richieste aperte.' } }), { status: 409 })));
    const r = await disegna(createElement(CompilaInAutomatico, { nomeAttuale: 'Pane Quotidiano' }));
    chiudi = r.chiudi;
    await clicca(r.host.querySelector('[data-testid="apri-compila-in-automatico"]'));
    await scrivi(input('Posizione su Google Maps'), 'https://maps.app.goo.gl/AbC123');
    await clicca(manda());
    expect(document.querySelector('[data-testid="compila-mandata"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  });
});
