/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta, testoVisibile } from '@/tests/unit/aiuti/monta-componente';
import { accendi, clicca } from '@/tests/unit/aiuti/schermo';
import { FRASI, fraseTettoNegozio, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

/**
 * IL RIQUADRO «GENERA IL MIO SITO» COL REACT-QUERY VERO — sesto collaudo (10/12/2026).
 *
 * Prove dei collaudatore 5-B portate nel repo (avviso-che-resta, ricontrollo-vero), più quella della mezzanotte.
 * Riquadro vero (components/seller/GeneraIlSito.tsx), react-query vero con le impostazioni del sito (QueryProvider:
 * staleTime 30 s, niente rilettura al ritorno sulla scheda di default), la rete finta. Ognuna è rossa senza la cura:
 *  · M2: dopo una risposta persa (rete caduta, 504 di Vercel) il riquadro non dice insieme «in preparazione» e «Non
 *    riesco a generare il sito adesso», né «non riesco» accanto al sito online;
 *  · B-m2: una lettura fallita non toglie quello che si sapeva: «in preparazione» resta, e il ricontrollo va avanti;
 *  · B-m1: la sessione scaduta alla pressione si dice, invece di far sparire il riquadro senza una parola;
 *  · B-m4: col pulsante fermo («riprova domani») la pagina aperta rilegge da sola dopo la mezzanotte di Piacenza.
 */

const g = globalThis as Record<string, unknown>;
const base: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 5, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 },
};
const INDIRIZZO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';
const NON_LETTO = 'Non riesco a leggere il tuo sito adesso: riprovo da solo fra poco.';

const clientDelSito = () => new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, gcTime: 300_000, refetchOnWindowFocus: false, refetchIntervalInBackground: false, retry: 1 }, mutations: { retry: 0 } },
});

async function lascia(volte = 40) {
  for (let i = 0; i < volte; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

async function monto(qc: QueryClient) {
  const mod = await monta('components/seller/GeneraIlSito.tsx', { veri: ['@tanstack/react-query'] });
  const Comp = mod.default as (p: unknown) => unknown;
  return accendi(() => createElement(QueryClientProvider, { client: qc }, createElement(Comp as never, {})));
}

const pulsante = (radice: HTMLElement, nome: string) => Array.from(radice.querySelectorAll('button')).find((b) => testoVisibile(b) === nome);

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  delete g.__nulla;
});

describe('M2 — dopo una risposta persa il riquadro non dice due cose opposte (collaudatore 5-B)', () => {
  /** La rete finta: la GET risponde lo stato di adesso; la POST fa quello che dice `post`. */
  function rete(post: () => Promise<Response>) {
    const s = { stato: { ...base } as StatoPerIlNegozio };
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') return post();
      return new Response(JSON.stringify({ ok: true, data: s.stato }), { status: 200 });
    });
    return s;
  }
  const partita = { ...base, stato: 'in_corso' as const, conto: { ...base.conto!, usati: 1, rimasti: 9, provatiOggi: 1 } };

  it.each([
    ['la rete cade dopo l’invio', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['il tempo della funzione scade (504 di Vercel, testo semplice)', async () => new Response('An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT', { status: 504 })],
  ])('%s: la corsa è partita, il riquadro dice «in preparazione» e basta', async (_caso, post) => {
    const r = rete(async () => { r.stato = partita; return post(); });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    const schermo = await monto(qc);
    await lascia();
    const p = pulsante(schermo.radice, 'Genera il mio sito');
    expect(p, 'controprova: il pulsante c’è').toBeTruthy();
    await act(async () => { clicca(p!); });
    await lascia();
    const durante = testoVisibile(schermo.radice);
    expect(durante, 'controprova: la rilettura ha trovato la corsa').toContain('Il tuo sito è in preparazione');
    expect(durante, 'in preparazione E «non riesco a generare»').not.toContain(FRASI.guasto);
    schermo.smonta();
  }, 60000);

  it('la rete cade dopo l’invio: quando il sito arriva online, il riquadro non dice ancora «non riesco a generare»', async () => {
    const r = rete(async () => { r.stato = partita; throw new TypeError('Failed to fetch'); });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    const schermo = await monto(qc);
    await lascia();
    await act(async () => { clicca(pulsante(schermo.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(schermo.radice), 'controprova').toContain('Il tuo sito è in preparazione');
    r.stato = { ...partita, stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T10:00:00Z' };
    await act(async () => { await qc.invalidateQueries(); });
    await lascia();
    const dopo = testoVisibile(schermo.radice);
    expect(dopo, 'controprova: il sito è online').toContain('Il tuo sito è online');
    expect(dopo, 'sito online E «non riesco a generare il sito adesso»').not.toContain(FRASI.guasto);
    schermo.smonta();
  }, 60000);

  it('anche col conto che non si legge: la corsa partita fa sparire «non riesco a generare»', async () => {
    const r = rete(async () => { r.stato = { ...base, stato: 'in_corso', conto: null }; throw new TypeError('Failed to fetch'); });
    r.stato = { ...base, conto: null };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    const schermo = await monto(qc);
    await lascia();
    await act(async () => { clicca(pulsante(schermo.radice, 'Genera il mio sito')!); });
    await lascia();
    const durante = testoVisibile(schermo.radice);
    expect(durante, 'controprova').toContain('Il tuo sito è in preparazione');
    expect(durante).not.toContain(FRASI.guasto);
    schermo.smonta();
  }, 60000);

  it('controprova: una pressione rifiutata che non cambia niente (il freno dei clic) l’avviso lo tiene, anche dopo la rilettura', async () => {
    rete(async () => new Response(JSON.stringify({ ok: false, error: { message: 'Too many requests' } }), { status: 429 }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    const schermo = await monto(qc);
    await lascia();
    await act(async () => { clicca(pulsante(schermo.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(schermo.radice.querySelector('[role="alert"]'))).toBe(FRASI.troppiClic);
    schermo.smonta();
  }, 60000);
});

describe('il ricontrollo vero (collaudatore 5-B)', () => {
  it('B-m2 — una lettura fallita mentre l’AD scrive non toglie «in preparazione» e non ferma il ricontrollo; a sito pronto si ferma', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const avanti = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    let risposta: 'in_corso' | 'guasto' | 'pronto' = 'in_corso';
    let letture = 0;
    vi.stubGlobal('fetch', async () => {
      letture += 1;
      if (risposta === 'guasto') return new Response(JSON.stringify({ ok: false, error: { message: 'Service Unavailable' } }), { status: 503 });
      const stato = risposta === 'pronto' ? { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO } : { ...base, stato: 'in_corso' };
      return new Response(JSON.stringify({ ok: true, data: stato }), { status: 200 });
    });
    const s = await monto(clientDelSito());
    await avanti(50);
    expect(testoVisibile(s.radice)).toContain('Il tuo sito è in preparazione');
    risposta = 'guasto';
    const primaDelGuasto = letture;
    await avanti(21_000);
    expect(letture, 'controprova: la lettura è caduta').toBeGreaterThan(primaDelGuasto);
    // Quello che si sapeva resta: niente «non riesco a leggere» al posto di «in preparazione».
    expect(testoVisibile(s.radice)).toContain('Il tuo sito è in preparazione');
    expect(testoVisibile(s.radice)).not.toContain(NON_LETTO);
    const dopoIlGuasto = letture;
    risposta = 'pronto';
    await avanti(21_000);
    expect(letture, 'dopo il guasto la pagina deve rileggere da sola').toBeGreaterThan(dopoIlGuasto);
    expect(testoVisibile(s.radice)).toContain('Il tuo sito è online');
    const ferme = letture;
    await avanti(120_000);
    expect(letture).toBe(ferme);
    s.smonta();
  }, 60000);

  it('B-m2 — con un sito online, una lettura fallita non toglie «Apri il tuo sito»', async () => {
    let guasto = false;
    vi.stubGlobal('fetch', async () => (guasto
      ? new Response('Service Unavailable', { status: 503 })
      : new Response(JSON.stringify({ ok: true, data: { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO } }), { status: 200 })));
    const qc = clientDelSito();
    const s = await monto(qc);
    await lascia();
    expect(testoVisibile(s.radice)).toContain('Apri il tuo sito');
    guasto = true;
    await act(async () => { await qc.invalidateQueries(); });
    await lascia();
    expect(qc.getQueryState(['seller', 'sito-generato'])?.status, 'controprova: l’ultima lettura è fallita').toBe('error');
    expect(testoVisibile(s.radice)).toContain('Apri il tuo sito');
    expect(testoVisibile(s.radice)).not.toContain(NON_LETTO);
    s.smonta();
  }, 60000);

  it('B-m2 — se una lettura buona non c’è mai stata, il riquadro dice «non riesco a leggere», lascia riprovare, e riprova da solo davvero', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const avanti = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    let guasto = true;
    vi.stubGlobal('fetch', async () => (guasto
      ? new Response('Service Unavailable', { status: 503 })
      : new Response(JSON.stringify({ ok: true, data: base }), { status: 200 })));
    const s = await monto(clientDelSito());
    await avanti(50);
    expect(testoVisibile(s.radice)).toContain(NON_LETTO);
    expect(pulsante(s.radice, 'Riprova')).toBeTruthy();
    // «riprovo da solo fra poco» è vero: dopo 21 secondi la pagina rilegge, e se il server è tornato si vede il pulsante.
    guasto = false;
    await avanti(21_000);
    expect(testoVisibile(s.radice)).not.toContain(NON_LETTO);
    expect(pulsante(s.radice, 'Genera il mio sito')).toBeTruthy();
    s.smonta();
  }, 60000);

  it('due schede: la seconda, tornandoci, rilegge anche coi 30 secondi di staleTime e non offre più «Genera il mio sito»', async () => {
    let corsa = false;
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        corsa = true;
        return new Response(JSON.stringify({ ok: true, data: { esito: 'partito' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, data: corsa ? { ...base, stato: 'in_corso' } : base }), { status: 200 });
    });
    const a = await monto(clientDelSito());
    const b = await monto(clientDelSito());
    await lascia(30);
    await act(async () => { clicca(pulsante(a.radice, 'Genera il mio sito')!); });
    await lascia(30);
    expect(testoVisibile(a.radice)).toContain('Il tuo sito è in preparazione');
    expect(testoVisibile(b.radice), 'controprova: la seconda scheda è rimasta indietro').toContain('Genera il mio sito');
    await act(async () => { window.dispatchEvent(new Event('visibilitychange')); });
    await lascia(30);
    expect(testoVisibile(b.radice)).toContain('Il tuo sito è in preparazione');
    expect(testoVisibile(b.radice)).not.toContain('Genera il mio sito');
    a.smonta(); b.smonta();
  }, 60000);

  it('B-m1 — sessione scaduta mentre si preme (401): il riquadro lo dice, invece di sparire senza una parola', async () => {
    let scaduta = false;
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') { scaduta = true; return new Response(JSON.stringify({ ok: false, error: { message: 'Authentication required' } }), { status: 401 }); }
      if (scaduta) return new Response(JSON.stringify({ ok: false, error: { message: 'Authentication required' } }), { status: 401 });
      return new Response(JSON.stringify({ ok: true, data: base }), { status: 200 });
    });
    const s = await monto(clientDelSito());
    await lascia(30);
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia(30);
    const testo = testoVisibile(s.radice);
    expect(testo).toContain('La tua sessione è scaduta: rientra e riprova.');
    expect(testo).not.toContain('Authentication');
    s.smonta();
  }, 60000);
});

describe('B-m4 — dopo la mezzanotte di Piacenza la pagina aperta rilegge da sola', () => {
  it('col pulsante fermo per i 3 di oggi, poco dopo mezzanotte rilegge, e il pulsante torna acceso', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    // Le 23:59:30 del 10 dicembre a Piacenza (22:59:30 in UTC).
    vi.setSystemTime(new Date('2026-12-10T22:59:30Z'));
    const mezzanotte = Date.parse('2026-12-10T23:00:00Z');
    const avanti = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    let letture = 0;
    vi.stubGlobal('fetch', async () => {
      letture += 1;
      const oggi = Date.now() < mezzanotte ? 3 : 0;
      return new Response(JSON.stringify({ ok: true, data: { ...base, conto: { ...base.conto!, usati: 3, rimasti: 7, provatiOggi: oggi } } }), { status: 200 });
    });
    const s = await monto(clientDelSito());
    await avanti(50);
    expect(testoVisibile(s.radice)).toContain(fraseTettoNegozio(3));
    expect(pulsante(s.radice, 'Genera il mio sito')?.disabled, 'controprova: il pulsante è fermo').toBe(true);
    const prima = letture;
    // Prima di mezzanotte (più il margine) nessuna lettura in più.
    await avanti(30_000);
    expect(letture).toBe(prima);
    await avanti(10_000);
    expect(letture, 'dopo mezzanotte la pagina rilegge da sola').toBeGreaterThan(prima);
    expect(testoVisibile(s.radice)).not.toContain(fraseTettoNegozio(3));
    expect(testoVisibile(s.radice)).toContain('Puoi generarlo ancora 7 volte su 10 questo mese.');
    expect(pulsante(s.radice, 'Genera il mio sito')?.disabled).toBe(false);
    s.smonta();
  }, 60000);
});
