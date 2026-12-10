/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * OTTAVO COLLAUDO — L'INTERRUTTORE SPENTO VALE PER TUTTE LE SCHERMATE (medio latente dei collaudi 7-A e 7-B).
 *
 * `IL_SITO_DEL_PULSANTE_CONTA` promette: «Se Nicola dice di no, diventa false e ogni schermata torna a guardare solo il
 * sito del negozio». Su 387052b la pagina «Sito web» guardava anche la lettura del riquadro (`online`), che
 * l'interruttore non toccava: spento, la pagina diceva «Questo ce l'hai già» e la dashboard «Il sito arriva con
 * l'abbonamento».
 *
 * Qui l'interruttore si spegne come lo spegnerebbe Nicola: nel suo file, lib/agenzia/sito-del-pulsante-interruttore.ts.
 * Tutto il resto è vero: il preventivo, le funzioni che riconoscono il sito del pulsante, le pagine. Si guardano le
 * quattro schermate dello stesso negozio gratis, col sito del pulsante online: la pagina «Sito web», «La tua attività
 * su 12 voci», l'Analisi e il link pubblico. Devono dire tutte la stessa cosa: un sito del negozio non c'è. Il
 * riquadro continua a dire «Il tuo sito è online», perché è vero.
 *
 * (La prova del collaudatore 7-A simulava l'interruttore spento con un negozio senza riga e il riquadro che dice
 * online: è anche il caso vero del sito che arriva con la pagina aperta, che deve contare. Qui l'interruttore è
 * spento davvero, come nella prova del collaudatore 7-B.)
 */

vi.mock('@/lib/agenzia/sito-del-pulsante-interruttore', () => ({ IL_SITO_DEL_PULSANTE_CONTA: false }));

const srv = vi.hoisted(() => ({ servizio: 'sito-web', preventivo: null as unknown, sito: null as unknown, canali: {} as Record<string, string>, db: null as unknown }));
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
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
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
import { IL_SITO_DEL_PULSANTE_CONTA, contaComeSitoDelPulsante, haIlSitoDelPulsante } from '@/lib/agenzia/sito-del-pulsante-conta';
import { FRASI_DEL_TUO_SITO } from '@/components/seller/AnalisiDelBusiness';
import { supabaseFinto } from '@/tests/unit/agenzia/_supabase-finto';
import PaginaDelServizio from '@/app/seller/servizi/[servizio]/page';
import ServizioDemo from '@/app/preventivo/[codice]/(demo)/servizi/[servizio]/page';
import RiquadroDodiciVoci from '@/components/seller/RiquadroDodiciVoci';
import { ID, INDIRIZZO, ONLINE, dbDelNegozio, type Negozio } from './_banco-del-sito-del-pulsante';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const accesi: Root[] = [];
async function lascia(volte = 30) { for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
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
beforeEach(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    if (u.startsWith('/api/seller/preventivo')) return json({ ok: true, data: srv.preventivo });
    if (u.startsWith('/api/seller/scheda-cliente')) return json({ ok: true, data: { scheda: null, aperta: false } });
    if (u.startsWith('/api/seller/lavoro-consegnato')) return json({ ok: true, data: { lavoro: null, ordine: null } });
    if (u.startsWith('/api/seller/analisi')) return json({ ok: true, data: { sito: null, canali: null } });
    if (u.startsWith('/api/seller/canali')) return json({ ok: true, data: { canali: srv.canali } });
    if (u.startsWith('/api/seller/pagella')) return json({ ok: true, data: null });
    if (u.startsWith('/api/seller/dodici-voci')) return json({ ok: false }, 503);
    if (u.startsWith('/api/seller/sito-generato')) return json({ ok: true, data: srv.sito });
    return json({ ok: false }, 404);
  });
});
afterEach(() => { for (const r of accesi.splice(0)) act(() => r.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

async function leSchermate(n: Negozio) {
  srv.db = dbDelNegozio(n);
  srv.preventivo = JSON.parse(JSON.stringify((await leggiPreventivo(ID)).preventivo));
  srv.sito = ONLINE;
  srv.canali = { instagram: 'forno', ...(n.website ? { website: n.website } : {}) };
  srv.servizio = 'sito-web';
  const sitoWeb = testoVisibile(await disegna(createElement(PaginaDelServizio)));
  const dash = await disegna(createElement(RiquadroDodiciVoci, { haVenduto: false }));
  const li = Array.from(dash.querySelectorAll('li[data-stato]')).find((x) => testoVisibile(x as HTMLElement).startsWith('Un sito tuo')) as HTMLElement;
  srv.servizio = 'analisi';
  const analisi = testoVisibile(await disegna(createElement(PaginaDelServizio)));
  const el = await ServizioDemo({ params: Promise.resolve({ codice: 'a'.repeat(64), servizio: 'sito-web' }) });
  const link = renderToStaticMarkup(el as never).replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  return { sitoWeb, voce: { stato: li.getAttribute('data-stato'), testo: testoVisibile(li) }, analisi, link, preventivo: srv.preventivo as { sitoDelPulsante: boolean; giaAPosto: string[] } };
}

describe('ottavo collaudo: l’interruttore «il sito del pulsante conta» spento', () => {
  it('controprova: è spento davvero, per tutte le funzioni (anche dentro il modulo che lo legge)', async () => {
    expect(IL_SITO_DEL_PULSANTE_CONTA).toBe(false);
    expect(contaComeSitoDelPulsante(INDIRIZZO)).toBe(false);
    expect(await haIlSitoDelPulsante(supabaseFinto(dbDelNegozio({ sitoDelPulsante: true })) as never, ID)).toBe(false);
  });

  it('[DIFETTO, dai collaudi 7-A e 7-B] col sito del pulsante online: la pagina, la dashboard, l’Analisi e il link dicono tutti «un sito tuo non c’è»', async () => {
    const s = await leSchermate({ sitoDelPulsante: true });
    expect(s.preventivo.sitoDelPulsante, 'il server dice no').toBe(false);
    expect(s.sitoWeb, 'il riquadro dice il vero: il sito del pulsante è online').toContain('Il tuo sito è online');
    expect(s.sitoWeb, 'pagina «Sito web»').not.toContain('Questo ce l\'hai già');
    expect(s.voce.stato, `dashboard: «${s.voce.testo}»`).toBe('con_abbonamento');
    expect(s.analisi, 'Analisi, rapporto').toContain('Non hai ancora un sito: lo misuriamo quando c’è.');
    expect(s.analisi, 'Analisi, blocco «Il tuo sito»').toContain(FRASI_DEL_TUO_SITO.nessuno);
    expect(s.link, 'link pubblico').not.toContain('Questo ce l\'hai già');
    expect(s.link, 'link pubblico: l’offerta propone il sito nuovo').toContain('Un sito');
  });

  it('con in più l’indirizzo del sito del pulsante scritto in «I tuoi canali»: lo stesso, e mai «rifacciamo il tuo sito»', async () => {
    const s = await leSchermate({ sitoDelPulsante: true, website: INDIRIZZO });
    expect(s.preventivo.sitoDelPulsante).toBe(false);
    expect(s.preventivo.giaAPosto).not.toContain('sito_web');
    expect(s.sitoWeb).toContain('Il tuo sito è online');
    expect(s.sitoWeb).not.toContain('Questo ce l\'hai già');
    expect(s.voce.stato).toBe('con_abbonamento');
    expect(s.voce.testo).toContain('L’indirizzo che hai scritto è un sito fatto da MyCity, che per ora non conta come sito tuo.');
    expect(s.analisi).toContain(FRASI_DEL_TUO_SITO.nostroScritto);
    expect(s.link).not.toContain('Questo ce l\'hai già');
    expect(s.link).not.toContain('Rifacciamo il tuo sito');
  });

  it('controprova: col sito suo scritto in «I tuoi canali» l’interruttore non cambia niente', async () => {
    const s = await leSchermate({ sitoDelPulsante: true, website: 'https://www.fornodiprova.it' });
    expect(s.voce.stato).toBe('si');
    expect(s.voce.testo).toContain('Hai scritto l’indirizzo del tuo sito');
    expect(s.link).toContain('Rifacciamo il tuo sito');
  });
});
