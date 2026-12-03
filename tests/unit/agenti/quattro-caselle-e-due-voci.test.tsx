/**
 * @vitest-environment jsdom
 */
// @ts-nocheck — dati finti senza tipi, come le altre prove della scheda del venditore.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * LE QUATTRO CASELLE E LE DUE VOCI IN ALTO — 29/11/2026.
 * Nicola: «le 2 caselle trasformale in 4 (ma basta compilare solo una per far partire l'analisi): nome e città, link
 * maps, social e l'ultima casella il sito», e «le due pagine mettile in 2 voci in alto».
 *  · ognuna delle quattro caselle, da sola, fa partire l'analisi (la rotta vera, con la rete finta);
 *  · con tutte vuote la rotta dice cosa compilare;
 *  · il link di Google Maps vince sul nome; se non si legge, si cerca col nome;
 *  · la pagina ha le quattro caselle, il pulsante si accende con una sola e manda solo quelle piene;
 *  · le due voci portano alle due pagine e segnano quella aperta.
 */

const stato = vi.hoisted(() => ({
  pagine: {} as Record<string, string>,
  link: [] as string[],
  lavori: [] as { prima: unknown; job: { dati: Record<string, unknown> } }[],
  dove: '/agente',
}));

vi.mock('@/lib/agenti/rete', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenti/rete')>()),
  leggiPagina: async (url: string) => (stato.pagine[url] ? { ok: true, stato: 200, url, html: stato.pagine[url], errore: null, ms: 1 } : { ok: false, stato: null, url, html: '', errore: 'non si apre', ms: 1 }),
}));
vi.mock('@/lib/agenti/rotta', () => ({
  conAgente: (_f: unknown, gestore: (c: Record<string, unknown>) => unknown) => (req: Request) => gestore({ req, email: 'agente@esempio.it', profile: { role: 'seller' }, user: { id: 'u1' } }),
}));
vi.mock('@/lib/agenti/link', async (originale) => {
  const vero = await originale<typeof import('@/lib/agenti/link')>();
  return {
    ...vero,
    // Il link corto non si apre da qui: «guasto» fa finta che Google non risponda; il resto si legge come il vero.
    risolviLink: async (t: string) => {
      stato.link.push(t);
      if (/guasto/.test(t)) return { nome: null, indirizzo: null, lat: null, lon: null, idLuogo: null, link: null, errore: 'Il link corto non risponde.' };
      if (/^https?:\/\//.test(t)) return { nome: 'Raquel 💗 Cafè', indirizzo: 'Piazza Duomo, 23, 29121 Piacenza PC', lat: 45.05, lon: 9.69, idLuogo: null, link: t };
      return vero.risolviLink(t);
    },
  };
});
vi.mock('@/lib/agenti/osm', () => ({
  cercaOsm: async () => ({ lat: null, lon: null, indirizzo: null, luogo: null, concorrenti: [], concorrentiContati: 0, raggio: 300, avvisi: [] }),
}));
vi.mock('@/lib/agenti/n8n', () => ({
  avviaLavoro: async (_l: string, _v: string, _n: string, prima: unknown, job: { dati: Record<string, unknown> }) => { stato.lavori.push({ prima, job }); return { ok: true }; },
}));
vi.mock('@/lib/agenzia/sito-pagespeed', () => ({ analizzaSitoDopoLaRisposta: () => {} }));
vi.mock('next/navigation', () => ({ usePathname: () => stato.dove }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...resto }: { href: string; children: unknown }) => createElement('a', { href, ...resto }, children as never),
}));

const { leggiCaselle, canaleDalleCaselle, nomeDalTitolo, nomeDalProfilo, nomeDalDominio } = await import('@/lib/agenti/caselle');
const { POST: analizza } = await import('@/app/api/agente/analizza/route');
const { default: PaginaAgente } = await import('@/app/agente/page');
const { default: VociAgente } = await import('@/components/agenti/VociAgente');

const premi = async (corpo: unknown) => {
  const r = await analizza(new Request('http://localhost/api/agente/analizza', { method: 'POST', body: JSON.stringify(corpo) }));
  return { status: r.status, d: await r.json() };
};

beforeEach(() => { stato.pagine = {}; stato.link = []; stato.lavori = []; stato.dove = '/agente'; });

describe('le quattro caselle, lette dal server', () => {
  it('i due campi di prima valgono ancora: «testo» è il link, «canale» va nel social o nel sito', () => {
    expect(leggiCaselle({ testo: 'https://maps.app.goo.gl/x', canale: 'www.raquelcafe.it' })).toEqual({ nome: '', maps: 'https://maps.app.goo.gl/x', social: '', sito: 'www.raquelcafe.it' });
    expect(leggiCaselle({ testo: 'Bar Roma, Piacenza', canale: '@raquel_cafe23' })).toMatchObject({ maps: 'Bar Roma, Piacenza', social: '@raquel_cafe23', sito: '' });
  });
  it('un link di Google Maps incollato nella casella del social si sposta nella sua', () => {
    expect(leggiCaselle({ social: 'https://maps.app.goo.gl/abc' })).toMatchObject({ maps: 'https://maps.app.goo.gl/abc', social: '' });
  });
  it('il sito scritto fra i social, o il profilo scritto nel sito, valgono lo stesso', () => {
    expect(canaleDalleCaselle({ nome: '', maps: '', social: 'www.raquelcafe.it', sito: '@raquel_cafe23' })).toMatchObject({ sito: 'https://www.raquelcafe.it/', instagram: expect.stringContaining('raquel_cafe23') });
    expect(canaleDalleCaselle({ nome: '', maps: '', social: '', sito: '' })).toBeNull();
  });
  it('il nome si ricava dal titolo, dal profilo, dal dominio', () => {
    expect(nomeDalTitolo('Raquel Cafè | Caffetteria a Piacenza')).toBe('Raquel Cafè');
    expect(nomeDalTitolo('Home - Osteria Carducci')).toBe('Osteria Carducci');
    expect(nomeDalTitolo('Home')).toBeNull();
    expect(nomeDalProfilo({ sito: null, instagram: 'raquel_cafe23', facebook: null, tiktok: null })).toBe('Raquel Cafe23');
    expect(nomeDalProfilo({ sito: null, instagram: null, facebook: 'osteriacarducci', tiktok: null })).toBe('Osteriacarducci');
    expect(nomeDalProfilo({ sito: null, instagram: 'https://www.instagram.com/grida.caffe/', facebook: null, tiktok: null })).toBe('Grida Caffe');
    expect(nomeDalDominio('https://www.osteria-carducci.it/')).toBe('Osteria Carducci');
    expect(nomeDalDominio('https://sites.google.com/view/grida-caffe')).toBe('Grida Caffe');
  });
});

describe('il collaudo del 29/11: niente nomi assurdi, niente caselle sbagliate', () => {
  it('dal dominio di un elenco o di un social non nasce un nome; da uno spazio ospitato sì, quello giusto', () => {
    expect(nomeDalDominio('https://www.tripadvisor.it/Restaurant_Review-g187801')).toBeNull();
    expect(nomeDalDominio('https://linktr.ee/barroma')).toBe('Barroma');
    expect(nomeDalDominio('https://barroma.wixsite.com/barroma')).toBe('Barroma');
    expect(nomeDalDominio('https://barroma.altervista.org/')).toBe('Barroma');
    expect(nomeDalDominio('https://www.barroma.piacenza.it/')).toBe('Barroma');
  });
  it('i titoli vuoti con la punteggiatura non diventano un nome', () => {
    expect(nomeDalTitolo('Benvenuti!')).toBeNull();
    expect(nomeDalTitolo('Sito in costruzione')).toBeNull();
    expect(nomeDalTitolo('Index of /')).toBeNull();
  });
  it('un sito o un profilo nella casella del link si sposta nella sua; un nome resta lì', () => {
    expect(leggiCaselle({ maps: 'www.raquelcafe.it' })).toMatchObject({ maps: '', sito: 'www.raquelcafe.it' });
    expect(leggiCaselle({ maps: '@raquel_cafe23' })).toMatchObject({ maps: '', social: '@raquel_cafe23' });
    expect(leggiCaselle({ maps: 'Osteria' })).toMatchObject({ maps: 'Osteria', social: '' });
  });
  it('solo testo: un oggetto mandato a mano non fa partire niente', async () => {
    expect(leggiCaselle({ nome: { a: 1 } }).nome).toBe('');
    const { status } = await premi({ nome: { a: 1 } });
    expect(status).toBe(400);
    expect(stato.lavori).toHaveLength(0);
  });
});

describe('/api/agente/analizza: ne basta una', () => {
  it('il titolo che porta già la città non la ripete', async () => {
    stato.pagine['https://www.damario.it/'] = '<title>Pizzeria Da Mario, Piacenza</title><body>Pizzeria Da Mario, Piacenza</body>';
    await premi({ sito: 'www.damario.it' });
    expect(stato.link).toEqual(['Pizzeria Da Mario, Piacenza']);
  });
  it('un sito di un elenco, da solo, non fa partire un lavoro col nome dell’elenco', async () => {
    const { status } = await premi({ sito: 'https://www.tripadvisor.it/Restaurant_Review-g187801' });
    expect(status).toBe(400);
    expect(stato.lavori).toHaveLength(0);
  });
  it('col link guasto e il solo social si cerca col social, e lo si dice', async () => {
    const { status, d } = await premi({ maps: 'https://maps.app.goo.gl/guasto', social: '@raquel_cafe23' });
    expect(status).toBe(200);
    expect(stato.link).toEqual(['https://maps.app.goo.gl/guasto', 'Raquel Cafe23, Piacenza']);
    expect(d.data.scheda.avvisi.join(' ')).toContain('ho cercato col social');
  });
  it('con tutte vuote dice cosa compilare, e non parte niente', async () => {
    const { status, d } = await premi({ nome: ' ', maps: '', social: '', sito: '' });
    expect(status).toBe(400);
    expect(JSON.stringify(d)).toContain('Compila almeno una casella');
    expect(stato.lavori).toHaveLength(0);
  });
  it('solo il nome e la città', async () => {
    const { status, d } = await premi({ nome: 'Osteria Carducci, Piacenza' });
    expect(status).toBe(200);
    expect(stato.link).toEqual(['Osteria Carducci, Piacenza']);
    expect(d.data.scheda.nome).toBe('Osteria Carducci');
    expect(stato.lavori).toHaveLength(1);
  });
  it('solo il link di Google Maps', async () => {
    const { status, d } = await premi({ maps: 'https://maps.app.goo.gl/x' });
    expect(status).toBe(200);
    expect(stato.link).toEqual(['https://maps.app.goo.gl/x']);
    expect(d.data.scheda.nome).toBe('Raquel 💗 Cafè');
  });
  it('solo il social: il nome viene dal profilo, la città è Piacenza', async () => {
    const { status, d } = await premi({ social: '@raquel_cafe23' });
    expect(status).toBe(200);
    expect(stato.link).toEqual(['Raquel Cafe23, Piacenza']);
    expect(d.data.scheda.nome).toBe('Raquel Cafe23');
    expect(stato.lavori[0].job.dati.dal_venditore).toMatchObject({ instagram: expect.stringContaining('raquel_cafe23') });
  });
  it('solo il sito: il nome viene dal titolo del sito, e il sito entra nella scheda', async () => {
    stato.pagine['https://www.raquelcafe.it/'] = '<title>Raquel Cafè | Caffetteria</title><body>Raquel Cafè, Piazza Duomo 23, Piacenza</body>';
    const { status, d } = await premi({ sito: 'www.raquelcafe.it' });
    expect(status).toBe(200);
    expect(stato.link).toEqual(['Raquel Cafè, Piacenza']);
    expect(d.data.scheda.sito.misura?.url).toBe('https://www.raquelcafe.it/');
  });
  it('il link vince sul nome; se il link non si legge si cerca col nome, e lo si dice', async () => {
    await premi({ nome: 'Osteria Carducci, Piacenza', maps: 'https://maps.app.goo.gl/x' });
    expect(stato.link).toEqual(['https://maps.app.goo.gl/x']);
    stato.link = [];
    const { status, d } = await premi({ nome: 'Osteria Carducci, Piacenza', maps: 'https://maps.app.goo.gl/guasto' });
    expect(status).toBe(200);
    expect(stato.link).toEqual(['https://maps.app.goo.gl/guasto', 'Osteria Carducci, Piacenza']);
    expect(d.data.scheda.avvisi.join(' ')).toContain('ho cercato col nome');
  });
});

let root: Root | null = null;
let div: HTMLDivElement;
const corpi: Record<string, unknown>[] = [];

describe('la pagina dell’agente', () => {
  beforeEach(() => {
    corpi.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
      if (String(u).includes('/api/agente/analizza')) { corpi.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ ok: false, error: { message: 'prova' } }), { status: 400 }); }
      return new Response(JSON.stringify({ ok: true, data: { email: 'agente@esempio.it', schede: [], confermate: [] } }), { status: 200 });
    }));
    div = document.createElement('div');
    document.body.appendChild(div);
  });
  afterEach(() => { act(() => root?.unmount()); root = null; div.remove(); vi.unstubAllGlobals(); });

  const scrivi = (id: string, valore: string) => {
    const el = div.querySelector<HTMLInputElement>(`#${id}`)!;
    const imposta = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    imposta.call(el, valore);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const analizzaBtn = () => [...div.querySelectorAll('button')].find((b) => b.textContent === 'Analizza')!;

  it('ha le quattro caselle in quest’ordine, e il pulsante si accende con una sola', async () => {
    await act(async () => { root = createRoot(div); root.render(createElement(PaginaAgente)); });
    const etichette = [...div.querySelectorAll('form label')].map((l) => l.textContent);
    expect(etichette).toEqual(['Nome e città', 'Link di Google Maps', 'Social', 'Sito']);
    // 3/12/2026 — Nicola: via il bottone «Incolla» accanto al link: nel modulo resta solo «Analizza».
    expect([...div.querySelectorAll('form button')].map((b) => b.textContent)).toEqual(['Analizza']);
    expect(analizzaBtn().disabled).toBe(true);
    await act(async () => { scrivi('social', '@raquel_cafe23'); });
    expect(analizzaBtn().disabled).toBe(false);
    await act(async () => { analizzaBtn().click(); });
    expect(corpi).toEqual([{ social: '@raquel_cafe23' }]);
  });

  it('in alto le due voci: Scheda del cliente (aperta) e Clienti da visitare', async () => {
    await act(async () => { root = createRoot(div); root.render(createElement(PaginaAgente)); });
    const voci = [...div.querySelectorAll('nav[aria-label="Pagine dell’agente"] a')];
    expect(voci.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['Scheda del cliente', '/agente', 'page'],
      ['Clienti da visitare', '/agente/clienti', null],
    ]);
  });
});

describe('le due voci sulla pagina della mappa', () => {
  afterEach(() => { act(() => root?.unmount()); root = null; div?.remove(); });
  it('segnano aperta «Clienti da visitare»', async () => {
    stato.dove = '/agente/clienti/';
    div = document.createElement('div');
    document.body.appendChild(div);
    await act(async () => { root = createRoot(div); root.render(createElement(VociAgente)); });
    expect(div.querySelector('a[aria-current="page"]')?.textContent).toBe('Clienti da visitare');
  });
});
