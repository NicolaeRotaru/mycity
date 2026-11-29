// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * 29/11/2026 — OGNI CATEGORIA È UNA FINESTRA CHE SI APRE E SI CHIUDE.
 *
 * Nicola, su /admin/categories: «ogni categoria falla diventare una finestra che si apre e si chiude».
 * Prima ogni categoria era un modulo intero sempre aperto, e con le sottocategorie la pagina era un muro.
 *
 *  · all'arrivo le finestre sono chiuse: si vede il nome con le pastiglie, il modulo no;
 *  · un clic sul titolo apre la finestra di quella categoria sola;
 *  · le sottocategorie stanno dentro la finestra della principale, ognuna con la sua;
 *  · chiudere non butta quello che si è scritto, e la riga chiusa dice «Da salvare»;
 *  · «Apri tutte» e «Chiudi tutte» fanno quello che dicono.
 */
const mondo = vi.hoisted(() => ({ righe: [] as unknown[] }));

vi.mock('next-intl', () => import('./aiuti/finti/next-intl.mjs'));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children }: { href: string; children?: unknown }) => ce('a', { href }, children as never) };
});
vi.mock('sonner', () => ({ toast: { error: () => {}, success: () => {} } }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: async () => ({ data: mondo.righe, error: null }) }),
  },
}));

const { default: Pagina } = await import('@/app/admin/categories/page');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let c: HTMLDivElement;
const pausa = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function monta() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  c = document.createElement('div');
  document.body.appendChild(c);
  root = createRoot(c);
  await act(async () => root.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))));
  for (let i = 0; i < 6; i++) await pausa();
}
afterEach(async () => { await act(async () => root.unmount()); c.remove(); });

const riga = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, slug: name.toLowerCase(), name, icon: null, parent_id: null, sort_order: 0, featured: false, ...extra,
});
const scheda = (nome: string) => ([...c.querySelectorAll('article')].find((a) => a.getAttribute('aria-label') === nome) ?? null) as HTMLElement | null;
const titolo = (nome: string) => scheda(nome)!.querySelector(':scope > h2 button, :scope > h3 button') as HTMLButtonElement;
const corpo = (nome: string) => document.getElementById(titolo(nome).getAttribute('aria-controls')!) as HTMLElement;
const pulsante = (testo: string) => [...c.querySelectorAll('button')].find((b) => b.textContent?.trim() === testo) as HTMLButtonElement;
const clic = (b: HTMLElement) => act(async () => { b.click(); });

function treCategorie() {
  mondo.righe = [
    riga('abb', 'Abbigliamento', { icon: '👕', featured: true }),
    riga('abiti', 'Abiti & Gonne', { parent_id: 'abb' }),
    riga('acc', 'Accessori & Borse', { parent_id: 'abb', sort_order: 1 }),
    riga('gas', 'Gastronomia', { sort_order: 1, richiede_dichiarazioni_alimentari: true }),
  ];
}

describe('le categorie del pannello si aprono e si chiudono', () => {
  it('all arrivo sono chiuse: il nome e le pastiglie si vedono, il modulo no', async () => {
    treCategorie();
    await monta();
    for (const nome of ['Abbigliamento', 'Gastronomia']) {
      expect(scheda(nome), `la finestra di ${nome} non c'è`).not.toBeNull();
      expect(titolo(nome).getAttribute('aria-expanded'), `${nome} nasce aperta`).toBe('false');
      expect(corpo(nome).hidden, `il modulo di ${nome} si vede a finestra chiusa`).toBe(true);
    }
    const riassunto = titolo('Abbigliamento').textContent ?? '';
    expect(riassunto).toContain('Abbigliamento');
    expect(riassunto).toContain('2 sottocategorie');
    expect(riassunto).toContain('In evidenza');
    expect(titolo('Gastronomia').textContent).toContain('Alimenti');
  });

  it('il riassunto in cima conta giusto, anche al singolare', async () => {
    mondo.righe = [riga('abb', 'Abbigliamento'), riga('abiti', 'Abiti & Gonne', { parent_id: 'abb' })];
    await monta();
    expect(c.textContent).toContain('1 categoria principale, 1 sottocategoria');
    expect(titolo('Abbigliamento').textContent).toContain('1 sottocategoria');
    expect(c.textContent).not.toMatch(/\b1 sottocategorie\b/);
  });

  it('un clic sul titolo apre quella sola, e le sottocategorie stanno dentro la principale', async () => {
    treCategorie();
    await monta();
    await clic(titolo('Abbigliamento'));
    expect(titolo('Abbigliamento').getAttribute('aria-expanded')).toBe('true');
    expect(corpo('Abbigliamento').hidden).toBe(false);
    expect(corpo('Gastronomia').hidden, 'aprendone una si sono aperte anche le altre').toBe(true);
    // Le sottocategorie: dentro la finestra della principale, ognuna chiusa con la sua finestra.
    for (const nome of ['Abiti & Gonne', 'Accessori & Borse']) {
      expect(corpo('Abbigliamento').contains(scheda(nome)), `${nome} non sta dentro Abbigliamento`).toBe(true);
      expect(titolo(nome).getAttribute('aria-expanded')).toBe('false');
    }
    await clic(titolo('Abiti & Gonne'));
    expect(corpo('Abiti & Gonne').hidden).toBe(false);
    await clic(titolo('Abbigliamento'));
    expect(corpo('Abbigliamento').hidden, 'il titolo non richiude la finestra').toBe(true);
  });

  it('chiudere non butta quello che si è scritto, e la riga chiusa dice «Da salvare»', async () => {
    treCategorie();
    await monta();
    await clic(titolo('Gastronomia'));
    const etichetta = [...corpo('Gastronomia').querySelectorAll('label')].find((l) => l.textContent?.startsWith('Nome'))!;
    const nome = document.getElementById(etichetta.htmlFor) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(nome, 'Gastronomia locale'); nome.dispatchEvent(new Event('input', { bubbles: true })); });
    await clic(titolo('Gastronomia'));
    expect(corpo('Gastronomia').hidden).toBe(true);
    expect(nome.value, 'chiudendo la finestra la modifica è sparita').toBe('Gastronomia locale');
    expect(titolo('Gastronomia').textContent).toContain('Da salvare');
    expect(titolo('Gastronomia').textContent).toContain('Gastronomia locale');
  });

  it('«Apri tutte» apre anche le sottocategorie, «Chiudi tutte» le richiude', async () => {
    treCategorie();
    await monta();
    await clic(pulsante('Apri tutte'));
    for (const nome of ['Abbigliamento', 'Abiti & Gonne', 'Accessori & Borse', 'Gastronomia']) {
      expect(titolo(nome).getAttribute('aria-expanded'), `${nome} è rimasta chiusa`).toBe('true');
    }
    expect(pulsante('Apri tutte').disabled).toBe(true);
    await clic(pulsante('Chiudi tutte'));
    for (const nome of ['Abbigliamento', 'Abiti & Gonne', 'Accessori & Borse', 'Gastronomia']) {
      expect(titolo(nome).getAttribute('aria-expanded'), `${nome} è rimasta aperta`).toBe('false');
    }
  });
});
