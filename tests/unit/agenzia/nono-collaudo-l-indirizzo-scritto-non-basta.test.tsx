/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * NONO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — L'INDIRIZZO SCRITTO NON BASTA (10/12/2026).
 *
 * Le prove dei collaudatori 8-A (zz-c8a-schermate.test.tsx: C8A-1, C8A-1b, C8A-4) e 8-B (difetti8.test.tsx: G-1, M-3)
 * portate nel ramo, senza l'interruttore: Nicola, il 10/12 alle 22:10, ha deciso che il sito del pulsante conta
 * sempre, e l'interruttore non c'è più. Catena vera: database finto → leggiPreventivo VERO → la pagina «Sito web» vera
 * (react-query vero), «La tua attività su 12 voci» vera, l'Analisi vera, il link pubblico vero.
 *
 *  · G-1 (grave): un indirizzo `/sito/<nome>-<8 cifre>` scritto in «I tuoi canali» valeva come «sito del pulsante»
 *    anche se il negozio non aveva mai premuto: il sito di un altro negozio, il sito nato con l'ordine. La pagina
 *    toglieva il pulsante «Genera il mio sito» e diceva «È il sito che hai generato con il pulsante». Adesso la prova
 *    del sito del pulsante è solo la riga del negozio nel database; l'indirizzo scritto toglie solo il «sito suo».
 *  · M-3 (medio): la vetrina `https://www.mycity-marketplace.com/store/<id>` scritta come sito. Le 12 voci la
 *    riconoscevano, il preventivo, l'offerta, l'Analisi e la misura di Google no: «Rifacciamo il tuo sito»,
 *    «Analizza il mio sito». Adesso il riconoscitore è uno solo (lib/agenzia/indirizzi-nostri.ts).
 *  · B m-2 (minore): `/sito/` senza il nome, o senza le 8 cifre, sul nostro dominio valeva come sito suo.
 *
 * Ogni prova qui è rossa su e4b5fdd e verde dopo la cura.
 */

const srv = vi.hoisted(() => ({
  servizio: 'sito-web',
  preventivo: null as unknown,
  sito: null as unknown,
  analisi: { sito: null, canali: null } as unknown,
  rigaAnalisi: null as unknown,
  canali: {} as Record<string, string>,
  db: null as unknown,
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
  redirect: () => { throw new Error('NEXT_REDIRECT'); },
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: '0de1905e-7000-4000-8000-0000000000bb' } } }), signOut: async () => ({}) },
    from: (t: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === 'analisi_negozi' ? srv.rigaAnalisi : null, error: null }) }) }) }),
    rpc: async () => ({ data: null }),
  },
}));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { id: 's-1', role: 'seller', store_name: 'Forno di Prova', is_approved: true }, userEmail: 'p@p.it', isAuthenticated: true, isSeller: true }),
}));
vi.mock('@/components/hooks/useBottomSheetA11y', () => ({ useBottomSheetA11y: () => undefined }));
vi.mock('@/components/ui/LoadingState', () => ({ LoadingState: () => null }));
vi.mock('@/lib/agenzia/preventivo-col-codice', async (orig) => ({
  ...(await orig<object>()),
  leggiPreventivoColCodice: async () => ({ sellerId: '0de1905e-7000-4000-8000-0000000000bb', stato: 'aperto', fasciaScelta: null, nomeAttivita: 'Forno di Prova' }),
}));
vi.mock('@/lib/agenzia/scheda-dopo-abbonamento', async (orig) => ({
  ...(await orig<object>()),
  leggiSchedaEPagellaAperte: async () => false,
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { testoVisibile } from '@/tests/unit/aiuti/monta-componente';
import { leggiPreventivo } from '@/lib/agenzia/leggi-preventivo';
import { FRASE_INDIRIZZO_NOSTRO } from '@/lib/agenzia/preventivo';
import { GIA_A_POSTO, MOTIVI, NON_CONTATO, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import { FRASI_DEL_TUO_SITO } from '@/components/seller/AnalisiDelBusiness';
import { FRASE_NOSTRO_NON_TUO } from '@/lib/digitalizzazione/dodici-voci';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';
import ServizioDemo from '@/app/preventivo/[codice]/(demo)/servizi/[servizio]/page';
import RiquadroDodiciVoci from '@/components/seller/RiquadroDodiciVoci';
import { ALTRO, BASE, CONTO, ID, INDIRIZZO, ONLINE, dbDelNegozio, type Negozio } from './_banco-del-sito-del-pulsante';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const accesi: Root[] = [];
async function lascia(volte = 30) { for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }

beforeEach(() => {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('/api/seller/preventivo')) return json({ ok: true, data: srv.preventivo });
    if (u.startsWith('/api/seller/scheda-cliente')) return json({ ok: true, data: { scheda: null, aperta: false } });
    if (u.startsWith('/api/seller/lavoro-consegnato')) return json({ ok: true, data: { lavoro: null, ordine: null } });
    if (u.startsWith('/api/seller/analisi')) return json({ ok: true, data: srv.analisi });
    if (u.startsWith('/api/seller/canali')) return json({ ok: true, data: { canali: srv.canali } });
    if (u.startsWith('/api/seller/pagella')) return json({ ok: true, data: null });
    if (u.startsWith('/api/seller/dodici-voci')) return json({ ok: false }, 503);
    if (u.startsWith('/api/seller/sito-generato')) {
      if ((init?.method ?? 'GET') === 'POST') return json({ ok: true, data: {} });
      return json({ ok: true, data: srv.sito });
    }
    return json({ ok: false }, 404);
  });
});
afterEach(() => { chiudi(); vi.unstubAllGlobals(); });
function chiudi() { for (const r of accesi.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; }

/** Il riquadro di un abbonato: nessun tetto del mese (Nicola, 10/12/2026), 3 al giorno. */
// Nicola, 10/12/2026: con l'abbonamento il mese non ha tetto (`tetto` e `rimasti` null).
const abbonato = (s: StatoPerIlNegozio): StatoPerIlNegozio => ({ ...s, abbonato: true, pagine: 7, conto: s.conto && { ...s.conto, tetto: null, rimasti: null } });
const IN_CORSO: StatoPerIlNegozio = { ...BASE, stato: 'in_corso', conto: { ...CONTO, usati: 1, rimasti: 9, provatiOggi: 1 } };

async function prepara(n: Negozio, sito: unknown) {
  srv.db = dbDelNegozio(n);
  srv.preventivo = JSON.parse(JSON.stringify((await leggiPreventivo(ID)).preventivo));
  srv.sito = sito;
  srv.canali = { instagram: 'forno', ...(n.website ? { website: n.website } : {}) };
  const misura = (srv.db as { tabelle: { analisi_negozi: Array<{ sito: unknown }> } }).tabelle.analisi_negozi[0]?.sito ?? null;
  srv.analisi = { sito: misura, canali: null };
  srv.rigaAnalisi = misura ? { sito: misura, canali: null, canali_richiesti_il: null, canali_il: null } : null;
}
async function disegna(el: unknown) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } } });
  const radice = document.createElement('div');
  document.body.appendChild(radice);
  const root = createRoot(radice);
  accesi.push(root);
  await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, el as never)); });
  await lascia();
  return radice;
}

/** Le quattro schermate dello stesso negozio, come le legge: la pagina «Sito web», le 12 voci, l'Analisi, il link pubblico. */
async function schermate(n: Negozio, sito: StatoPerIlNegozio) {
  await prepara(n, sito);
  srv.servizio = 'sito-web';
  let r = await disegna(createElement(PaginaDelServizio));
  const pagina = testoVisibile(r);
  const pulsanti = Array.from(r.querySelectorAll('button')).map((b) => testoVisibile(b));
  chiudi();
  r = await disegna(createElement(RiquadroDodiciVoci, { haVenduto: false }));
  const li = Array.from(r.querySelectorAll('li[data-stato]')).find((x) => testoVisibile(x as HTMLElement).startsWith('Un sito tuo')) as HTMLElement;
  const voce = { stato: li.getAttribute('data-stato'), testo: testoVisibile(li) };
  chiudi();
  srv.servizio = 'analisi';
  r = await disegna(createElement(PaginaDelServizio));
  const analisi = testoVisibile(r);
  const analizza = Array.from(r.querySelectorAll('button')).some((b) => /Analizza/.test(testoVisibile(b)));
  chiudi();
  const el = await ServizioDemo({ params: Promise.resolve({ codice: 'a'.repeat(64), servizio: 'sito-web' }) });
  const link = renderToStaticMarkup(el as never).replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const prev = srv.preventivo as { sitoDelPulsante?: boolean; giaAPosto: string[] };
  return { pagina, pulsanti, voce, analisi, analizza, link, sitoDelPulsante: prev.sitoDelPulsante, giaAPosto: prev.giaAPosto.includes('sito_web') };
}

const DEL_PULSANTE = 'generato con il pulsante';
/** Un sito suo su Vercel che ha «/sito/» nel percorso (collaudo 8-A). */
const VERCEL_SUO = 'https://forno-rossi.vercel.app/sito/menu-20240101';
/** Il sito nato con l'ordine di SDG sul suo indirizzo di Vercel (t-91c8a3: resta a parte, ma non è «del pulsante»). */
const SDG_SU_VERCEL = 'https://forno-di-prova.vercel.app';

describe('G-1 — un indirizzo /sito/… scritto in «I tuoi canali», senza aver mai premuto il pulsante', () => {
  it.each([
    ['gratis, il sito di un altro negozio', { website: ALTRO }, BASE],
    ['abbonato, il sito di un altro negozio', { website: ALTRO, abbonato: true }, abbonato(BASE)],
    ['gratis, col suo prefisso ma senza la riga del pulsante (il sito dell’ordine)', { website: INDIRIZZO }, BASE],
    ['abbonato, col suo prefisso ma senza la riga del pulsante', { website: INDIRIZZO, abbonato: true }, abbonato(BASE)],
  ] as const)('%s: il pulsante «Genera il mio sito» c’è e nessuna schermata dice che il sito l’ha generato lui', async (_c, n, sito) => {
    const s = await schermate(n, sito);
    const falsi: string[] = [];
    if (s.sitoDelPulsante) falsi.push('il preventivo dice sitoDelPulsante = true');
    if (!s.pulsanti.includes('Genera il mio sito')) falsi.push(`pagina «Sito web»: niente pulsante «Genera il mio sito» (pulsanti: ${s.pulsanti.join(' | ')})`);
    if (s.pagina.includes(GIA_A_POSTO.delPulsante) || s.pagina.includes(DEL_PULSANTE)) falsi.push(`pagina «Sito web»: «${s.pagina.slice(0, 200)}»`);
    if (s.voce.testo.includes(DEL_PULSANTE)) falsi.push(`12 voci [${s.voce.stato}]: «${s.voce.testo}»`);
    if (s.analisi.includes(DEL_PULSANTE)) falsi.push(`Analisi: «${s.analisi.slice(0, 300)}»`);
    if (s.link.includes(GIA_A_POSTO.delPulsante) || s.link.includes(DEL_PULSANTE)) falsi.push(`link pubblico: «${s.link.slice(0, 300)}»`);
    expect(falsi, falsi.join('\n')).toEqual([]);
  }, 60_000);

  it.each([
    ['gratis', { website: ALTRO }, BASE],
    ['abbonato', { website: ALTRO, abbonato: true }, abbonato(BASE)],
  ] as const)('%s: le frasi dicono il vero — è un sito fatto da MyCity, ma non risulta generato da te', async (_c, n, sito) => {
    const s = await schermate(n, sito);
    expect(s.voce.testo, '12 voci').toContain(FRASE_NOSTRO_NON_TUO);
    expect(s.voce.stato).not.toBe('si');
    expect(s.analisi, 'Analisi').toContain(FRASI_DEL_TUO_SITO.nostroNonTuo);
    expect(s.analizza, 'Analisi: Google non misura un sito fatto da noi').toBe(false);
    expect(s.link, 'link pubblico').toContain(FRASE_INDIRIZZO_NOSTRO.sito);
    expect(s.giaAPosto, 'il preventivo non lo mette fra le cose già a posto').toBe(false);
  }, 60_000);

  it('prima corsa in preparazione con l’indirizzo di un altro: niente «Questo ce l’hai già», e le 12 voci non dicono «è online»', async () => {
    const s = await schermate({ website: ALTRO, primaCorsa: true }, IN_CORSO);
    expect(s.pagina).toContain('Il tuo sito è in preparazione');
    expect(s.pagina).not.toContain('Questo ce l\'hai già');
    expect(s.voce.testo).not.toContain('è online');
  }, 60_000);

  it.each([['un sito suo su Vercel con /sito/ nel percorso', VERCEL_SUO], ['il sito dell’ordine sul suo indirizzo di Vercel', SDG_SU_VERCEL]] as const)(
    '%s: nessuna schermata dice «generato con il pulsante»',
    async (_c, website) => {
      const s = await schermate({ website }, BASE);
      expect(s.pulsanti).toContain('Genera il mio sito');
      for (const [dove, testo] of [['pagina', s.pagina], ['12 voci', s.voce.testo], ['Analisi', s.analisi], ['link', s.link]] as const) {
        expect(testo, dove).not.toContain(DEL_PULSANTE);
      }
    },
    60_000,
  );

  it('controprova: col suo indirizzo E la sua riga del pulsante online, tutto dice «ce l’hai»', async () => {
    const s = await schermate({ website: INDIRIZZO, sitoDelPulsante: true }, ONLINE);
    expect(s.sitoDelPulsante).toBe(true);
    expect(s.voce.stato).toBe('si');
    expect(s.voce.testo).toContain('Il sito che hai generato con il pulsante «Genera il mio sito» è online.');
    expect(s.pagina).toContain('Questo ce l\'hai già');
    expect(s.pulsanti).toContain('Rifai il sito');
    expect(s.link).toContain(GIA_A_POSTO.delPulsante);
  }, 60_000);

  it('controprova: la riga del pulsante online senza niente scritto in «I tuoi canali» basta da sola', async () => {
    const s = await schermate({ sitoDelPulsante: true }, ONLINE);
    expect(s.sitoDelPulsante).toBe(true);
    expect(s.voce.stato).toBe('si');
    expect(s.pagina).toContain('Questo ce l\'hai già');
  }, 60_000);
});

const VETRINA = `https://www.mycity-marketplace.com/store/${ID}`;

describe('M-3 — la vetrina su MyCity scritta in «I tuoi canali»', () => {
  it.each([
    ['gratis, senza sito del pulsante', { website: VETRINA }, BASE],
    ['abbonato, senza sito del pulsante', { website: VETRINA, abbonato: true }, abbonato(BASE)],
    ['gratis, col sito del pulsante online', { website: VETRINA, sitoDelPulsante: true }, ONLINE],
    ['col percorso vecchio della vetrina', { website: 'https://www.mycity-marketplace.com/store/forno-di-prova' }, BASE],
  ] as const)('%s: nessuna schermata la tratta come il sito suo', async (_c, n, sito) => {
    const s = await schermate(n, sito);
    const falsi: string[] = [];
    if (s.link.includes('Rifacciamo il tuo sito')) falsi.push(`link pubblico: «${s.link.slice(0, 300)}»`);
    if (s.link.includes('Il tuo sito c’è')) falsi.push(`link pubblico: «${s.link.slice(0, 300)}»`);
    if (s.analizza) falsi.push(`Analisi: c’è «Analizza il mio sito» (Google misurerebbe la vetrina) — «${s.analisi.slice(0, 300)}»`);
    if (!s.voce.testo.includes('vetrina') && s.voce.stato !== 'si') falsi.push(`12 voci [${s.voce.stato}]: «${s.voce.testo}»`);
    expect(falsi, falsi.join('\n')).toEqual([]);
  }, 60_000);

  it('senza sito del pulsante, le frasi dicono che è la vetrina e che non conta come sito', async () => {
    const s = await schermate({ website: VETRINA }, BASE);
    expect(s.voce.testo).toContain('vetrina');
    expect(s.voce.stato).not.toBe('si');
    expect(s.analisi).toContain(FRASI_DEL_TUO_SITO.vetrina);
    expect(s.link).toContain(FRASE_INDIRIZZO_NOSTRO['vetrina-sua']);
    expect(s.pulsanti).toContain('Genera il mio sito');
  }, 60_000);
});

describe('B m-2 — qualunque /sito/ sul nostro dominio è nostro', () => {
  it.each([
    ['/sito/ senza il nome', 'https://www.mycity-marketplace.com/sito/'],
    ['/sito/ senza le 8 cifre', 'https://www.mycity-marketplace.com/sito/forno-di-prova'],
  ])('%s: non vale come sito suo, niente «Analizza il mio sito» né «Rifacciamo il tuo sito»', async (_c, website) => {
    const s = await schermate({ website }, BASE);
    expect(s.analizza).toBe(false);
    expect(s.link).not.toContain('Rifacciamo il tuo sito');
    expect(s.voce.stato).not.toBe('si');
    expect(s.pulsanti).toContain('Genera il mio sito');
  }, 60_000);
});

/**
 * DECIMO COLLAUDO (11/12/2026) — le prove del collaudatore 9-B (difetti9.test.tsx: M-1, m-1) sullo stesso banco: le
 * quattro schermate vere dello stesso negozio. Rosse su ebc424e, verdi dopo la cura.
 */
const VETRINA_ALTRA = 'https://www.mycity-marketplace.com/store/ffb27af9-1111-4000-8000-000000000001';
const dove = (s: Awaited<ReturnType<typeof schermate>>, re: RegExp) =>
  ([['pagina «Sito web»', s.pagina], [`12 voci [${s.voce.stato}]`, s.voce.testo], ['Analisi', s.analisi], ['link pubblico', s.link]] as const)
    .filter(([, testo]) => re.test(testo))
    .map(([nome, testo]) => `${nome}: «…${(testo.match(new RegExp(`.{0,70}${re.source}.{0,50}`)) ?? [''])[0]}…»`);

describe('decimo collaudo (B M-1) — un indirizzo del marketplace che NON è la sua vetrina: nessuna schermata dice «è la tua vetrina»', () => {
  it.each([
    ['gratis, la vetrina di UN ALTRO negozio', { website: VETRINA_ALTRA }, BASE, 'è la vetrina di un altro negozio su MyCity, non la tua'],
    ['abbonato, la vetrina di UN ALTRO negozio', { website: VETRINA_ALTRA, abbonato: true }, abbonato(BASE), 'è la vetrina di un altro negozio su MyCity, non la tua'],
    ['gratis, la pagina principale del marketplace', { website: 'https://www.mycity-marketplace.com/' }, BASE, 'è una pagina di MyCity, non un sito tuo'],
    ['abbonato, la pagina principale scritta senza https', { website: 'mycity-marketplace.com', abbonato: true }, abbonato(BASE), 'è una pagina di MyCity, non un sito tuo'],
    ['gratis, la pagina «Sito web» del suo pannello', { website: 'https://www.mycity-marketplace.com/seller/servizi/sito_web' }, BASE, 'è una pagina di MyCity, non un sito tuo'],
  ] as const)('%s', async (_c, n, sito, vero) => {
    const s = await schermate(n, sito);
    const falsi = dove(s, /è la tua vetrina/);
    expect(falsi, `${n.website}\n${falsi.join('\n')}`).toEqual([]);
    // E la frase vera c'è: nel preventivo (pagina e link) e nell'Analisi.
    expect(dove(s, new RegExp(vero)).length, `«${vero}» in: ${dove(s, new RegExp(vero)).join(' | ')}`).toBeGreaterThanOrEqual(3);
    expect(s.analizza, 'nemmeno Google la misura').toBe(false);
  }, 60_000);

  it('controprova (9-B): la SUA vetrina scritta come sito è riconosciuta come la sua in almeno tre schermate', async () => {
    const s = await schermate({ website: VETRINA }, BASE);
    expect(dove(s, /è la tua vetrina/).length).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it('controprova: abbonato con la sua vetrina, anche le 12 voci dicono «la tua vetrina»', async () => {
    const s = await schermate({ website: VETRINA, abbonato: true }, abbonato(BASE));
    expect(s.voce.testo).toContain('è la tua vetrina su MyCity');
    expect(dove(s, /è la tua vetrina/).length).toBe(4);
  }, 60_000);
});

describe('decimo collaudo (B m-1) — l’abbonato non ha un tetto del mese: il riquadro non gli dice «non conta nel tuo mese»', () => {
  const online = (motivo: string, statoCorsa: StatoPerIlNegozio['stato']) =>
    ({ ...ONLINE, stato: statoCorsa, motivo, conto: { ...ONLINE.conto!, usati: 3, provatiOggi: 2 } }) as StatoPerIlNegozio;
  it.each([
    // Le frasi per intero (NON_CONTATO_ABBONATO in lib/agenzia/sito-dal-pulsante-pagina.ts).
    ['restituita (conta fra le 3 di oggi)', MOTIVI.fuoriTempo, 'errore', 'Con l’abbonamento non hai un tetto al mese: questa volta conta solo fra le 3 di oggi.'],
    ['n8n spento (non conta da nessuna parte)', MOTIVI.nonPartito, 'da_collegare', 'Questa volta non conta, nemmeno fra le 3 volte di oggi.'],
  ] as const)('abbonato, sito online, %s', async (_c, motivo, statoCorsa, fine) => {
    const s = await schermate({ sitoDelPulsante: true, abbonato: true }, abbonato(online(motivo, statoCorsa)));
    const riquadro = s.pagina.split('Questo ce l\'hai già')[0];
    expect(/nel tuo mese/.test(riquadro), riquadro).toBe(false);
    expect(riquadro).toContain(fine);
  }, 60_000);
  it('controprova: al negozio gratis il motivo dice ancora che non conta nel suo mese', async () => {
    const s = await schermate({ sitoDelPulsante: true }, online(MOTIVI.fuoriTempo, 'errore'));
    expect(s.pagina).toContain(NON_CONTATO);
  }, 60_000);
});
