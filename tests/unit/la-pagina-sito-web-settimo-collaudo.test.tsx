/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * LA PAGINA «SITO WEB» COL SITO DEL PULSANTE — SETTIMO COLLAUDO (10/12/2026).
 *
 * Le prove del collaudatore 6-B portate nel repo, più quelle delle cure di questo giro. Il react-query è vero, la
 * pagina e il riquadro condividono la stessa domanda, e il preventivo è quello che il server calcola dal database
 * finto (lib/agenzia/leggi-preventivo.ts). Ognuna è rossa su bf56f3f:
 *  · M1-b: l'abbonato col sito del pulsante leggeva «Il tuo sito è online», «Questo ce l'hai già» e «Non hai ancora
 *    un sito tutto tuo» nella stessa pagina;
 *  · M3: senza la bozza dell'AD (quasi tutti) la pagina non diceva che il sito che va online è un altro;
 *  · m-a: con la lettura del riquadro caduta, o il negozio non approvato, «Dalla tua vetrina risulta a posto»;
 *  · m-e: «Se vuoi rifarlo, lo fai dal riquadro qui sopra» mentre il riquadro sta già scrivendo, senza pulsante;
 *    «da confermare dal titolare» senza un posto dove confermare;
 *  · B-m-b: con la sessione scaduta c'era solo «Riprova», che rileggeva con la sessione scaduta;
 *  · l'Analisi diceva «Non hai ancora un sito» col sito del pulsante online.
 */

const srv = vi.hoisted(() => ({
  preventivo: null as unknown,
  sito: null as unknown,
  bozza: null as unknown,
  letture: 0,
  db: null as unknown,
  servizio: 'sito-web',
}));

vi.mock('@/lib/supabase/server', async () => {
  const { supabaseFinto } = await import('@/tests/unit/agenzia/_supabase-finto');
  return { getAdminSupabase: () => supabaseFinto(srv.db as never) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined } }));
vi.mock('next/navigation', () => ({
  usePathname: () => `/seller/servizi/${srv.servizio}`,
  useParams: () => ({ servizio: srv.servizio }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: '0de1905e-7000-4000-8000-0000000000bb' } } }), signOut: async () => ({}) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: srv.bozza ? { bozza: srv.bozza } : null, error: null }) }) }) }),
    rpc: async () => ({ data: null }),
  },
}));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: 's-1', role: 'seller', store_name: 'Forno di Prova', is_approved: true }, userEmail: 'p@p.it', isAuthenticated: true, isSeller: true }),
}));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { testoVisibile } from '@/tests/unit/aiuti/monta-componente';
import { leggiPreventivo } from '@/lib/agenzia/leggi-preventivo';
import { FRASI, GIA_A_POSTO } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';
import { BASE, BOZZA_AD, CONTO, ID, ONLINE, dbDelNegozio, type Negozio } from '@/tests/unit/agenzia/_banco-del-sito-del-pulsante';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

async function preventivoDal(n: Negozio) {
  srv.db = dbDelNegozio(n);
  return JSON.parse(JSON.stringify((await leggiPreventivo(ID)).preventivo));
}

async function lascia(volte = 30) {
  for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const accesi: Root[] = [];
async function pagina() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } } });
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(PaginaDelServizio))); });
  await lascia();
  return { radice, testo: () => testoVisibile(radice) };
}

beforeEach(() => {
  srv.sito = BASE; srv.bozza = null; srv.letture = 0; srv.servizio = 'sito-web';
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('/api/seller/preventivo')) return json({ ok: true, data: srv.preventivo });
    if (u.startsWith('/api/seller/scheda-cliente')) return json({ ok: true, data: { scheda: null, aperta: false } });
    if (u.startsWith('/api/seller/lavoro-consegnato')) return json({ ok: true, data: { lavoro: null, ordine: null } });
    if (u.startsWith('/api/seller/canali')) return json({ ok: true, data: { canali: { instagram: 'forno' } } });
    if (u.startsWith('/api/seller/pagella')) return json({ ok: true, data: null });
    if (u.startsWith('/api/seller/sito-generato')) {
      if ((init?.method ?? 'GET') === 'POST') return json({ ok: true, data: {} });
      srv.letture += 1;
      if (srv.sito === 'guasto') return json({ ok: false, error: { message: 'Non riesco a leggere il tuo sito adesso. Riprova fra poco.' } }, 503);
      if (srv.sito === 401) return json({ ok: false, error: { message: 'Unauthorized' } }, 401);
      return json({ ok: true, data: srv.sito });
    }
    throw new Error(`indirizzo inatteso nella prova: ${u}`);
  });
});
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('settimo collaudo: la pagina «Sito web» col sito del pulsante', () => {
  it('M1-b — ABBONATO col sito del pulsante online: la pagina non dice anche «Non hai ancora un sito tutto tuo»', async () => {
    srv.preventivo = await preventivoDal({ sitoDelPulsante: true, abbonato: true });
    // Nicola, 10/12/2026: con l'abbonamento il mese non ha tetto (`tetto` e `rimasti` null), restano 3 al giorno.
    srv.sito = { ...ONLINE, abbonato: true, conto: { ...CONTO, usati: 1, tetto: null, rimasti: null, provatiOggi: 1 } };
    const t = (await pagina()).testo();
    expect(t, 'controprova: il riquadro dice che il sito è online').toContain('Il tuo sito è online');
    expect(t, 'l’abbonato legge il vero: niente tetto del mese, 3 al giorno').toContain('Con l’abbonamento puoi rifarlo quando vuoi, fino a 3 volte al giorno.');
    expect(t, 'nessun numero del mese inventato per l’abbonato').not.toMatch(/volt[ae] su \d+ questo mese/);
    expect(t, 'controprova: e la pagina dice «ce l’hai già»').toContain('Questo ce l');
    expect(t).not.toContain('Non hai ancora un sito tutto tuo');
    // Le frasi scritte per un sito fatto da altri e misurato da Google non escono per il sito del pulsante.
    expect(t).not.toMatch(/Rifacciamo il tuo sito|Colleghiamo il tuo sito|A vederlo, il sito|Google gli dà/);
  });

  it('M1-b — controprova: l’abbonato senza nessun sito legge ancora «Non hai ancora un sito tutto tuo»', async () => {
    srv.preventivo = await preventivoDal({ abbonato: true });
    srv.sito = { ...BASE, abbonato: true, conto: { ...CONTO, tetto: null, rimasti: null } };
    const t = (await pagina()).testo();
    expect(t).toContain('Non hai ancora un sito tutto tuo');
    expect(t).toContain('Con l’abbonamento puoi generarlo quando vuoi, fino a 3 volte al giorno.');
  });

  it('M3 — senza bozza dell’AD (il caso di quasi tutti): sotto il pulsante che mette online subito, la bozza dice quale sito va online', async () => {
    srv.preventivo = await preventivoDal({});
    srv.sito = BASE; srv.bozza = null;
    const t = (await pagina()).testo();
    expect(t, 'controprova: il riquadro c’è e promette online subito').toContain('lo mettiamo online appena è pronto');
    expect(t, 'controprova: la bozza fatta coi dati c’è').toContain('testi e foto li completiamo insieme');
    expect(t).toContain('Il sito che va online è un altro');
  });

  it.each([
    ['la lettura del pulsante non riesce', 'guasto' as const],
    ['il negozio non è approvato', { ...ONLINE, puoGenerare: false, perche: FRASI.nonApprovato }],
  ])('m-a — vetrina SENZA sito, sito del pulsante online, %s: la pagina dice di che sito si parla, non «Dalla tua vetrina»', async (_c, sito) => {
    srv.preventivo = await preventivoDal({ sitoDelPulsante: true });
    srv.sito = sito;
    const t = (await pagina()).testo();
    expect(t, 'controprova').toContain('Questo ce l');
    expect(t).not.toContain('Dalla tua vetrina risulta a posto');
    expect(t).toContain(GIA_A_POSTO.delPulsante);
  });

  it('m-a — controprova: un sito suo «a posto» e nessun sito del pulsante: resta «Dalla tua vetrina risulta a posto»', async () => {
    // Il preventivo di un negozio col sito suo già a posto (per esempio di pregio, giudicato dall'AD): il sito non manca.
    const p = await preventivoDal({ website: 'https://www.fornodiprova.it' }) as { righe: { id: string }[]; giaAPosto: string[]; sitoDelPulsante?: boolean };
    srv.preventivo = { ...p, righe: p.righe.filter((r) => r.id !== 'sito_web'), giaAPosto: [...p.giaAPosto.filter((x) => x !== 'sito_web'), 'sito_web'], sitoDelPulsante: false };
    srv.sito = 'guasto';
    const t = (await pagina()).testo();
    expect(t).toContain('Dalla tua vetrina risulta a posto');
    expect(t).not.toContain(GIA_A_POSTO.delPulsante);
  });

  it('m-e — il riquadro sta già scrivendo il sito nuovo: niente «lo rifai dal riquadro», ma «in preparazione»', async () => {
    srv.preventivo = await preventivoDal({ sitoDelPulsante: true });
    srv.sito = { ...ONLINE, stato: 'in_corso', conto: { ...CONTO, usati: 2, rimasti: 8, provatiOggi: 2 } };
    const t = (await pagina()).testo();
    expect(t, 'controprova: il riquadro scrive').toContain('Il tuo sito è in preparazione');
    expect(t).not.toContain(GIA_A_POSTO.rifallo);
    expect(t).toContain(GIA_A_POSTO.inCorso);
  });

  it('m-e — controprova: col pulsante acceso la pagina dice che si rifà dal riquadro', async () => {
    srv.preventivo = await preventivoDal({ sitoDelPulsante: true });
    srv.sito = ONLINE;
    expect((await pagina()).testo()).toContain(GIA_A_POSTO.rifallo);
  });

  it('m-e — col pulsante fermo (i 3 di oggi) la pagina non dice «lo rifai dal riquadro»', async () => {
    srv.preventivo = await preventivoDal({ sitoDelPulsante: true });
    srv.sito = { ...ONLINE, conto: { ...CONTO, usati: 3, rimasti: 7, provatiOggi: 3 } };
    const t = (await pagina()).testo();
    expect(t).not.toContain(GIA_A_POSTO.rifallo);
    expect(t).toContain(GIA_A_POSTO.delPulsante);
  });

  it('m-e — la bozza dell’AD non chiede al titolare di confermare dove non può farlo', async () => {
    srv.preventivo = await preventivoDal({});
    srv.sito = BASE; srv.bozza = BOZZA_AD;
    const t = (await pagina()).testo();
    expect(t, 'controprova: la bozza dell’AD c’è').toContain('Un forno di quartiere a Piacenza');
    expect(t).not.toContain('da confermare dal titolare');
    expect(t).toContain('non ancora confermato da te');
  });

  it('B-m-b — sessione scaduta: il riquadro porta a rientrare, e dopo l’accesso si torna alla pagina', async () => {
    srv.preventivo = await preventivoDal({});
    srv.sito = 401;
    const p = await pagina();
    expect(p.testo(), 'controprova').toContain(FRASI.sessioneScaduta);
    const rientra = Array.from(p.radice.querySelectorAll('a')).find((a) => testoVisibile(a) === 'Rientra');
    expect(rientra, 'nessun collegamento per rientrare').toBeTruthy();
    expect(rientra!.getAttribute('href')).toBe(`/sign-in?returnTo=${encodeURIComponent('/seller/servizi/sito-web')}`);
    expect(Array.from(p.radice.querySelectorAll('button')).some((b) => testoVisibile(b) === 'Riprova'), '«Riprova» rilegge con la sessione scaduta').toBe(false);
  });

  it('Analisi — col sito del pulsante online il primo numero non dice «Non hai ancora un sito»', async () => {
    srv.servizio = 'analisi';
    srv.preventivo = await preventivoDal({ sitoDelPulsante: true });
    const t = (await pagina()).testo();
    expect(t, 'controprova: l’assaggio c’è').toContain('qui non lo misuriamo');
    expect(t).not.toContain('Non hai ancora un sito: lo misuriamo quando c’è.');
  });

  it('Analisi — controprova: senza nessun sito resta «Non hai ancora un sito»', async () => {
    srv.servizio = 'analisi';
    srv.preventivo = await preventivoDal({});
    expect((await pagina()).testo()).toContain('Non hai ancora un sito: lo misuriamo quando c’è.');
  });
});
