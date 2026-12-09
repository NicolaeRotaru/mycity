import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextRequest } from 'next/server';

/**
 * 9/12/2026 — «SCRIVI ALL'AD»: IL NEGOZIO SCRIVE ALL'AD DAL SUO PANNELLO (lib/ad/scrivi-all-ad.ts).
 *
 * Nicola: «collega l'ai del pannello del venditore all'AD, l'ai deve essere quella di AD», poi «Arriva a te
 * nell'Ufficio». Il sito non chiama nessuna intelligenza artificiale: manda il messaggio alla porta del Pannello
 * dell'AD, col segreto, e il Pannello ne fa un compito per l'AD. Qui si prova che:
 *  · chi è il negozio lo dice il profilo letto dal server, mai il corpo mandato dal browser;
 *  · senza segreto, o con un indirizzo che non è https, non parte niente e il negozio lo sa;
 *  · la risposta del Pannello diventa un esito onesto: arrivato, troppi oggi, non partito, incerto;
 *  · l'invio non si ripete da solo.
 */

const { utente, profilo } = vi.hoisted(() => ({
  utente: { id: '3f2b8c1e-0a4d-4e5f-9a7b-1c2d3e4f5a6b' },
  profilo: {
    id: '3f2b8c1e-0a4d-4e5f-9a7b-1c2d3e4f5a6b',
    store_name: 'Pane Quotidiano',
    full_name: 'Mario Rossi',
    email: 'pane@esempio.it',
    store_phone: '0523 123456',
    phone: '333 1234567',
  } as Record<string, unknown> | null,
}));

vi.mock('@/lib/api/middleware', () => {
  const passa = (h: (c: unknown) => unknown) => async (req: NextRequest) => h({ req, user: utente, profile: { role: 'seller', is_approved: true } });
  return { withSellerAuth: passa, withSellerAuthRateLimit: (_o: unknown, h: (c: unknown) => unknown) => passa(h) };
});
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profilo, error: null }) }) }) }),
  }),
}));

import {
  collegamento,
  corpoPerIlPannello,
  leggiMessaggio,
  leggiRispostaPannello,
  mandaAlPannello,
  INCERTO,
  NON_PARTITO,
  PANNELLO_DI_SERIE,
} from '@/lib/ad/scrivi-all-ad';
import { GET, POST } from '@/app/api/seller/scrivi-all-ad/route';

const SEGRETO = 's'.repeat(40);
const richiesta = (corpo: unknown) =>
  new Request('https://mycity.example/api/seller/scrivi-all-ad', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  }) as unknown as NextRequest;

describe('le regole pure', () => {
  it('il messaggio: testo fra 3 e 2000 caratteri, telefono facoltativo e fatto di cifre', () => {
    expect(leggiMessaggio({ testo: 'Quanti panettoni ho venduto?' })).toEqual({ ok: true, messaggio: { testo: 'Quanti panettoni ho venduto?', telefono: '' } });
    expect(leggiMessaggio({ testo: ' ok ' }).ok).toBe(false);
    expect(leggiMessaggio({ testo: 'x'.repeat(2001) }).ok).toBe(false);
    expect(leggiMessaggio({ testo: 'x'.repeat(2000) }).ok).toBe(true);
    expect(leggiMessaggio(null).ok).toBe(false);
    expect(leggiMessaggio({ testo: 'ciao', telefono: '+39 333 123 4567' }).ok).toBe(true);
    expect(leggiMessaggio({ testo: 'ciao', telefono: 'chiamami' }).ok).toBe(false);
    expect(leggiMessaggio({ testo: 'ciao', telefono: '12' }).ok).toBe(false);
  });

  it('chi è il negozio lo dice il profilo; il telefono scritto nel modulo vince su quello del profilo', () => {
    const p = { id: 'id-vero', store_name: 'Pane Quotidiano', email: 'a@b.it', store_phone: '0523 1', phone: '333 2' };
    expect(corpoPerIlPannello({ testo: 'ciao', telefono: '' }, p)).toEqual({
      negozio: { id: 'id-vero', nome: 'Pane Quotidiano', telefono: '0523 1', email: 'a@b.it' },
      testo: 'ciao',
    });
    expect(corpoPerIlPannello({ testo: 'ciao', telefono: '340 9' }, p).negozio.telefono).toBe('340 9');
    expect(corpoPerIlPannello({ testo: 'ciao', telefono: '' }, { id: 'x', full_name: 'Mario', phone: '333 2' }).negozio).toMatchObject({ nome: 'Mario', telefono: '333 2' });
  });

  it('il collegamento si accende solo con un segreto lungo e un indirizzo https', () => {
    expect(collegamento({})).toEqual({ acceso: false, motivo: 'manca NEGOZI_AD_SEGRETO' });
    expect(collegamento({ segreto: 'corto' }).acceso).toBe(false);
    expect(collegamento({ segreto: SEGRETO })).toEqual({ acceso: true, url: `${PANNELLO_DI_SERIE}/api/ufficio/dal-negozio`, segreto: SEGRETO });
    expect(collegamento({ segreto: SEGRETO, url: 'https://pannello.example/' })).toMatchObject({ url: 'https://pannello.example/api/ufficio/dal-negozio' });
    expect(collegamento({ segreto: SEGRETO, url: 'http://pannello.example' }).acceso).toBe(false);
    expect(collegamento({ segreto: SEGRETO, url: 'https://pannello.example/altro' }).acceso).toBe(false);
    expect(collegamento({ segreto: SEGRETO, url: 'https://utente@pannello.example' }).acceso).toBe(false);
  });

  it('la risposta del Pannello diventa un esito onesto', () => {
    expect(leggiRispostaPannello(200, { ok: true, via: 'ad' })).toEqual({ stato: 'arrivato' });
    expect(leggiRispostaPannello(200, { ok: false })).toEqual({ stato: 'incerto', messaggio: INCERTO });
    expect(leggiRispostaPannello(429, { ok: false, error: 'Oggi hai già mandato 5 messaggi all\'AD.' })).toEqual({ stato: 'tetto', messaggio: 'Oggi hai già mandato 5 messaggi all\'AD.' });
    for (const s of [400, 401, 502, 503]) expect(leggiRispostaPannello(s, { ok: false })).toEqual({ stato: 'non_partito', messaggio: NON_PARTITO });
    expect(leggiRispostaPannello(504, null)).toEqual({ stato: 'incerto', messaggio: INCERTO });
  });
});

describe('l\'invio al Pannello', () => {
  const fetchVero = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = fetchVero;
  });

  it('va alla porta giusta, col segreto nell\'intestazione, una volta sola', async () => {
    const chiamate: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      chiamate.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ ok: false }), { status: 503 });
    }) as typeof fetch;
    const c = collegamento({ segreto: SEGRETO });
    if (!c.acceso) throw new Error('collegamento spento');
    const esito = await mandaAlPannello(c, corpoPerIlPannello({ testo: 'ciao', telefono: '' }, { id: 'x' }));
    expect(esito.stato).toBe('non_partito');
    expect(chiamate).toHaveLength(1);
    expect(chiamate[0].url).toBe('https://ad-mycity.vercel.app/api/ufficio/dal-negozio');
    expect((chiamate[0].init.headers as Record<string, string>)['x-mycity-segreto']).toBe(SEGRETO);
    expect(chiamate[0].init.method).toBe('POST');
  });

  it('se la rete cade non si sa se è arrivato: incerto, e non si ritenta', async () => {
    const f = vi.fn(async () => {
      throw new Error('rete caduta');
    });
    globalThis.fetch = f as unknown as typeof fetch;
    const c = collegamento({ segreto: SEGRETO });
    if (!c.acceso) throw new Error('collegamento spento');
    expect(await mandaAlPannello(c, corpoPerIlPannello({ testo: 'ciao', telefono: '' }, { id: 'x' }))).toEqual({ stato: 'incerto', messaggio: INCERTO });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('la rotta del pannello del negozio', () => {
  const fetchVero = globalThis.fetch;
  let corpiMandati: unknown[] = [];
  beforeEach(() => {
    corpiMandati = [];
    vi.stubEnv('NEGOZI_AD_SEGRETO', SEGRETO);
    vi.stubEnv('AD_PANNELLO_URL', '');
    globalThis.fetch = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      corpiMandati.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true, via: 'ad' }), { status: 200 });
    }) as typeof fetch;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    globalThis.fetch = fetchVero;
  });

  it('il nome e l\'id del negozio vengono dal profilo, anche se il browser prova a mandarne altri', async () => {
    const r = await POST(richiesta({ testo: 'Metti in bozza i panettoni', negozio: { id: 'altro-negozio', nome: 'Finto' }, nome: 'Finto' }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, data: { inviato: true } });
    expect(corpiMandati).toEqual([
      {
        negozio: { id: utente.id, nome: 'Pane Quotidiano', telefono: '0523 123456', email: 'pane@esempio.it' },
        testo: 'Metti in bozza i panettoni',
      },
    ]);
  });

  it('senza segreto su Vercel non parte niente, e il negozio lo legge in chiaro', async () => {
    vi.stubEnv('NEGOZI_AD_SEGRETO', '');
    const r = await POST(richiesta({ testo: 'ciao a tutti' }));
    expect(r.status).toBe(503);
    expect(JSON.stringify(await r.json())).toContain('non è ancora acceso');
    expect(corpiMandati).toHaveLength(0);
    const g = await GET(new Request('https://mycity.example/api/seller/scrivi-all-ad') as unknown as NextRequest);
    expect(await g.json()).toMatchObject({ ok: true, data: { collegato: false, telefono: '0523 123456' } });
  });

  it('troppi messaggi oggi: il negozio legge la frase del Pannello, con 429', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'Oggi hai già mandato 5 messaggi all\'AD: il prossimo da domani.' }), { status: 429 })) as typeof fetch;
    const r = await POST(richiesta({ testo: 'ancora una domanda' }));
    expect(r.status).toBe(429);
    expect(JSON.stringify(await r.json())).toContain('il prossimo da domani');
  });

  it('un messaggio vuoto non parte', async () => {
    const r = await POST(richiesta({ testo: '  ' }));
    expect(r.status).toBe(400);
    expect(corpiMandati).toHaveLength(0);
  });
});
