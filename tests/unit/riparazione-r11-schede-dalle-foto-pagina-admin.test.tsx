/**
 * @vitest-environment jsdom
 */
/**
 * R11-001 — La pagina di admin «Schede dalle foto» (app/admin/schede-dalle-foto/page.tsx) montata davvero:
 * cosa si vede (tabella non accesa, lista vuota, scheda con le sue frasi, scheda fuori dalla bozza, lettura caduta)
 * e cosa fanno i bottoni (Approva e Scarta chiamano la rotta con id e azione; Scarta chiede conferma prima).
 * Prova di sole prove: la pagina non cambia.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mondo = vi.hoisted(() => ({
  lista: null as unknown,
  listaCade: false,
  letture: 0,
  decisioni: [] as Array<Record<string, unknown>>,
  successi: [] as string[],
  avvisi: [] as string[],
  errori: [] as string[],
}));

vi.mock('next-intl', () => import('./aiuti/finti/next-intl.mjs'));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('sonner', () => ({
  toast: {
    success: (m: string) => mondo.successi.push(m),
    warning: (m: string) => mondo.avvisi.push(m),
    error: (m: string) => mondo.errori.push(m),
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { default: Pagina } = await import('@/app/admin/schede-dalle-foto/page');

const scheda = (extra: Record<string, unknown> = {}) => ({
  id: 'sc-1', productId: 'p-1', negozio: 'Forno Rossi', negozioInVetrina: true,
  nomeScritto: 'Torta di mele', prezzo: 3.5, unita: null, statoProdotto: 'draft',
  foto: ['https://x/1.jpg', 'https://x/2.jpg'], descrizioneAttuale: null, giaScrittoDalNegozio: [],
  proposta: { nome: 'Torta di mele della nonna' }, categoria: 'Alimentari', nota: null,
  creataIl: '2026-12-09T10:00:00Z', propostaIl: '2026-12-09T11:00:00Z',
  anteprima: {
    nome: 'Torta di mele della nonna', descrizione: 'Soffice, con mele di Piacenza.', categoria: 'Alimentari',
    paroleChiave: ['torta'], caratteristiche: {}, tenuti: [], nonEntrano: [], nienteDaCambiare: false,
    perVendere: [], controllo: [], controlloFerma: false,
  },
  ...extra,
});
const risposta = (schede: unknown[], extra: Record<string, unknown> = {}) => ({
  attiva: true, daScrivere: 0, daApprovare: schede.length, schede, ...extra,
});

vi.stubGlobal('fetch', async (url: string, o?: { method?: string; body?: string }) => {
  if (o?.method === 'POST') {
    mondo.decisioni.push(JSON.parse(o.body ?? '{}'));
    return new Response(JSON.stringify({ ok: true, data: { negozioAvvisato: true, pubblicato: true, visibileAiClienti: true, tenuti: [], rifiutati: [] } }), { status: 200 });
  }
  mondo.letture += 1;
  if (mondo.listaCade) return new Response(JSON.stringify({ ok: false, error: { message: 'Lettura non riuscita: rete' } }), { status: 500 });
  return new Response(JSON.stringify({ ok: true, data: mondo.lista }), { status: 200 });
});

let root: Root | null = null;
let div: HTMLDivElement | null = null;
const gira = async (n = 6) => { for (let i = 0; i < n; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
async function monta() {
  div = document.createElement('div');
  document.body.appendChild(div);
  root = createRoot(div);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  await act(async () => { root!.render(createElement(QueryClientProvider, { client: qc }, createElement(Pagina))); });
  await gira();
  return div;
}
const testo = () => (div?.textContent ?? '').replace(/\s+/g, ' ');
const bottone = (nome: string) => Array.from(div!.querySelectorAll('button')).find((b) => b.textContent?.trim() === nome) as HTMLButtonElement | undefined;

beforeEach(() => {
  mondo.lista = risposta([scheda()]);
  mondo.listaCade = false;
  mondo.letture = 0;
  mondo.decisioni = [];
  mondo.successi = [];
  mondo.avvisi = [];
  mondo.errori = [];
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => { root?.unmount(); });
  div?.remove();
  root = null;
});

describe('R11-001 pagina admin «Schede dalle foto»: cosa si vede', () => {
  it('con la tabella non accesa dice che serve la migrazione e non mostra schede', async () => {
    mondo.lista = { attiva: false, daScrivere: 0, daApprovare: 0, schede: [] };
    await monta();
    expect(div!.querySelector('h1')?.textContent).toBe('Schede dalle foto');
    expect(testo()).toContain("La tabella delle schede non c'è ancora");
    expect(div!.querySelector('[data-testid="scheda-da-decidere"]')).toBeNull();
  });

  it('senza schede dice «Nessuna scheda da approvare»', async () => {
    mondo.lista = risposta([]);
    await monta();
    expect(testo()).toContain('Nessuna scheda da approvare.');
  });

  it('una scheda: negozio, nome e prezzo scritti dal negozio, due foto, anteprima e frase «va in vetrina»', async () => {
    await monta();
    const t = testo();
    expect(t).toContain('Da approvare: 1.');
    expect(t).toContain('Forno Rossi');
    expect(t).toContain('«Torta di mele»');
    expect(t).toContain('3,50');
    expect(div!.querySelectorAll('img')).toHaveLength(2);
    expect(t).toContain('Torta di mele della nonna');
    expect(div!.querySelector('[data-testid="va-in-vetrina"]')?.textContent).toContain('va in vetrina da solo');
    expect(bottone('Approva')!.disabled).toBe(false);
    expect(bottone('Scarta')!.disabled).toBe(false);
  });

  it('se manca qualcosa per vendere dice che resta bozza, prima del clic', async () => {
    mondo.lista = risposta([scheda({ anteprima: { ...scheda().anteprima, perVendere: ['allergeni', 'ingredienti'] } })]);
    await monta();
    const t = div!.querySelector('[data-testid="resta-bozza"]')?.textContent ?? '';
    expect(t).toContain('il prodotto resta bozza');
    expect(t).toContain('allergeni, ingredienti');
    expect(div!.querySelector('[data-testid="va-in-vetrina"]')).toBeNull();
  });

  it('se il controllo ferma la scheda, «Approva» è spento e «Scarta» no', async () => {
    mondo.lista = risposta([scheda({ anteprima: { ...scheda().anteprima, controllo: ['Il testo promette una cura'], controlloFerma: true } })]);
    await monta();
    expect(div!.querySelector('[data-testid="controllo-scheda"]')?.textContent).toContain('non si può approvare');
    expect(bottone('Approva')!.disabled).toBe(true);
    expect(bottone('Scarta')!.disabled).toBe(false);
  });

  it('un prodotto già pubblicato dal negozio: avviso «Non è più in bozza» e «Approva» spento', async () => {
    mondo.lista = risposta([scheda({ statoProdotto: 'available' })]);
    await monta();
    expect(div!.querySelector('[data-testid="fuori-dalla-bozza"]')).not.toBeNull();
    expect(bottone('Approva')!.disabled).toBe(true);
  });

  it('lettura caduta: errore con «Riprova», e al «Riprova» riuscito compare la lista', async () => {
    mondo.listaCade = true;
    await monta();
    expect(testo()).toContain('Non riesco a leggere le schede');
    expect(testo()).toContain('Lettura non riuscita: rete');
    expect(div!.querySelector('[data-testid="scheda-da-decidere"]')).toBeNull();
    mondo.listaCade = false;
    const riprova = Array.from(div!.querySelectorAll('button')).find((b) => /riprova|retry/i.test(b.textContent ?? '')) as HTMLButtonElement;
    expect(riprova).toBeTruthy();
    await act(async () => { riprova.click(); });
    await gira();
    expect(div!.querySelector('[data-testid="scheda-da-decidere"]')).not.toBeNull();
  });
});

describe('R11-001 pagina admin «Schede dalle foto»: cosa fanno i bottoni', () => {
  it('«Approva» manda id e azione, dice che è approvata e rilegge la lista', async () => {
    await monta();
    const prima = mondo.letture;
    await act(async () => { bottone('Approva')!.click(); });
    await gira();
    expect(mondo.decisioni).toEqual([{ id: 'sc-1', azione: 'approva' }]);
    expect(mondo.successi.join(' ')).toContain('Scheda approvata.');
    expect(mondo.successi.join(' ')).toContain('Il prodotto è in vetrina.');
    expect(mondo.letture).toBeGreaterThan(prima);
  });

  it('«Scarta» chiede conferma: se la risposta è no non parte niente', async () => {
    const chiede = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await monta();
    await act(async () => { bottone('Scarta')!.click(); });
    await gira();
    expect(chiede).toHaveBeenCalledTimes(1);
    expect(String(chiede.mock.calls[0][0])).toContain('Torta di mele');
    expect(mondo.decisioni).toEqual([]);
  });

  it('«Scarta» confermato manda id e azione e lo dice', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await monta();
    await act(async () => { bottone('Scarta')!.click(); });
    await gira();
    expect(mondo.decisioni).toEqual([{ id: 'sc-1', azione: 'scarta' }]);
    expect(mondo.successi.join(' ')).toContain('Scheda scartata');
  });
});
