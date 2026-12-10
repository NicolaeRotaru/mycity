/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * IL SITO DEL PULSANTE CONTA DAPPERTUTTO — SETTIMO COLLAUDO (10/12/2026).
 *
 * Il sesto giro contava il sito del pulsante «Genera il mio sito» solo sulla pagina «Sito web» del negozio gratis.
 * Adesso la risposta è una sola, lato server (lib/agenzia/sito-del-pulsante-conta.ts), e la leggono tutte le
 * schermate che dicono «sito sì / sito no». Prove del collaudatore 6-B portate nel repo (link-pubblico-e-abbonato,
 * dashboard-dodici-voci), più quelle dell'offerta su misura. Ognuna è rossa su bf56f3f:
 *  · M1-a: il link pubblico del preventivo, pagina «Sito web», diceva «Questo ce l'hai già» e «Non hai ancora un sito
 *    tutto tuo» insieme;
 *  · M1-c: «La tua attività su 12 voci» diceva «Il sito arriva con l'abbonamento Base» col sito del pulsante online;
 *  · l'offerta su misura, col solo sito del pulsante, non usa le frasi scritte per un sito fatto da altri e misurato da
 *    Google («Rifacciamo il tuo sito», i voti di Google) e non consiglia di salire al Business «perché lo rifacciamo»;
 *  · al link pubblico arriva solo il sì o il no: mai l'indirizzo del sito.
 * Catena vera: database finto → leggiPreventivo → la pagina (o il riquadro) disegnata.
 */

const stato = vi.hoisted(() => ({ db: null as unknown, preventivo: null as unknown }));
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseFinto } = await import('@/tests/unit/agenzia/_supabase-finto');
  return { getAdminSupabase: () => supabaseFinto(stato.db as never) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined } }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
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
import ServizioDemo from '@/app/preventivo/[codice]/(demo)/servizi/[servizio]/page';
import RiquadroDodiciVoci from '@/components/seller/RiquadroDodiciVoci';
import { ID, INDIRIZZO, ONLINE, dbDelNegozio } from './_banco-del-sito-del-pulsante';

const CODICE = 'a'.repeat(64);
const testoDi = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '\'').replace(/\s+/g, ' ');
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

async function linkPubblico() {
  const el = await ServizioDemo({ params: Promise.resolve({ codice: CODICE, servizio: 'sito-web' }) });
  return testoDi(renderToStaticMarkup(el as never));
}

beforeEach(() => { stato.db = dbDelNegozio({}); });

describe('M1-a — il link pubblico del preventivo col sito del pulsante online', () => {
  it('controprova: senza sito del pulsante il link dice che il sito manca, e non dice «ce l’hai già»', async () => {
    const t = await linkPubblico();
    expect(t).toContain('Non hai ancora un sito tutto tuo');
    expect(t).not.toContain('Questo ce l');
  });

  it('col sito del pulsante online: dice «Questo ce l’hai già» e non dice anche «Non hai ancora un sito tutto tuo»', async () => {
    stato.db = dbDelNegozio({ sitoDelPulsante: true });
    const t = await linkPubblico();
    expect(t, 'controprova: il link dice «ce l’hai già»').toContain('Questo ce l');
    expect(t).not.toContain('Non hai ancora un sito tutto tuo');
    expect(t).not.toMatch(/Rifacciamo il tuo sito|Colleghiamo il tuo sito|A vederlo, il sito|Google gli dà/);
  });

  it('al link pubblico arriva solo il sì o il no: l’indirizzo del sito non c’è, né nel preventivo né nella pagina', async () => {
    stato.db = dbDelNegozio({ sitoDelPulsante: true });
    const p = (await leggiPreventivo(ID, undefined, { pubblico: true })).preventivo;
    expect(p.sitoDelPulsante).toBe(true);
    const slug = INDIRIZZO.split('/').pop()!;
    expect(JSON.stringify(p)).not.toContain(slug);
    expect(await linkPubblico()).not.toContain(slug);
  });
});

describe('l’offerta su misura col solo sito del pulsante', () => {
  it('niente «sito nuovo» né frasi per un sito fatto da altri, e il consiglio non sale «perché lo rifacciamo»', async () => {
    stato.db = dbDelNegozio({ sitoDelPulsante: true });
    const p = (await leggiPreventivo(ID)).preventivo;
    const delSito = (p.offerta?.proposte ?? []).filter((x) => x.servizio === 'sito_web').map((x) => x.id);
    expect(delSito).not.toContain('sito-nuovo');
    expect(delSito).not.toContain('sito-piu-pagine');
    expect(delSito).not.toContain('sito-rifatto');
    expect(delSito).not.toContain('sito-valorizzato');
    expect(p.giaAPosto).toContain('sito_web');
    expect(p.perche_consigliato).not.toMatch(/rifacciamo/i);
  });

  it('controprova: con un sito scritto nella vetrina l’offerta parla ancora del sito che ha già', async () => {
    stato.db = dbDelNegozio({ website: 'https://www.fornodiprova.it', sitoDelPulsante: true });
    const p = (await leggiPreventivo(ID)).preventivo;
    const delSito = (p.offerta?.proposte ?? []).filter((x) => x.servizio === 'sito_web').map((x) => x.id);
    expect(delSito.some((id) => id === 'sito-rifatto' || id === 'sito-valorizzato')).toBe(true);
  });
});

describe('M1-c — la dashboard col sito del pulsante online', () => {
  const accesi: Root[] = [];
  async function lascia(volte = 30) { for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
  async function dashboard() {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } } });
    const radice = document.createElement('div');
    document.body.appendChild(radice);
    const root = createRoot(radice);
    accesi.push(root);
    await act(async () => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(RiquadroDodiciVoci, { haVenduto: false }))); });
    await lascia();
    return radice;
  }
  async function conIlNegozio(sitoDelPulsante: boolean) {
    stato.db = dbDelNegozio({ sitoDelPulsante });
    stato.preventivo = JSON.parse(JSON.stringify((await leggiPreventivo(ID)).preventivo));
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url);
      if (u.startsWith('/api/seller/preventivo')) return json({ ok: true, data: stato.preventivo });
      if (u.startsWith('/api/seller/canali')) return json({ ok: true, data: { canali: { instagram: 'forno' } } });
      if (u.startsWith('/api/seller/dodici-voci')) return json({ ok: false }, 503);
      if (u.startsWith('/api/seller/lavoro-consegnato')) return json({ ok: true, data: { lavoro: null, ordine: null } });
      if (u.startsWith('/api/seller/sito-generato')) return json({ ok: true, data: ONLINE });
      throw new Error(`indirizzo inatteso nella prova: ${u}`);
    });
    const r = await dashboard();
    const voce = Array.from(r.querySelectorAll('li[data-stato]')).find((li) => testoVisibile(li).startsWith('Un sito tuo'));
    return { r, voce };
  }
  afterEach(() => {
    for (const r of accesi.splice(0)) act(() => r.unmount());
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('«La tua attività su 12 voci» non dice che il sito manca e non lo vende con l’abbonamento', async () => {
    const { r, voce } = await conIlNegozio(true);
    expect(voce, 'controprova: la voce del sito c’è').toBeTruthy();
    expect(voce!.getAttribute('data-stato'), `la voce dice: «${testoVisibile(voce!)}»`).toBe('si');
    expect(testoVisibile(voce!)).toContain('Il sito che hai generato con il pulsante «Genera il mio sito» è online.');
    expect(testoVisibile(r)).not.toContain('Il sito arriva con l’abbonamento');
  });

  it('controprova: senza il sito del pulsante la voce resta «con l’abbonamento»', async () => {
    const { voce } = await conIlNegozio(false);
    expect(voce!.getAttribute('data-stato')).toBe('con_abbonamento');
  });
});
