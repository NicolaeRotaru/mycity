/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta, testoVisibile } from '@/tests/unit/aiuti/monta-componente';
import { accendi, clicca } from '@/tests/unit/aiuti/schermo';
import { FRASI, MOTIVI, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';

const SEGNO = 'Ultimo tentativo alle';

/**
 * IL RIQUADRO «GENERA IL MIO SITO» DOPO LA PRESSIONE — SETTIMO COLLAUDO (10/12/2026).
 *
 * Le prove dei collaudatori 6-B (pressione-e-rilettura) e 6-A (firma-col-conto) portate nel repo, più quelle delle cure
 * di questo giro. React-query vero con le impostazioni del sito (QueryProvider), la rete finta. Ognuna è rossa su
 * bf56f3f:
 *  · M2: dopo una pressione riuscita, se la rilettura cade, il riquadro tornava a «Genera il mio sito» col pulsante
 *    acceso e il conto di prima, e smetteva di ricontrollare. La risposta della pressione porta già lo stato nuovo:
 *    adesso vale finché non arriva una lettura buona, e dopo una lettura caduta si riprova ogni 21 secondi;
 *  · G8: mentre la seconda pressione aspetta, l'avviso della prima non resta a schermo (`setAvviso(null)` al clic);
 *  · A-m2: la firma dell'avviso guarda anche il conto delle prove di oggi;
 *  · B-m-b: con la sessione scaduta alla pressione c'è il collegamento per rientrare, che torna alla pagina;
 *  · B-m-c: «non da questo pulsante» non si legge dove pulsanti non ce n'è;
 *  · B-m-d: con n8n spento «Riprova» lasciava lo schermo uguale; adesso c'è l'ora dell'ultimo tentativo.
 */

const g = globalThis as Record<string, unknown>;
const base: StatoPerIlNegozio = {
  acceso: true, puoGenerare: true, perche: null, stato: 'nessuno', online: false, indirizzo: null, onlineDal: null,
  motivo: null, abbonato: false, pagine: 5, conto: { usati: 0, tetto: 10, rimasti: 10, oggiCePosto: true, provatiOggi: 0, tettoOggi: 3 },
};
const INDIRIZZO = 'https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e';
const inCorso = (): StatoPerIlNegozio => ({ ...base, stato: 'in_corso', conto: { ...base.conto!, usati: 1, rimasti: 9, provatiOggi: 1 } });

const clientDelSito = () => new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, gcTime: 300_000, refetchOnWindowFocus: false, refetchIntervalInBackground: false, retry: 1 }, mutations: { retry: 0 } },
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

async function monto(qc: QueryClient) {
  const mod = await monta('components/seller/GeneraIlSito.tsx', { veri: ['@tanstack/react-query'] });
  const Comp = mod.default as (p: unknown) => unknown;
  return accendi(() => createElement(QueryClientProvider, { client: qc }, createElement(Comp as never, {})));
}
const pulsante = (r: HTMLElement, testo: string) => Array.from(r.querySelectorAll('button')).find((b) => testoVisibile(b) === testo) as HTMLButtonElement | undefined;

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  delete g.__PERCORSO_FINTO__;
});

describe('collaudo 6-B: dopo una pressione riuscita, la rilettura che cade', () => {
  it('il riquadro non torna a «Genera il mio sito» col pulsante acceso, e ricontrolla da solo', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const avanti = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const srv = { stato: { ...base } as StatoPerIlNegozio, getCade: false, letture: 0 };
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        // Il server prende la corsa: l'AD scrive. La risposta arriva, con lo stato nuovo.
        srv.stato = inCorso();
        srv.getCade = true; // la rete del telefono cade subito dopo
        return json({ ok: true, data: { esito: 'partito', stato: srv.stato } });
      }
      srv.letture += 1;
      if (srv.getCade) throw new TypeError('Failed to fetch');
      return json({ ok: true, data: srv.stato });
    });
    const s = await monto(clientDelSito());
    await avanti(50);
    const p = pulsante(s.radice, 'Genera il mio sito');
    expect(p, 'controprova: il pulsante c’è').toBeTruthy();
    await act(async () => { clicca(p!); });
    await avanti(3_000); // la rilettura (e il suo unico nuovo tentativo, retry 1 del sito... qui retry:false) cadono
    const subito = testoVisibile(s.radice);
    // Il negozio ha appena premuto e l'AD sta scrivendo: il riquadro non deve offrire di nuovo «Genera il mio sito».
    expect(subito, 'dopo la pressione riuscita il riquadro offre di nuovo «Genera il mio sito» col conto di prima').not.toContain('Puoi generarlo ancora 10 volte su 10 questo mese.');
    s.smonta();
  }, 60000);

  it('… e la pagina ricontrolla da sola quando la rete torna (senza che il negozio tocchi niente)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const avanti = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const srv = { stato: { ...base } as StatoPerIlNegozio, getCade: false, letture: 0 };
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        srv.stato = inCorso();
        srv.getCade = true;
        return json({ ok: true, data: { esito: 'partito', stato: srv.stato } });
      }
      srv.letture += 1;
      if (srv.getCade) throw new TypeError('Failed to fetch');
      return json({ ok: true, data: srv.stato });
    });
    const s = await monto(clientDelSito());
    await avanti(50);
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await avanti(3_000);
    // La rete torna. L'AD finisce dopo 5 minuti: il sito è online.
    srv.getCade = false;
    const prima = srv.letture;
    srv.stato = { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T10:00:00Z', conto: { ...base.conto!, usati: 1, rimasti: 9, provatiOggi: 1 } };
    await avanti(5 * 60_000);
    expect(srv.letture, 'in 5 minuti la pagina non ha riletto nemmeno una volta').toBeGreaterThan(prima);
    expect(testoVisibile(s.radice)).toContain('Il tuo sito è online');
    s.smonta();
  }, 60000);
});

describe('settimo collaudo (M2): la risposta della pressione persa e la rilettura che cade', () => {
  it('l’ultima lettura buona diceva «nessun sito»: dopo una lettura caduta la pagina riprova da sola, e trova il sito', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const avanti = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const srv = { stato: { ...base } as StatoPerIlNegozio, getCade: false, letture: 0 };
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        // Il server prende la corsa, ma la risposta si perde: il riquadro non sa niente dello stato nuovo.
        srv.stato = inCorso();
        srv.getCade = true;
        throw new TypeError('Failed to fetch');
      }
      srv.letture += 1;
      if (srv.getCade) throw new TypeError('Failed to fetch');
      return json({ ok: true, data: srv.stato });
    });
    const s = await monto(clientDelSito());
    await avanti(50);
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await avanti(3_000);
    srv.getCade = false;
    const prima = srv.letture;
    srv.stato = { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T10:00:00Z', conto: { ...base.conto!, usati: 1, rimasti: 9, provatiOggi: 1 } };
    await avanti(30_000);
    expect(srv.letture, 'dopo la lettura caduta la pagina non ha più riletto').toBeGreaterThan(prima);
    expect(testoVisibile(s.radice)).toContain('Il tuo sito è online');
    s.smonta();
  }, 60000);
});

describe('collaudo 6-B: l’avviso con la firma, i casi limite', () => {
  async function scena(post: () => Promise<Response>, stato: StatoPerIlNegozio = base) {
    const srv = { stato: { ...stato } as StatoPerIlNegozio };
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => ((init?.method ?? 'GET') === 'POST' ? post() : json({ ok: true, data: srv.stato })));
    const qc = clientDelSito();
    const s = await monto(qc);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    return { s, srv, qc };
  }
  const lascia = async () => { for (let i = 0; i < 30; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  it('errore poi riuscita: dopo la seconda pressione l’avviso del primo errore non resta', async () => {
    let volta = 0;
    const { s, srv } = await scena(async () => {
      volta += 1;
      if (volta === 1) throw new TypeError('Failed to fetch');
      srv.stato = inCorso();
      return json({ ok: true, data: { esito: 'partito', stato: srv.stato } });
    });
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'controprova: il primo errore si vede').toContain(FRASI.guasto);
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t).toContain('Il tuo sito è in preparazione');
    expect(t).not.toContain(FRASI.guasto);
    s.smonta();
  }, 30000);

  it('rete caduta prima di arrivare (stato uguale): l’avviso resta ed è vero; non appare due volte', async () => {
    const { s } = await scena(async () => { throw new TypeError('Failed to fetch'); });
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t.split(FRASI.guasto).length - 1).toBe(1);
    s.smonta();
  }, 30000);

  it('due schede: il tetto dei 3 di oggi scatta nell’altra; la frase si legge una volta sola', async () => {
    const { s, srv } = await scena(async () => {
      srv.stato = { ...base, stato: 'errore', motivo: MOTIVI.fuoriTempo, conto: { ...base.conto!, provatiOggi: 3 } };
      return json({ ok: false, error: { message: 'Oggi hai già provato 3 volte: riprova domani.' } }, 409);
    }, { ...base, stato: 'errore', motivo: MOTIVI.fuoriTempo, conto: { ...base.conto!, provatiOggi: 2 } });
    await act(async () => { clicca(pulsante(s.radice, 'Riprova')!); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t.split('Oggi hai già provato 3 volte').length - 1).toBe(1);
    expect(pulsante(s.radice, 'Riprova')?.disabled).toBe(true);
    s.smonta();
  }, 30000);

  it('B-m-d — n8n spento: dopo «Riprova» lo schermo dice l’ora del tentativo, e la seconda pressione la cambia', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T14:42:07Z'));
    const st = { ...base, stato: 'da_collegare' as const, motivo: MOTIVI.nonPartito };
    const { s } = await scena(async () => json({ ok: false, error: { message: MOTIVI.nonPartito } }, 503), st);
    const prima = testoVisibile(s.radice);
    expect(prima, 'controprova: prima di premere nessun tentativo').not.toContain(SEGNO);
    await act(async () => { clicca(pulsante(s.radice, 'Riprova')!); });
    await lascia();
    expect(testoVisibile(s.radice)).toContain(`${SEGNO} 15:42:07.`);
    vi.setSystemTime(new Date('2026-12-10T14:42:09Z'));
    await act(async () => { clicca(pulsante(s.radice, 'Riprova')!); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t).toContain(`${SEGNO} 15:42:09.`);
    expect(t.split(SEGNO).length - 1, 'il segno si legge una volta sola').toBe(1);
    s.smonta();
  }, 30000);

  it('ottavo collaudo (A7a) — la pressione che lancia (rete giù): lo schermo dice anche l’ora del tentativo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T14:42:07Z'));
    const { s } = await scena(async () => { throw new TypeError('Failed to fetch'); });
    expect(testoVisibile(s.radice), 'controprova: prima di premere nessun tentativo').not.toContain(SEGNO);
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t).toContain(FRASI.guasto);
    expect(t).toContain(`${SEGNO} 15:42:07.`);
    s.smonta();
  }, 30000);

  it('ottavo collaudo (A5) — una risposta riuscita con lo stato «nessuno» non cancella dal riquadro il sito online, anche se la rilettura cade', async () => {
    const online: StatoPerIlNegozio = { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T09:00:00Z', conto: { ...base.conto!, usati: 1, rimasti: 9, provatiOggi: 1 } };
    let cade = false;
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        cade = true;
        return json({ ok: true, data: { esito: 'gia_in_corso', stato: { ...base, conto: { ...base.conto!, usati: 2, rimasti: 8, provatiOggi: 2 } } } });
      }
      if (cade) throw new TypeError('Failed to fetch');
      return json({ ok: true, data: online });
    });
    const s = await monto(clientDelSito());
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(testoVisibile(s.radice), 'controprova: il sito è online').toContain('Il tuo sito è online');
    await act(async () => { clicca(pulsante(s.radice, 'Rifai il sito')!); });
    await lascia();
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t, 'il riquadro dice ancora che il sito è online').toContain('Il tuo sito è online');
    expect(pulsante(s.radice, 'Genera il mio sito'), 'niente «Genera il mio sito», come se il sito non ci fosse').toBeUndefined();
    s.smonta();
  }, 30000);

  it('B-m-d — controprova: la pressione riuscita non lascia l’ora del tentativo', async () => {
    const { s, srv } = await scena(async () => {
      srv.stato = inCorso();
      return json({ ok: true, data: { esito: 'partito', stato: srv.stato } });
    });
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'controprova: la corsa è partita').toContain('Il tuo sito è in preparazione');
    expect(testoVisibile(s.radice)).not.toContain(SEGNO);
    s.smonta();
  }, 30000);

  it('B-m-d — un tentativo fallito, poi uno riuscito: a sito online l’ora del tentativo vecchio non resta', async () => {
    let volta = 0;
    const st = { ...base, stato: 'da_collegare' as const, motivo: MOTIVI.nonPartito };
    const { s, srv, qc } = await scena(async () => {
      volta += 1;
      if (volta === 1) return json({ ok: false, error: { message: MOTIVI.nonPartito } }, 503);
      srv.stato = inCorso();
      return json({ ok: true, data: { esito: 'partito', stato: srv.stato } });
    }, st);
    await act(async () => { clicca(pulsante(s.radice, 'Riprova')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'controprova: il primo tentativo si vede').toContain(SEGNO);
    await act(async () => { clicca(pulsante(s.radice, 'Riprova')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'controprova: la corsa è partita').toContain('Il tuo sito è in preparazione');
    // L'AD finisce: il sito è online. Il riquadro rilegge e mostra «Rifai il sito».
    srv.stato = { ...base, stato: 'pronto', online: true, indirizzo: INDIRIZZO, onlineDal: '2026-12-10T10:00:00Z', conto: { ...base.conto!, usati: 1, rimasti: 9, provatiOggi: 1 } };
    await act(async () => { await qc.invalidateQueries(); });
    await lascia();
    const t = testoVisibile(s.radice);
    expect(t, 'controprova: il sito è online').toContain('Il tuo sito è online');
    expect(t).not.toContain(SEGNO);
    s.smonta();
  }, 30000);

  it('B-m-c — chi ha il sito dall’ordine legge perché, senza «questo pulsante» dove pulsanti non ce n’è', async () => {
    const { s } = await scena(async () => json({ ok: true, data: {} }), { ...base, puoGenerare: false, perche: FRASI.dallOrdine });
    const t = testoVisibile(s.radice);
    expect(t, 'controprova').toContain(FRASI.dallOrdine);
    expect(s.radice.querySelectorAll('button').length, 'controprova: a schermo non c’è nessun pulsante').toBe(0);
    expect(t).not.toMatch(/pulsante/i);
    s.smonta();
  }, 30000);

  it('B-m-b — sessione scaduta alla pressione: c’è il collegamento per rientrare, che riporta a questa pagina', async () => {
    g.__PERCORSO_FINTO__ = '/seller/servizi/sito-web';
    const { s } = await scena(async () => json({ ok: false, error: { message: 'Unauthorized' } }, 401));
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'controprova').toContain(FRASI.sessioneScaduta);
    const rientra = Array.from(s.radice.querySelectorAll('a')).find((a) => testoVisibile(a) === 'Rientra');
    expect(rientra, 'nessun collegamento per rientrare').toBeTruthy();
    expect(rientra!.getAttribute('href')).toBe(`/sign-in?returnTo=${encodeURIComponent('/seller/servizi/sito-web')}`);
    s.smonta();
  }, 30000);

  it('G8 — mentre la seconda pressione aspetta la risposta, l’avviso del primo errore non resta a schermo', async () => {
    let volta = 0;
    let sblocca: (r: Response) => void = () => undefined;
    const { s } = await scena(() => {
      volta += 1;
      if (volta === 1) return Promise.reject(new TypeError('Failed to fetch'));
      return new Promise<Response>((ok) => { sblocca = ok; });
    });
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'controprova: il primo errore si vede').toContain(FRASI.guasto);
    await act(async () => { clicca(pulsante(s.radice, 'Genera il mio sito')!); });
    await lascia();
    expect(testoVisibile(s.radice), 'la seconda pressione è in corso e l’avviso della prima è ancora lì').not.toContain(FRASI.guasto);
    sblocca(json({ ok: false, error: { message: 'x' } }, 500));
    await lascia();
    s.smonta();
  }, 30000);
});

describe('collaudo 6-A (A-m2): la firma dell’avviso guarda anche il conto', () => {
  // Il mutante «firma senza il conto» sopravviveva alle prove del ramo. La pressione partita e chiusa senza sito, con lo
  // stesso motivo di prima, cambia solo il conto delle prove di oggi: la risposta persa non lascia «non riesco».
  it('pressione partita e chiusa senza sito col motivo di prima, risposta persa: niente «Non riesco a generare il sito adesso»', async () => {
    const st: StatoPerIlNegozio = { ...base, stato: 'errore', motivo: MOTIVI.nonFinito, conto: { ...base.conto!, provatiOggi: 1 } };
    const s = { stato: { ...st } as StatoPerIlNegozio, letturaDopo: 0, premuto: false };
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'POST') {
        s.stato = { ...st, conto: { ...st.conto!, provatiOggi: 2 } };
        s.premuto = true;
        throw new TypeError('Failed to fetch');
      }
      if (s.premuto) s.letturaDopo += 1;
      return json({ ok: true, data: s.stato });
    });
    const schermo = await monto(new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
    for (let i = 0; i < 40; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const p = pulsante(schermo.radice, 'Riprova');
    expect(p, 'controprova: il pulsante c’è').toBeTruthy();
    await act(async () => { clicca(p!); });
    for (let i = 0; i < 40; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(s.letturaDopo, 'controprova: dopo la pressione il riquadro ha riletto lo stato').toBeGreaterThan(0);
    expect(testoVisibile(schermo.radice)).not.toContain(FRASI.guasto);
    schermo.smonta();
  }, 60000);
});
