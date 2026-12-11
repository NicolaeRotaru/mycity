/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * OTTAVO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — LE SCHERMATE (10/12/2026).
 *
 * Le prove del collaudatore 7-B (difetti7.test.tsx) e 7-A (zz-c7a-pagina.test.tsx) portate nel repo, più quelle delle
 * cure di questo giro. Catena vera: database finto → leggiPreventivo VERO → la pagina vera (react-query vero), il link
 * pubblico vero, «La tua attività su 12 voci» vera. Ognuna delle «[DIFETTO]» è rossa su 387052b:
 *  · M-A: l'Analisi di chi ha solo il sito del pulsante diceva in alto «qui non lo misuriamo» e sotto «Se hai un sito,
 *    scrivi l'indirizzo in «I tuoi canali»… Se non ce l'hai, guarda il servizio «Sito web»»;
 *  · M-B: l'indirizzo del sito del pulsante scritto in «I tuoi canali» valeva come un sito fatto da altri: «Rifacciamo
 *    il tuo sito completo», i voti di Google, «Ci hai scritto il sito: lo leggiamo»;
 *  · m-1 / A6: «quando premi il pulsante qui sopra» con la corsa in preparazione e nessun pulsante;
 *  · m-2: il link pubblico col solo sito del pulsante diceva «lo diciamo nel preventivo», e il preventivo taceva;
 *  · A8: col solo sito del pulsante l'offerta proponeva lo stesso il pulsante «Prenota» sul sito.
 */

const srv = vi.hoisted(() => ({
  servizio: 'sito-web',
  preventivo: null as unknown,
  sito: null as unknown,
  analisi: { sito: null, canali: null } as unknown,
  // La riga di `analisi_negozi` che l'Analisi legge col client del browser (leggiAnalisiDelNegozio).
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
import { GIA_A_POSTO, type StatoPerIlNegozio } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import { FRASI_DEL_TUO_SITO } from '@/components/seller/AnalisiDelBusiness';
import { SITO_CHE_VA_ONLINE } from '@/components/seller/AnteprimaServizio';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';
import ServizioDemo from '@/app/preventivo/[codice]/(demo)/servizi/[servizio]/page';
import RiquadroDodiciVoci from '@/components/seller/RiquadroDodiciVoci';
import { offertaSuMisura, type DatiPerLOfferta } from '@/lib/agenzia/offerta-su-misura';
import { SchedaInArrivo } from '@/lib/agenzia/scheda-cliente';
import { BASE, CONTO, ID, INDIRIZZO, ONLINE, dbDelNegozio, type Negozio } from './_banco-del-sito-del-pulsante';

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
afterEach(() => { for (const r of accesi.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

// Nicola, 10/12/2026: con l'abbonamento il mese non ha tetto (`tetto` e `rimasti` null), restano 3 al giorno.
const ONLINE_ABB: StatoPerIlNegozio = { ...ONLINE, abbonato: true, conto: { ...CONTO, tetto: null, usati: 1, rimasti: null, provatiOggi: 1 } };
const IN_CORSO: StatoPerIlNegozio = { ...BASE, stato: 'in_corso', conto: { ...CONTO, usati: 1, rimasti: 9, provatiOggi: 1 } };

async function prepara(n: Negozio, sito: unknown) {
  srv.db = dbDelNegozio(n);
  srv.preventivo = JSON.parse(JSON.stringify((await leggiPreventivo(ID)).preventivo));
  srv.sito = sito;
  srv.canali = { instagram: 'forno', ...(n.website ? { website: n.website } : {}) };
  srv.analisi = { sito: n.misurato ? (srv.db as { tabelle: { analisi_negozi: Array<{ sito: unknown }> } }).tabelle.analisi_negozi[0].sito : null, canali: null };
  srv.rigaAnalisi = n.misurato ? { sito: (srv.analisi as { sito: unknown }).sito, canali: null, canali_richiesti_il: null, canali_il: null } : null;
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
async function pagina(servizio: 'sito-web' | 'analisi') {
  srv.servizio = servizio;
  return disegna(createElement(PaginaDelServizio));
}
async function link() {
  const el = await ServizioDemo({ params: Promise.resolve({ codice: 'a'.repeat(64), servizio: 'sito-web' }) });
  return renderToStaticMarkup(el as never).replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
}
async function vocesito() {
  const dash = await disegna(createElement(RiquadroDodiciVoci, { haVenduto: false }));
  const li = Array.from(dash.querySelectorAll('li[data-stato]')).find((x) => testoVisibile(x as HTMLElement).startsWith('Un sito tuo')) as HTMLElement;
  return { stato: li.getAttribute('data-stato'), testo: testoVisibile(li) };
}
const analizza = (r: HTMLElement) => Array.from(r.querySelectorAll('button')).some((b) => /Analizza/.test(testoVisibile(b)));

describe('M-A — l’Analisi di chi ha solo il sito del pulsante', () => {
  it.each([['gratis', {}, ONLINE], ['abbonato', { abbonato: true }, ONLINE_ABB]] as const)(
    '[DIFETTO, dal collaudo 7-B] %s: la stessa schermata non dice «qui non lo misuriamo» e poi «Se non ce l’hai, guarda il servizio «Sito web»»',
    async (_c, extra, sito) => {
      await prepara({ sitoDelPulsante: true, ...extra }, sito);
      const t = testoVisibile(await pagina('analisi'));
      expect(t, 'controprova: la riga del rapporto c’è').toContain('Il sito che hai generato col pulsante qui non lo misuriamo');
      expect(t).not.toContain('Se non ce l’hai, guarda il servizio «Sito web»');
      expect(t).toContain(FRASI_DEL_TUO_SITO.delPulsante);
      // Non invita a scrivere in «I tuoi canali» l'indirizzo del sito del pulsante: solo «un sito tuo fatto da altri».
      expect(t).not.toContain('Se hai un sito, scrivi l’indirizzo in «I tuoi canali»');
      expect(t).not.toContain('misuriamo il sito scritto in «I tuoi canali»');
    },
  );
  it('controprova (dal collaudo 7-B): senza nessun sito la frase «Se non ce l’hai, guarda il servizio «Sito web»» resta (è vera)', async () => {
    await prepara({}, BASE);
    const t = testoVisibile(await pagina('analisi'));
    expect(t).toContain(FRASI_DEL_TUO_SITO.nessuno);
  });
  it('l’indirizzo del sito del pulsante scritto in «I tuoi canali»: il blocco lo dice, niente pulsante «Analizza il mio sito»', async () => {
    await prepara({ sitoDelPulsante: true, website: INDIRIZZO }, ONLINE);
    const r = await pagina('analisi');
    const t = testoVisibile(r);
    expect(t).toContain(FRASI_DEL_TUO_SITO.nostroScritto);
    expect(analizza(r), 'niente misura di Google sul sito scritto da noi').toBe(false);
    expect(t).toContain('Il sito che hai generato col pulsante qui non lo misuriamo');
  });
  it('una misura di Google fatta prima sul nostro sito non si mostra come misura del sito suo', async () => {
    await prepara({ sitoDelPulsante: true, website: INDIRIZZO, misurato: true }, ONLINE);
    const t = testoVisibile(await pagina('analisi'));
    expect(t).not.toContain('letto da Google PageSpeed Insights');
    expect(t).not.toContain('38 su 100');
  });
  it('controprova: la misura di Google sul sito suo si mostra (la prova sopra non passa perché la misura non arriva)', async () => {
    await prepara({ website: 'https://www.fornodiprova.it', misurato: true }, BASE);
    const t = testoVisibile(await pagina('analisi'));
    expect(t).toContain('letto da Google PageSpeed Insights');
    expect(t).toContain('38 su 100');
  });
  it('controprova: col sito suo il pulsante «Analizza il mio sito» c’è', async () => {
    await prepara({ website: 'https://www.fornodiprova.it' }, BASE);
    expect(analizza(await pagina('analisi'))).toBe(true);
  });
});

describe('M-B — l’indirizzo del sito del pulsante scritto in «I tuoi canali»', () => {
  it('[DIFETTO, dal collaudo 7-B] link pubblico: col solo sito del pulsante non propone «Rifacciamo il tuo sito»', async () => {
    await prepara({ sitoDelPulsante: true, website: INDIRIZZO }, ONLINE);
    const t = await link();
    expect(t).not.toContain('Rifacciamo il tuo sito');
    expect(t, 'il sito c’è: «Questo ce l’hai già»').toContain('Questo ce l\'hai già');
  });
  it('controprova (dal collaudo 7-B): col SUO sito (fornodiprova.it) il link propone di rifarlo, ed è giusto', async () => {
    await prepara({ website: 'https://www.fornodiprova.it' }, BASE);
    expect(await link()).toContain('Rifacciamo il tuo sito');
  });
  it('controprova (dal collaudo 7-B): col solo sito del pulsante NON scritto nei canali il link non propone niente sul sito', async () => {
    await prepara({ sitoDelPulsante: true }, ONLINE);
    expect(await link()).not.toContain('Rifacciamo il tuo sito');
  });
  it('[DIFETTO, dal collaudo 7-B] link pubblico, dopo che Google ha misurato il sito del pulsante: niente voti di Google', async () => {
    await prepara({ sitoDelPulsante: true, website: INDIRIZZO, misurato: true }, ONLINE);
    const t = await link();
    expect(t).not.toContain('Rifacciamo il tuo sito');
    expect(t).not.toContain('38 su 100');
    expect(t).not.toContain('Google l’ha misurato');
  });
  it('[DIFETTO, dal collaudo 7-B] abbonato, pagina «Sito web»: non dice insieme «Rifacciamo il tuo sito completo» e «Se vuoi rifarlo, lo fai dal riquadro qui sopra»', async () => {
    await prepara({ sitoDelPulsante: true, abbonato: true, website: INDIRIZZO }, ONLINE_ABB);
    const t = testoVisibile(await pagina('sito-web'));
    expect(t, 'controprova').toContain(GIA_A_POSTO.rifallo);
    expect(t).not.toContain('Rifacciamo il tuo sito');
  });
  it('il preventivo non dice «manca il sito» e non dice «Ci hai scritto il sito: lo leggiamo»', async () => {
    await prepara({ sitoDelPulsante: true, website: INDIRIZZO }, ONLINE);
    const p = srv.preventivo as { sitoDelPulsante: boolean; giaAPosto: string[]; righe: Array<{ id: string; perche: string[] }>; offerta: { proposte: Array<{ id: string; perche: string }> } };
    expect(p.sitoDelPulsante).toBe(true);
    expect(p.giaAPosto).toContain('sito_web');
    expect(p.righe.find((r) => r.id === 'analisi')?.perche.join(' ')).not.toContain('il sito');
    expect(p.offerta.proposte.map((x) => x.id)).not.toEqual(expect.arrayContaining(['sito-rifatto']));
    expect(p.offerta.proposte.find((x) => x.id === 'analisi')?.perche).toBe('Ci hai dato 1 canale da seguire.');
  });
  // Nono collaudo (G-1, decisione di Nicola del 10/12 alle 22:10): la prova del sito del pulsante è solo la riga del
  // negozio. Questa prova all'ottavo giro diceva il contrario («l'indirizzo scritto basta») e uccideva la mutazione
  // che oggi è la cura: un /sito/… scritto può essere il sito di un altro negozio o quello nato con l'ordine.
  it('senza la riga del pulsante, l’indirizzo scritto non basta: non è il sito del pulsante, e il sito nuovo si propone', async () => {
    await prepara({ website: INDIRIZZO }, BASE);
    const p = srv.preventivo as { sitoDelPulsante: boolean; giaAPosto: string[]; offerta: { proposte: Array<{ id: string }> } };
    expect(p.sitoDelPulsante).toBe(false);
    expect(p.giaAPosto).not.toContain('sito_web');
    expect(p.offerta.proposte.some((x) => x.id === 'sito-rifatto'), 'non si propone di rifare un sito fatto da noi').toBe(false);
    expect(p.offerta.proposte.some((x) => x.id === 'sito-nuovo'), 'il sito nuovo sì').toBe(true);
  });
  it('controprova: con la riga del pulsante online è il sito del pulsante, già a posto', async () => {
    await prepara({ website: INDIRIZZO, sitoDelPulsante: true }, ONLINE);
    const p = srv.preventivo as { sitoDelPulsante: boolean; giaAPosto: string[] };
    expect(p.sitoDelPulsante).toBe(true);
    expect(p.giaAPosto).toContain('sito_web');
  });
  it('il nostro indirizzo trovato dal flusso 16 nella scheda non è un sito suo: niente proposte per rifarlo', async () => {
    const proposteSulSitoSuo = async (valore: string) => {
      const db = dbDelNegozio({});
      (db as { tabelle: Record<string, unknown[]> }).tabelle.schede_clienti = [{ id_attivita: ID, scheda: { tipo: 'scheda-cliente', id_attivita: ID, campi: { sito_ufficiale: { valore, stato: 'confermato', fonte: 'https://example.org' } } } }];
      srv.db = db;
      const p = (await leggiPreventivo(ID)).preventivo as unknown as { offerta: { proposte: Array<{ id: string; servizio: string }> } };
      return p.offerta.proposte.filter((x) => x.servizio === 'sito_web' && x.id !== 'sito-nuovo' && x.id !== 'sito-piu-pagine').map((x) => x.id);
    };
    expect(await proposteSulSitoSuo(INDIRIZZO)).toEqual([]);
    expect((await proposteSulSitoSuo('https://www.fornodiprova.it')).length, 'controprova: il sito suo trovato dal flusso 16 ha le sue proposte').toBeGreaterThan(0);
  });
  it('12 voci: con la riga del pulsante, il nostro indirizzo scritto è il sito del pulsante, non «Hai scritto l’indirizzo del tuo sito»', async () => {
    await prepara({ sitoDelPulsante: true, website: INDIRIZZO }, ONLINE);
    const v = await vocesito();
    expect(v.stato).toBe('si');
    expect(v.testo).toContain('Il sito che hai generato con il pulsante «Genera il mio sito» è online.');
    expect(v.testo).not.toContain('Hai scritto l’indirizzo del tuo sito');
  });
});

describe('A8 — il pulsante «Prenota» sul sito', () => {
  const scheda = SchedaInArrivo.parse({
    tipo: 'scheda-cliente', id_attivita: ID,
    campi: { link_prenotazione: { valore: 'https://prenota.example.org/forno', stato: 'confermato', fonte: 'https://example.org' } },
  });
  const offerta = (d: Partial<DatiPerLOfferta>) => offertaSuMisura({ nome: 'Forno di Prova', tipo: 'bar', dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: null }, scheda, ...d });
  const prenota = (d: Partial<DatiPerLOfferta>) => offerta(d).proposte.some((x) => x.id === 'sito-prenota');
  it('[DIFETTO] col solo sito del pulsante l’offerta non propone il pulsante «Prenota» sul sito', () => {
    expect(prenota({ sitoDelPulsante: true })).toBe(false);
  });
  it('controprova: senza sito (il sito nuovo lo scriviamo noi) e col sito suo (lo colleghiamo) il pulsante «Prenota» c’è', () => {
    expect(prenota({})).toBe(true);
    expect(prenota({ dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: { website: 'https://www.fornodiprova.it' } } })).toBe(true);
    expect(prenota({ sitoDelPulsante: true, dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: { website: 'https://www.fornodiprova.it' } } }), 'col sito suo e col sito del pulsante: si collega al suo').toBe(true);
  });
  it('il sito trovato dal flusso 16 che è uno dei nostri non è il sito suo', () => {
    const nostra = SchedaInArrivo.parse({ tipo: 'scheda-cliente', id_attivita: ID, campi: { sito_ufficiale: { valore: INDIRIZZO, stato: 'confermato', fonte: 'https://example.org' } } });
    const o = offertaSuMisura({ nome: 'Forno di Prova', tipo: 'bar', dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: null }, scheda: nostra, sitoDelPulsante: true });
    expect(o.proposte.some((x) => x.id === 'sito-rifatto' || x.id === 'sito-tenuto')).toBe(false);
    const sua = SchedaInArrivo.parse({ tipo: 'scheda-cliente', id_attivita: ID, campi: { sito_ufficiale: { valore: 'https://www.fornodiprova.it', stato: 'confermato', fonte: 'https://example.org' } } });
    const o2 = offertaSuMisura({ nome: 'Forno di Prova', tipo: 'bar', dati: { storeLogo: null, storeMedia: [], prodotti: [], socials: null }, scheda: sua });
    expect(o2.proposte.some((x) => x.servizio === 'sito_web' && x.id !== 'sito-nuovo' && x.id !== 'sito-piu-pagine'), 'controprova: il sito suo trovato dal flusso 16 ha le sue proposte').toBe(true);
  });
});

describe('m-1 / A6 — la riga sul sito che va online, per ogni stato del riquadro', () => {
  it('[DIFETTO, dai collaudi 7-A e 7-B] prima corsa in preparazione: nessun pulsante, e la riga non ne parla', async () => {
    await prepara({}, IN_CORSO);
    const r = await pagina('sito-web');
    const t = testoVisibile(r);
    expect(t, 'controprova: in preparazione').toContain('Il tuo sito è in preparazione');
    const pulsanti = Array.from(r.querySelectorAll('button')).map((b) => testoVisibile(b));
    expect(pulsanti.some((x) => /Genera il mio sito|Rifai il sito|Riprova/.test(x)), 'controprova: nessun pulsante del sito a schermo').toBe(false);
    expect(t).not.toContain('quando premi il pulsante qui sopra');
    expect(t).toContain(SITO_CHE_VA_ONLINE.in_corso!.trim());
  });
  it('col pulsante acceso la riga dice di premerlo', async () => {
    await prepara({}, BASE);
    const t = testoVisibile(await pagina('sito-web'));
    expect(t).toContain(SITO_CHE_VA_ONLINE.pulsante!.trim());
  });
  it('coi tetti pieni il pulsante c’è ma è spento: la frase di sempre regge', async () => {
    await prepara({}, { ...BASE, conto: { ...CONTO, usati: 10, rimasti: 0 } });
    const r = await pagina('sito-web');
    const p = Array.from(r.querySelectorAll('button')).find((b) => /Genera il mio sito/.test(testoVisibile(b))) as HTMLButtonElement | undefined;
    expect(p?.disabled, 'controprova: il pulsante c’è ed è spento').toBe(true);
    expect(testoVisibile(r)).toContain(SITO_CHE_VA_ONLINE.fermo!.trim());
  });
});

describe('m-2 — il link pubblico col solo sito del pulsante', () => {
  it('[DIFETTO, dal collaudo 7-B] «lo diciamo nel preventivo» non c’è più; c’è la frase vera', async () => {
    await prepara({ sitoDelPulsante: true }, ONLINE);
    const t = await link();
    expect(t, 'controprova').toContain('Questo ce l\'hai già');
    expect(t).not.toContain('lo diciamo nel preventivo');
    expect(t).toContain(`${GIA_A_POSTO.delPulsante} ${GIA_A_POSTO.dalPannello}`);
  });
});
