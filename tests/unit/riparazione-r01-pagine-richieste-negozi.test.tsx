// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement, type ReactNode } from 'react';
import { disegna, scrivi, aspetta } from './aiuti/cabina-admin';

/**
 * Le pagine «Richieste dei negozi» (admin) e «Scrivi all'AD» (negozio) non avevano nessuna prova che le
 * montasse. Qui si rendono davvero, con la rete finta, e si guardano gli stati principali: caricamento,
 * errore, tabella mancante, lista vuota, lista piena, pulsanti spenti durante l'invio, nota obbligatoria
 * per «Rimanda all'AD».
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => (k === 'loading' ? 'Carico…' : k) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));

type Chiamata = { url: string; metodo: string; corpo: unknown };
let chiamate: Chiamata[] = [];
let chiudi: (() => void) | null = null;

afterEach(() => {
  chiudi?.();
  chiudi = null;
  chiamate = [];
  vi.unstubAllGlobals();
  toast.success.mockClear();
  toast.error.mockClear();
  toast.warning.mockClear();
});

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });

/** `get` risponde alla lettura, `post` (se serve) alla scrittura. */
function rete(get: () => Response | Promise<Response>, post?: () => Response | Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const metodo = init?.method ?? 'GET';
    chiamate.push({ url: String(url), metodo, corpo: init?.body ? JSON.parse(init.body) : null });
    return metodo === 'GET' ? get() : (post ?? (() => json({ ok: true, data: {} })))();
  }));
}

async function monta(el: ReactNode) {
  const r = await disegna(createElement(() => el as never));
  chiudi = r.chiudi;
  return r.host;
}

const bottone = (host: HTMLElement, testo: string) =>
  [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === testo) as HTMLButtonElement | undefined;
const clic = async (b: HTMLElement | undefined) => { await act(async () => { b?.click(); }); await aspetta(); };

// ───────────────────────── ADMIN: Richieste dei negozi ─────────────────────────

const richiestaAdmin = (extra: Record<string, unknown> = {}) => ({
  id: 'r-1', negozio: 'Forno Rossi', testo: 'Metti a 4 euro il pane', creataIl: '2026-12-09T10:00:00.000Z', propostaIl: '2026-12-09T11:00:00.000Z', notaAd: null,
  leggibile: true, riassunto: 'Cambio il prezzo del pane', messaggio: 'Fatto: il pane costa 4 euro',
  prodotti: [{ productId: 'p-1', nome: 'Pane', cambi: [{ campo: 'Prezzo', prima: '5,00 €', dopo: '4,00 €' }] }],
  negozioCambia: [], problemi: [], cambiatoNelFrattempo: [], soloRisposta: false, ...extra,
});
const rispostaAdmin = (r: unknown[], extra: Record<string, unknown> = {}) =>
  json({ ok: true, data: { attiva: true, daFare: 0, daApprovare: r.length, richieste: r, ...extra } });

async function paginaAdmin() {
  const { default: Pagina } = await import('@/app/admin/richieste-negozi/page');
  return monta(createElement(Pagina));
}

describe('pagina admin «Richieste dei negozi»', () => {
  it('mostra il titolo e «Nessuna richiesta da approvare» a lista vuota', async () => {
    rete(() => rispostaAdmin([]));
    const host = await paginaAdmin();
    expect(host.querySelector('h1')?.textContent).toBe('Richieste dei negozi');
    expect(host.textContent).toContain('Nessuna richiesta da approvare.');
    expect(host.querySelectorAll('[data-testid="richiesta-da-decidere"]')).toHaveLength(0);
  });

  it('durante la lettura non mostra ancora la lista', async () => {
    rete(() => new Promise<Response>(() => undefined));
    const host = await paginaAdmin();
    expect(host.querySelector('h1')).toBeNull();
    expect(host.textContent).not.toContain('Nessuna richiesta da approvare.');
  });

  it('con la lettura caduta dice che non riesce a leggere, non «nessuna richiesta»', async () => {
    rete(() => json({ ok: false, error: { message: 'giù' } }, 500));
    const host = await paginaAdmin();
    expect(host.textContent).toContain('Non riesco a leggere le richieste');
    expect(host.textContent).not.toContain('Nessuna richiesta da approvare.');
  });

  it('con la tabella mancante lo dice e non conta richieste', async () => {
    rete(() => json({ ok: true, data: { attiva: false, daFare: 0, daApprovare: 0, richieste: [] } }));
    const host = await paginaAdmin();
    expect(host.textContent).toContain('La tabella delle richieste non c');
    expect(host.textContent).not.toContain('Nessuna richiesta da approvare.');
  });

  it('una richiesta leggibile mostra negozio, cambio prima → dopo e messaggio; «Approva» è acceso', async () => {
    rete(() => rispostaAdmin([richiestaAdmin()]));
    const host = await paginaAdmin();
    expect(host.textContent).toContain('Forno Rossi');
    expect(host.querySelectorAll('[data-testid="cambio"]')).toHaveLength(1);
    expect(host.textContent).toContain('Fatto: il pane costa 4 euro');
    expect(host.textContent).toContain('Da approvare: 1.');
    expect(bottone(host, 'Approva')?.disabled).toBe(false);
  });

  it('con problemi o cambiamenti dopo la proposta «Approva» resta spento', async () => {
    rete(() => rispostaAdmin([richiestaAdmin({ problemi: ['prezzo fuori misura'] })]));
    const host = await paginaAdmin();
    expect(host.querySelector('[data-testid="problemi"]')?.textContent).toContain('prezzo fuori misura');
    expect(bottone(host, 'Approva')?.disabled).toBe(true);
  });

  it('un lavoro non leggibile si può solo rimandare: «Approva» spento', async () => {
    rete(() => rispostaAdmin([{ id: 'r-2', negozio: 'Bar Uno', testo: 'x', creataIl: '2026-12-09T10:00:00.000Z', propostaIl: null, notaAd: null, leggibile: false }]));
    const host = await paginaAdmin();
    expect(host.textContent).toContain('Il lavoro salvato non si legge');
    expect(bottone(host, 'Approva')?.disabled).toBe(true);
  });

  it('«Rimanda all\'AD» vuole una nota: senza nota non parte niente, con la nota parte', async () => {
    rete(() => rispostaAdmin([richiestaAdmin()]));
    const host = await paginaAdmin();
    await clic(bottone(host, 'Rimanda all\'AD'));
    const campo = host.querySelector('textarea') as HTMLTextAreaElement;
    expect(campo, 'il primo clic apre il campo della nota').toBeTruthy();
    await clic(bottone(host, 'Manda la nota all\'AD'));
    expect(toast.error).toHaveBeenCalledWith('Scrivi all\'AD cosa deve cambiare.');
    expect(chiamate.filter((c) => c.metodo === 'POST')).toHaveLength(0);

    await scrivi(campo, 'Metti 4,50');
    await clic(bottone(host, 'Manda la nota all\'AD'));
    const post = chiamate.filter((c) => c.metodo === 'POST');
    expect(post).toHaveLength(1);
    expect(post[0].corpo).toEqual({ id: 'r-1', azione: 'rimanda', nota: 'Metti 4,50' });
  });

  it('«Approva» manda la decisione senza nota', async () => {
    rete(() => rispostaAdmin([richiestaAdmin()]));
    const host = await paginaAdmin();
    await clic(bottone(host, 'Approva'));
    const post = chiamate.filter((c) => c.metodo === 'POST');
    expect(post).toHaveLength(1);
    expect(post[0].corpo).toEqual({ id: 'r-1', azione: 'approva' });
    expect(toast.success).toHaveBeenCalled();
  });
});

// ───────────────────────── NEGOZIO: Scrivi all'AD ─────────────────────────

const richiestaNegozio = (id: string, stato: string, extra: Record<string, unknown> = {}) => ({
  id, testo: `Testo ${id}`, stato, creataIl: '2026-12-09T10:00:00.000Z', decisaIl: null, messaggio: null, cambiati: [], nonEntrati: [], nota: null, ...extra,
});
const rispostaNegozio = (richieste: unknown[], extra: Record<string, unknown> = {}) =>
  json({ ok: true, data: { attiva: true, aperteMax: 5, richieste, ...extra } });

async function paginaNegozio() {
  const { default: ScriviAllAd } = await import('@/components/seller/ScriviAllAd');
  return monta(createElement(ScriviAllAd));
}
const invia = (host: HTMLElement) => host.querySelector('button[type="submit"]') as HTMLButtonElement;
const campoTesto = (host: HTMLElement) => host.querySelector('textarea') as HTMLTextAreaElement;

describe('pagina del negozio «Scrivi all\'AD»', () => {
  it('lista vuota: titolo, «Non hai ancora scritto all\'AD», invio spento finché il testo è corto', async () => {
    rete(() => rispostaNegozio([]));
    const host = await paginaNegozio();
    expect(host.textContent).toContain('Scrivi all\'AD');
    expect(host.textContent).toContain('Non hai ancora scritto all\'AD.');
    expect(invia(host).disabled).toBe(true);
    await scrivi(campoTesto(host), 'ab');
    expect(invia(host).disabled).toBe(true);
    await scrivi(campoTesto(host), 'Metti a 4 euro il pane');
    expect(invia(host).disabled).toBe(false);
  });

  it('durante la lettura dice «Carico…»', async () => {
    rete(() => new Promise<Response>(() => undefined));
    const host = await paginaNegozio();
    expect(host.textContent).toContain('Carico…');
  });

  it('con la lettura caduta dice che non riesce a leggere, non «non hai ancora scritto»', async () => {
    rete(() => json({ ok: false, error: { message: 'giù' } }, 500));
    const host = await paginaNegozio();
    expect(host.textContent).toContain('Non riesco a leggere le tue richieste');
    expect(host.textContent).not.toContain('Non hai ancora scritto');
  });

  it('funzione ancora spenta: avviso e invio spento', async () => {
    rete(() => rispostaNegozio([], { attiva: false }));
    const host = await paginaNegozio();
    expect(host.textContent).toContain('Questa funzione si accende a breve');
    await scrivi(campoTesto(host), 'Metti a 4 euro il pane');
    expect(invia(host).disabled).toBe(true);
  });

  it('mostra le richieste con il loro stato e il messaggio dell\'AD', async () => {
    rete(() => rispostaNegozio([richiestaNegozio('a', 'fatta', { messaggio: 'Fatto, il pane costa 4 euro', cambiati: ['Prezzo del pane'] })]));
    const host = await paginaNegozio();
    expect(host.querySelectorAll('[data-testid="richiesta-del-negozio"]')).toHaveLength(1);
    expect(host.textContent).toContain('Fatto, il pane costa 4 euro');
    expect(host.textContent).toContain('Prezzo del pane');
  });

  it('una richiesta scartata dice che la vetrina è rimasta com\'era', async () => {
    rete(() => rispostaNegozio([richiestaNegozio('a', 'scartata')]));
    const host = await paginaNegozio();
    expect(host.textContent).toContain('la tua vetrina è rimasta com');
  });

  it('con cinque richieste aperte l\'invio resta spento e lo dice', async () => {
    rete(() => rispostaNegozio(['a', 'b', 'c', 'd', 'e'].map((i) => richiestaNegozio(i, 'da_fare'))));
    const host = await paginaNegozio();
    await scrivi(campoTesto(host), 'Metti a 4 euro il pane');
    expect(host.textContent).toContain('Hai già 5 richieste aperte');
    expect(invia(host).disabled).toBe(true);
  });

  it('l\'invio manda il testo ripulito, spegne il pulsante finché risponde e poi conferma', async () => {
    let finisci: (r: Response) => void = () => undefined;
    rete(() => rispostaNegozio([]), () => new Promise<Response>((ok) => { finisci = ok; }));
    const host = await paginaNegozio();
    await scrivi(campoTesto(host), '  Metti a 4 euro il pane  ');
    await clic(invia(host));
    await clic(invia(host)); // un secondo clic non manda una seconda richiesta
    expect(chiamate.filter((c) => c.metodo === 'POST')).toHaveLength(1);
    expect(chiamate.find((c) => c.metodo === 'POST')?.corpo).toEqual({ testo: 'Metti a 4 euro il pane' });
    expect(invia(host).disabled).toBe(true);
    await act(async () => { finisci(json({ ok: true, data: {} })); });
    await aspetta();
    expect(host.querySelector('[data-testid="richiesta-mandata"]')).toBeTruthy();
    expect(campoTesto(host).value).toBe('');
  });

  it('un invio rifiutato mostra l\'errore e tiene il testo scritto', async () => {
    rete(() => rispostaNegozio([]), () => json({ ok: false, error: { message: 'Troppe richieste aperte' } }, 429));
    const host = await paginaNegozio();
    await scrivi(campoTesto(host), 'Metti a 4 euro il pane');
    await clic(invia(host));
    expect(host.textContent).toContain('Troppe richieste aperte');
    expect(campoTesto(host).value).toBe('Metti a 4 euro il pane');
    expect(host.querySelector('[data-testid="richiesta-mandata"]')).toBeNull();
  });
});
