/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta, testoVisibile } from '@/tests/unit/aiuti/monta-componente';
import { accendi, clicca } from '@/tests/unit/aiuti/schermo';
import type { StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import type { StatoDelRitocco } from '@/lib/agenzia/ritocco-del-sito-pagina';

/**
 * «RIFAI» SU UN PEZZO SOLO, A SCHERMO — 11/12/2026 (components/seller/GeneraIlSito.tsx e RitoccoDelSito.tsx).
 *
 * Il riquadro si monta davvero, con react-query vero e la rete finta, e si usa come lo userebbe il negoziante:
 *  · «Rifai il sito» apre la scelta dei pezzi, con «Tutto il sito, da capo» per ultima (che fa il pulsante di prima);
 *  · scelto «Cosa offriamo», la pagina fa subito la prima domanda, mostra il testo di oggi, le risposte pronte e il
 *    campo; toccare una risposta la mette nel campo; «Manda» porta all'AD il pezzo e il messaggio, mai il negozio;
 *  · mentre l'AD lavora la chat dice che ci vogliono pochi minuti; ricaricando la pagina riparte dalla chat salvata.
 */

const base: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'pronto', online: true, indirizzo: 'https://www.mycity-marketplace.com/sito/forno-0de1905e', onlineDal: '2026-12-10T09:00:00Z',
  motivo: null, abbonato: false, pagine: 5, conto: { usati: 1, tetto: 10, rimasti: 9, oggiCePosto: true, provatiOggi: 1, tettoOggi: 3 },
};
const ritocco: StatoDelRitocco = {
  tipo: 'ritocco', acceso: true, corrente: null,
  pezzi: [
    { pezzo: 'copertina', nome: 'la copertina', oggi: ['Il forno di Via Roma'] },
    { pezzo: 'offerta', nome: '«Cosa offriamo»', oggi: ['Pane: Il pane di ogni giorno. (Pane di grano duro)'] },
  ],
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const client = () => new QueryClient({ defaultOptions: { queries: { retry: 0, refetchOnWindowFocus: false }, mutations: { retry: 0 } } });

async function monto() {
  const mod = await monta('components/seller/GeneraIlSito.tsx', { veri: ['@tanstack/react-query'] });
  const Comp = mod.default as (p: unknown) => unknown;
  const qc = client();
  return accendi(() => createElement(QueryClientProvider, { client: qc }, createElement(Comp as never, {})));
}
const pulsante = (r: HTMLElement, testo: string) => Array.from(r.querySelectorAll('button')).find((b) => testoVisibile(b) === testo) as HTMLButtonElement | undefined;
const lascia = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/**
 * Aspetta che la pagina arrivi a uno stato, invece di un tempo fisso (ricollaudo dell'11/12 sera: 30 ms non bastavano col
 * computer carico, e in sei run insieme la prova cadeva in cinque). Le attese fisse restano solo dove si prova che
 * qualcosa NON succede.
 */
const finche = async (cond: () => boolean, ms = 5000) => {
  const fine = Date.now() + ms;
  while (!cond() && Date.now() < fine) await lascia(20);
  expect(cond(), 'la pagina non è arrivata allo stato atteso').toBe(true);
};
function scrivi(el: HTMLTextAreaElement, testo: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, testo);
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('«Rifai il sito» su un pezzo solo, a schermo', () => {
  it('apre la scelta, la chat fa la prima domanda col testo di oggi e le risposte pronte, e «Manda» porta all’AD solo il pezzo e il messaggio', async () => {
    const post: { url: string; corpo: unknown }[] = [];
    let srvRitocco: StatoDelRitocco = ritocco;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        post.push({ url, corpo: init?.body ? JSON.parse(String(init.body)) : null });
        srvRitocco = { ...ritocco, corrente: { pezzo: 'offerta', nome: '«Cosa offriamo»', stato: 'in_corso', messaggi: [{ chi: 'pagina', testo: 'Cosa vuoi cambiare?', il: '2026-12-11T21:00:00Z' }, { chi: 'negozio', testo: 'Manca un prodotto: la focaccia', il: '2026-12-11T21:00:00Z' }] } };
        return json({ ok: true, data: { esito: 'partito', stato: srvRitocco } });
      }
      if (url.includes('/ritocco')) return json({ ok: true, data: srvRitocco });
      return json({ ok: true, data: base });
    });
    const s = await monto();
    await finche(() => !!pulsante(s.radice, 'Rifai il sito'));
    expect(pulsante(s.radice, 'Rifai il sito'), 'il pulsante c’è').toBeTruthy();
    await act(async () => { clicca(pulsante(s.radice, 'Rifai il sito')!); });
    const nomi = Array.from(s.radice.querySelectorAll('[data-testid="ritocco-scelta"] button')).map((b) => testoVisibile(b));
    expect(nomi.slice(1), 'i pezzi del sito, poi «Tutto il sito, da capo» per ultima').toEqual(['Copertina (titolo, frase, colori)', 'Cosa offriamo', 'Tutto il sito, da capo']);

    await act(async () => { clicca(pulsante(s.radice, 'Cosa offriamo')!); });
    const chat = () => testoVisibile(s.radice.querySelector('[data-testid="ritocco-chat"]'));
    expect(chat(), 'la prima domanda, subito').toContain('Cosa vuoi cambiare?');
    expect(chat(), 'il testo di oggi del pezzo').toContain('Pane di grano duro');
    expect(Array.from(s.radice.querySelectorAll('[data-testid="ritocco-risposte"] button')).map((b) => testoVisibile(b))).toEqual(['Manca un prodotto', 'Un nome è sbagliato', 'La descrizione']);
    expect(post, 'scegliere il pezzo non manda niente').toHaveLength(0);

    await act(async () => { clicca(pulsante(s.radice, 'Manca un prodotto')!); });
    const campo = s.radice.querySelector('textarea') as HTMLTextAreaElement;
    expect(campo.value, 'la risposta pronta finisce nel campo').toBe('Manca un prodotto: ');
    await act(async () => { scrivi(campo, 'Manca un prodotto: la focaccia'); });
    await act(async () => { clicca(pulsante(s.radice, 'Manda')!); });
    await finche(() => post.length > 0 && testoVisibile(s.radice).includes('di solito ci vogliono pochi minuti'));
    expect(post).toEqual([{ url: '/api/seller/sito-generato/ritocco', corpo: { azione: 'inizia', pezzo: 'offerta', messaggio: 'Manca un prodotto: la focaccia' } }]);
    expect(JSON.stringify(post[0].corpo), 'mai l’id del negozio nel corpo').not.toMatch(/seller|negozio_id|0de1905e/);
    expect(testoVisibile(s.radice), 'mentre l’AD lavora: cosa succede e quanto ci vuole').toContain('di solito ci vogliono pochi minuti');
    s.smonta();
  }, 60000);

  it('ricaricando la pagina con un ritocco in corso, la chat riparte da dove era (e niente attesa del sito intero)', async () => {
    const inCorso: StatoDelRitocco = { ...ritocco, corrente: { pezzo: 'copertina', nome: 'la copertina', stato: 'domanda', messaggi: [
      { chi: 'pagina', testo: 'Cosa vuoi cambiare nella copertina?', il: 'a' }, { chi: 'negozio', testo: 'Il titolo', il: 'b' }, { chi: 'ad', testo: 'Come vorresti chiamarlo?', il: 'c' },
    ] } };
    vi.stubGlobal('fetch', async (url: string) => (url.includes('/ritocco') ? json({ ok: true, data: inCorso }) : json({ ok: true, data: { ...base, stato: 'in_corso' } })));
    const s = await monto();
    await finche(() => testoVisibile(s.radice).includes('Come vorresti chiamarlo?'));
    const t = testoVisibile(s.radice);
    expect(t).toContain('Come vorresti chiamarlo?');
    expect(t).toContain('La tua risposta');
    expect(t, 'non l’attesa del sito intero').not.toContain('5-15 minuti');
    s.smonta();
  }, 60000);

  it('«Tutto il sito, da capo» fa quello che faceva il pulsante: la pressione del sito intero, senza corpo', async () => {
    const post: { url: string; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') { post.push({ url, body: init?.body ?? null }); return json({ ok: true, data: { esito: 'partito', stato: { ...base, stato: 'in_corso' } } }); }
      return url.includes('/ritocco') ? json({ ok: true, data: ritocco }) : json({ ok: true, data: base });
    });
    const s = await monto();
    await finche(() => !!pulsante(s.radice, 'Rifai il sito'));
    await act(async () => { clicca(pulsante(s.radice, 'Rifai il sito')!); });
    await act(async () => { clicca(pulsante(s.radice, 'Tutto il sito, da capo')!); });
    await finche(() => post.length > 0);
    expect(post).toEqual([{ url: '/api/seller/sito-generato', body: null }]);
    s.smonta();
  }, 60000);

  it('collaudo D1 — la lettura del ritocco arriva dopo 800 ms: toccare il pulsante prima NON rifà tutto il sito; il pulsante resta fermo con «Un attimo…»', async () => {
    const post: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') { post.push(url); return json({ ok: true, data: { esito: 'partito', stato: { ...base, stato: 'in_corso' } } }); }
      if (url.includes('/ritocco')) { await new Promise((r) => setTimeout(r, 800)); return json({ ok: true, data: ritocco }); }
      return json({ ok: true, data: base });
    });
    const s = await monto();
    const principale = () => Array.from(s.radice.querySelectorAll('button')).find((b) => ['Rifai il sito', 'Un attimo…'].includes(testoVisibile(b))) as HTMLButtonElement | undefined;
    await finche(() => !!principale());
    expect(principale(), 'il pulsante c’è').toBeTruthy();
    await act(async () => { clicca(principale()!); });
    await lascia(60);
    expect(post, 'nessuna pressione del sito intero').toEqual([]);
    expect(testoVisibile(principale()!)).toBe('Un attimo…');
    expect(principale()!.disabled).toBe(true);
    await finche(() => !!pulsante(s.radice, 'Rifai il sito'));
    await act(async () => { clicca(pulsante(s.radice, 'Rifai il sito')!); });
    expect(s.radice.querySelector('[data-testid="ritocco-scelta"]'), 'arrivata la lettura, si apre la scelta').toBeTruthy();
    expect(post).toEqual([]);
    s.smonta();
  }, 60000);

  it('collaudo D1 — la lettura del ritocco cade (503): «Rifai il sito» non ripiega sul sito intero, mostra l’errore con «Riprova»', async () => {
    const post: string[] = [];
    let ritocchiLetti = 0;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') { post.push(url); return json({ ok: true, data: { esito: 'partito', stato: { ...base, stato: 'in_corso' } } }); }
      if (url.includes('/ritocco')) { ritocchiLetti += 1; return ritocchiLetti === 1 ? json({ ok: false, error: { message: 'Servizio non disponibile' } }, 503) : json({ ok: true, data: ritocco }); }
      return json({ ok: true, data: base });
    });
    const s = await monto();
    await finche(() => !!pulsante(s.radice, 'Rifai il sito'));
    await act(async () => { clicca(pulsante(s.radice, 'Rifai il sito')!); });
    await finche(() => !!s.radice.querySelector('[data-testid="ritocco-non-letto"]'));
    expect(post, 'nessuna pressione del sito intero').toEqual([]);
    expect(testoVisibile(s.radice.querySelector('[data-testid="ritocco-non-letto"]'))).toContain('Non riesco a leggere i pezzi del tuo sito');
    await act(async () => { clicca(pulsante(s.radice, 'Riprova')!); });
    await finche(() => !!s.radice.querySelector('[data-testid="ritocco-scelta"]'));
    expect(s.radice.querySelector('[data-testid="ritocco-scelta"]'), 'riletto, si apre la scelta dei pezzi').toBeTruthy();
    expect(post).toEqual([]);
    s.smonta();
  }, 60000);

  it('senza il ritocco acceso (prima della migrazione) «Rifai il sito» rifà tutto il sito come prima', async () => {
    const post: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') { post.push(url); return json({ ok: true, data: { esito: 'partito', stato: { ...base, stato: 'in_corso' } } }); }
      return url.includes('/ritocco') ? json({ ok: true, data: { ...ritocco, acceso: false, pezzi: [] } }) : json({ ok: true, data: base });
    });
    const s = await monto();
    await finche(() => !!pulsante(s.radice, 'Rifai il sito'));
    await act(async () => { clicca(pulsante(s.radice, 'Rifai il sito')!); });
    await finche(() => post.length > 0);
    expect(post).toEqual(['/api/seller/sito-generato']);
    s.smonta();
  }, 60000);
});
