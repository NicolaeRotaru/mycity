import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * 22/11/2026 — /api/seller/preventivo: GET prepara il preventivo dai dati del
 * database, POST lo accetta.
 *
 *  · il preventivo si calcola sul server, coi prodotti e la vetrina veri;
 *  · «non ho letto i prodotti» non diventa «non manca niente»;
 *  · all'accettazione il browser manda solo QUALE abbonamento (24/11/2026: Base,
 *    Business o Premium): il canone lo rilegge il server;
 *  · l'avviso a Nicola parte una volta sola, con la fascia, il canone e il telefono;
 *  · se l'avviso non si scrive, il cliente non legge «ricevuto»;
 *  · il flusso n8n parte solo se Nicola l'ha collegato, e solo in https.
 */

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  prodotti: [] as { images: unknown }[],
  erroreProdotti: null as null | { message: string },
  agenzia: {} as unknown,
  erroreImpostazioni: null as null | { code: string; message: string },
  avvisi: [] as { titolo: string; corpo: string; opzioni: Record<string, unknown> }[],
  esitoAvviso: 'scritto' as 'scritto' | 'gia-mandato' | Error,
  abbonamenti: [] as { fascia: string; stato: string; rinnovo_il: string | null }[],
  erroreAbbonamenti: null as null | { code: string; message: string },
  /** 07/12/2026 — La scelta della fascia: chiusa fino al listino nuovo del 9/12. Le prove di com'era la riaprono. */
  sceltaChiusa: true,
}));

vi.mock('@/lib/agenzia/abbonamento-unico', async (originale) => {
  const vero = await originale<typeof import('@/lib/agenzia/abbonamento-unico')>();
  return { ...vero, sceltaDellaFasciaChiusa: () => (stato.sceltaChiusa ? vero.sceltaDellaFasciaChiusa() : false) };
});

vi.mock('@/lib/api/middleware', () => ({
  withSellerAnchePendingRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'a1b2c3d4-0000', email: 'bar@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: async (titolo: string, corpo: string, _link: string, opzioni: Record<string, unknown>) => {
    if (stato.esitoAvviso instanceof Error) throw stato.esitoAvviso;
    stato.avvisi.push({ titolo, corpo, opzioni });
    return stato.esitoAvviso;
  },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.in = () => c;
      c.order = () => c;
      // 10/12/2026 — Il preventivo legge anche il sito del pulsante (`.not('sito', 'is', null)`): qui non c'è.
      c.not = () => c;
      c.limit = async () =>
        tabella === 'abbonamenti_servizi'
          ? { data: stato.erroreAbbonamenti ? null : stato.abbonamenti, error: stato.erroreAbbonamenti }
          : { data: stato.erroreProdotti ? null : stato.prodotti, error: stato.erroreProdotti };
      c.maybeSingle = async () =>
        tabella === 'profiles'
          ? { data: stato.profilo, error: null }
          : tabella === 'siti_dal_pulsante'
            ? { data: null, error: null }
            : stato.erroreImpostazioni
            ? { data: null, error: stato.erroreImpostazioni }
            : { data: { agenzia: stato.agenzia }, error: null };
      return c;
    },
  }),
}));

const { GET, POST } = await import('@/app/api/seller/preventivo/route');

const chiama = (metodo: 'GET' | 'POST', corpo?: unknown) => {
  const r = new Request('http://localhost/api/seller/preventivo', { method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  return ((metodo === 'GET' ? GET : POST) as unknown as (r: Request) => Promise<Response>)(r);
};

const fetchVero = globalThis.fetch;

beforeEach(() => {
  stato.profilo = {
    store_name: 'Bar Roma', store_logo: null, store_media: [], store_phone: '3331234567',
    business_type: 'bar', store_customization: { socials: { instagram: 'barroma' } },
  };
  stato.prodotti = [{ images: [] }, { images: ['https://esempio.it/a.jpg'] }];
  stato.erroreProdotti = null;
  stato.agenzia = {};
  stato.erroreImpostazioni = null;
  stato.avvisi = [];
  stato.esitoAvviso = 'scritto';
  stato.abbonamenti = [];
  stato.erroreAbbonamenti = null;
  stato.sceltaChiusa = true;
  delete process.env.N8N_PREVENTIVO_WEBHOOK_URL;
  delete process.env.N8N_PREVENTIVO_SEGRETO;
});
afterEach(() => {
  globalThis.fetch = fetchVero;
});

describe('GET /api/seller/preventivo', () => {
  it('prepara il preventivo dai dati veri della vetrina', async () => {
    const r = await chiama('GET');
    expect(r.status).toBe(200);
    const { data } = (await r.json()) as { data: { attivita: string; tipoAttivita: string; righe: { id: string; perche: string[] }[] } };
    expect(data.attivita).toBe('Bar Roma');
    expect(data.tipoAttivita).toBe('bar');
    expect(data.righe.map((x) => x.id)).toEqual(['foto_video', 'sito_web', 'social', 'analisi']);
    expect(data.righe[0].perche).toContain('1 prodotto è senza foto, su 2 in catalogo.');
  });

  it('prima della migrazione 703 vale il listino; con un altro guasto di lettura tutto è «su richiesta»', async () => {
    type R = { data: { prezzi: Record<string, number | null>; consigliato: string } };
    stato.erroreImpostazioni = { code: '42703', message: 'column site_settings.agenzia does not exist' };
    const prima = (await (await chiama('GET')).json()) as R;
    expect(prima.data.prezzi).toEqual({ base: 10000, business: 20000, premium: 30000 });
    expect(prima.data.consigliato).toBe('business'); // mancano foto e sito
    stato.erroreImpostazioni = { code: '57014', message: 'canceling statement due to statement timeout' };
    const guasto = (await (await chiama('GET')).json()) as R;
    expect(Object.values(guasto.data.prezzi).every((x) => x === null)).toBe(true);
  });

  it('mostra l abbonamento dei servizi già pagato; senza la tabella (706 non applicata) vale «nessuno»', async () => {
    type R = { data: { attivo: unknown } };
    stato.abbonamenti = [{ fascia: 'business', stato: 'active', rinnovo_il: '2026-12-24T10:00:00Z' }];
    expect(((await (await chiama('GET')).json()) as R).data.attivo).toEqual({ fascia: 'business', stato: 'active', rinnovoIl: '2026-12-24T10:00:00Z' });
    stato.abbonamenti = [{ fascia: 'gold', stato: 'active', rinnovo_il: null }];
    expect(((await (await chiama('GET')).json()) as R).data.attivo).toBeNull();
    stato.erroreAbbonamenti = { code: '42P01', message: 'relation "abbonamenti_servizi" does not exist' };
    const r = await chiama('GET');
    expect(r.status).toBe(200);
    expect(((await r.json()) as R).data.attivo).toBeNull();
  });

  it('se i prodotti non si leggono non dice «a posto»: dice che non è riuscito', async () => {
    stato.erroreProdotti = { message: 'timeout' };
    expect((await chiama('GET')).status).toBe(500);
  });
});

describe('POST /api/seller/preventivo, fino al listino nuovo del 9/12', () => {
  // 07/12/2026 (collaudo) — Un abbonamento solo: la rotta rispondeva 200 a «business» e mandava a Nicola un avviso
  // coi prezzi vecchi (200 € al mese, il primo mese 100 €) più il flusso n8n «preventivo accettato».
  it('scegliere una fascia risponde 409, dice di scrivere a Nicola, e non parte né avviso né flusso n8n', async () => {
    process.env.N8N_PREVENTIVO_WEBHOOK_URL = 'https://n8n.esempio.it/webhook/preventivo';
    process.env.N8N_PREVENTIVO_SEGRETO = 'segreto-di-prova';
    const spia = vi.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = spia as unknown as typeof fetch;
    for (const abbonamento of ['base', 'business', 'premium']) {
      const r = await chiama('POST', { abbonamento });
      expect(r.status, abbonamento).toBe(409);
      const corpo = (await r.json()) as { error?: { message?: string } };
      expect(corpo.error?.message).toMatch(/scrivi a Nicola/);
      expect(corpo.error?.message).toContain('100 € al mese col primo mese gratis');
    }
    expect(stato.avvisi).toHaveLength(0);
    expect(spia).not.toHaveBeenCalled();
  });
});

describe('POST /api/seller/preventivo, come funziona quando la scelta si riapre', () => {
  beforeEach(() => { stato.sceltaChiusa = false; });

  it('l avviso arriva a Nicola una volta sola, con la fascia scelta, il canone e il telefono', async () => {
    const r = await chiama('POST', { abbonamento: 'business' });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: { abbonamento: string } }).data.abbonamento).toBe('business');
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0].titolo).toBe('Preventivo accettato: Bar Roma');
    expect(stato.avvisi[0].corpo).toMatch(/sceglie l'abbonamento Business \(200,00\s€ al mese, il primo mese 100,00\s€\)/);
    expect(stato.avvisi[0].corpo).toContain('3331234567');
    // l'id intero dell'attività è nella chiave: due negozi con le stesse prime 6 cifre non si scambiano
    expect(stato.avvisi[0].opzioni.unaVoltaPer).toMatch(/^preventivo-agenzia:a1b2c3d4-0000:P-\d{8}-A1B2C3:business$/);
    expect(stato.avvisi[0].opzioni.almenoUnDestinatario).toBe(true);
  });

  it('il canone lo decide il server: un prezzo mandato dal browser non conta', async () => {
    stato.agenzia = { abbonamenti: { premium: 120000 } };
    const r = await chiama('POST', { abbonamento: 'premium', prezzo: 1 });
    expect(r.status).toBe(200);
    expect(stato.avvisi[0].corpo).toMatch(/Premium \(1\.?200,00\s€ al mese, il primo mese 600,00\s€\)/);
  });

  it('una fascia fuori listino, le vecchie voci o niente: richiesta rifiutata', async () => {
    expect((await chiama('POST', { abbonamento: 'gold' })).status).toBe(400);
    expect((await chiama('POST', { scelte: ['social'] })).status).toBe(400); // i servizi non si chiedono più uno per uno (24/11)
    expect((await chiama('POST', {})).status).toBe(400);
    expect(stato.avvisi).toHaveLength(0);
  });

  it('se l avviso non si scrive, il cliente non legge «ricevuto»', async () => {
    stato.esitoAvviso = new Error('nessun amministratore');
    expect((await chiama('POST', { abbonamento: 'base' })).status).toBe(500);
  });

  it('il flusso n8n è spento finché Nicola non lo collega', async () => {
    const spia = vi.fn();
    globalThis.fetch = spia as unknown as typeof fetch;
    const r = await chiama('POST', { abbonamento: 'base' });
    expect(((await r.json()) as { data: { flusso: string } }).data.flusso).toBe('spento');
    expect(spia).not.toHaveBeenCalled();
  });

  it('collegato, il flusso n8n riceve l abbonamento, cosa manca, i contatti e il segreto', async () => {
    process.env.N8N_PREVENTIVO_WEBHOOK_URL = 'https://n8n.esempio.it/webhook/preventivo';
    process.env.N8N_PREVENTIVO_SEGRETO = 'segreto-di-prova';
    const spia = vi.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = spia as unknown as typeof fetch;
    const r = await chiama('POST', { abbonamento: 'base' });
    expect(((await r.json()) as { data: { flusso: string } }).data.flusso).toBe('inviato');
    const [indirizzo, opzioni] = spia.mock.calls[0] as unknown as [string, RequestInit];
    expect(indirizzo).toBe('https://n8n.esempio.it/webhook/preventivo');
    expect((opzioni.headers as Record<string, string>)['x-mycity-segreto']).toBe('segreto-di-prova');
    const corpo = JSON.parse(String(opzioni.body));
    expect(corpo.tipo).toBe('preventivo-accettato');
    expect(corpo.contatti).toEqual({ email: 'bar@esempio.it', telefono: '3331234567' });
    expect(corpo.socials).toEqual({ instagram: 'barroma' });
    expect(corpo.abbonamento).toMatchObject({ id: 'base', nome: 'Base', canoneMeseCentesimi: 10000 });
    expect(corpo.manca.map((v: { id: string }) => v.id)).toEqual(['foto_video', 'sito_web', 'social', 'analisi']);
  });

  it('un indirizzo n8n non https non riceve niente, e il cliente ha comunque il suo «ricevuto»', async () => {
    process.env.N8N_PREVENTIVO_WEBHOOK_URL = 'http://n8n.esempio.it/webhook';
    const spia = vi.fn();
    globalThis.fetch = spia as unknown as typeof fetch;
    const r = await chiama('POST', { abbonamento: 'base' });
    expect(r.status).toBe(200);
    expect(spia).not.toHaveBeenCalled();
  });

  it('se l avviso era già partito oggi, n8n non riparte una seconda volta', async () => {
    process.env.N8N_PREVENTIVO_WEBHOOK_URL = 'https://n8n.esempio.it/webhook/preventivo';
    stato.esitoAvviso = 'gia-mandato';
    const spia = vi.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = spia as unknown as typeof fetch;
    const r = await chiama('POST', { abbonamento: 'base' });
    expect(((await r.json()) as { data: { giaInviato: boolean } }).data.giaInviato).toBe(true);
    expect(spia).not.toHaveBeenCalled();
  });
});
