import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 07/12/2026 — IL NEGOZIO SI ISCRIVE CON LE SOLE SPUNTE.
 *
 * Nicola, 07/12 alle 12:40: «Togli anche l'obbligo di inserire la partita IVA, così il venditore può
 * iscriversi solo con email e password, in modo semplice e veloce, ed è già attivo».
 * Fino al 07/12 la rotta respingeva con 400 chi non mandava partita IVA, nome, posizione e telefono.
 * Qui si prova, sulla rotta vera (app/api/seller/apply), che:
 *  · con le sole spunte di legge la richiesta entra: ruolo negozio dato dal server, «in attesa», MAI approvato;
 *  · senza le spunte non entra: senza non c'è contratto;
 *  · un campo facoltativo vuoto non si scrive e non cancella quello che c'era;
 *  · un dato scritto male resta fuori come prima (partita IVA che non torna, posizione a metà);
 *  · l'avviso allo staff non inventa un nome, e la scheda nel foglio Clienti (n8n) parte quando il nome arriva.
 * Che un negozio così non si veda ai clienti lo prova il database: tests/sql/rls/iscritto-con-le-sole-spunte-non-si-vede.test.sql.
 */

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  scritture: [] as Record<string, unknown>[],
  avvisi: [] as string[][],
  filtriScrittura: [] as Array<[string, unknown[]]>,
  /**
   * Se c'è, la scrittura conta le righe come Postgres: applica i filtri dell'UPDATE a questa
   * riga (con l'id di chi chiama). Se manca, la scrittura trova sempre una riga, come prima.
   */
  rigaAllaScrittura: null as Record<string, unknown> | null,
  flusso: [] as Record<string, unknown>[],
}));

/** Come Postgres valuta i filtri di una scrittura su una riga: un confronto con NULL non è mai vero. */
function passaIFiltri(riga: Record<string, unknown>, filtri: Array<[string, unknown[]]>): boolean {
  const confronta = (colonna: string, op: string, valore: unknown): boolean => {
    const v = riga[colonna];
    if (op === 'is' && valore === 'null') return v === null || v === undefined;
    if (v === null || v === undefined) return false;
    if (op === 'eq') return String(v) === String(valore);
    if (op === 'neq') return String(v) !== String(valore);
    throw new Error(`filtro che la prova non sa valutare: ${colonna}.${op}.${String(valore)}`);
  };
  return filtri.every(([nome, a]) => {
    if (nome === 'eq' || nome === 'neq') return confronta(String(a[0]), nome, a[1]);
    if (nome === 'or') {
      return String(a[0]).split(',').some((pezzo) => {
        const [colonna, op, ...resto] = pezzo.split('.');
        return confronta(colonna, op, resto.join('.'));
      });
    }
    throw new Error(`filtro che la prova non sa valutare: ${nome}`);
  });
}

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'utente-1', email: 'forno@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: async (...a: string[]) => { stato.avvisi.push(a); return 'scritto'; },
}));
vi.mock('@/lib/agenzia/nuovo-cliente-n8n', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inviaNuovaAttivitaAlFlusso: async (a: Record<string, unknown>) => { stato.flusso.push(a); },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      let valori: Record<string, unknown> | null = null;
      let chiedeRighe = false;
      const filtri: Array<[string, unknown[]]> = [];
      const c: Record<string, unknown> = {};
      // I filtri messi dopo .update() sono quelli della scrittura: si registrano.
      const filtro = (nome: string) => (...a: unknown[]) => {
        if (valori) { filtri.push([nome, a]); stato.filtriScrittura.push([nome, a]); }
        return c;
      };
      c.select = () => { if (valori) chiedeRighe = true; return c; };
      c.eq = filtro('eq');
      c.neq = filtro('neq');
      c.in = filtro('in');
      c.or = filtro('or');
      c.insert = async () => ({ error: null });
      c.maybeSingle = async () => ({ data: stato.profilo, error: null });
      c.update = (v: Record<string, unknown>) => { valori = v; stato.scritture.push(v); return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void) => {
        if (!valori) return ok({ data: null, error: null });
        const riga = stato.rigaAllaScrittura;
        if (!riga) return ok({ data: [{ id: 'utente-1' }], error: null });
        // Come PostgREST: senza .select() dopo .update() non torna nessuna riga (data null).
        if (!chiedeRighe) return ok({ data: null, error: null });
        const trovata = passaIFiltri({ id: 'utente-1', ...riga }, filtri);
        return ok({ data: trovata ? [{ id: 'utente-1' }] : [], error: null });
      };
      return c;
    },
  }),
}));

const { POST } = await import('@/app/api/seller/apply/route');

const chiama = (corpo: unknown) =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/apply', { method: 'POST', body: JSON.stringify(corpo) }),
  );

/** Quello che manda /sell a chi spunta e basta (components/SellerApplicationForm). */
const soloSpunte = { acceptTos: true, acceptPrivacy: true, acceptAccuracy: true, acceptBilling: false };

const aParte = (s: Record<string, unknown>) => {
  const chiavi = Object.keys(s);
  return chiavi.length === 1 && (chiavi[0] === 'su_mycity' || chiavi[0] === 'portatore');
};
const richiesta = () => stato.scritture.filter((s) => !aParte(s));

const FACOLTATIVI = ['business_vat_number', 'store_name', 'phone', 'store_phone', 'store_address', 'store_lat', 'store_lng', 'business_type'];

beforeEach(() => {
  stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: null, store_name: null };
  stato.scritture = [];
  stato.avvisi = [];
  stato.filtriScrittura = [];
  stato.rigaAllaScrittura = null;
  stato.flusso = [];
});

describe('iscrizione con le sole spunte', () => {
  it('senza partita IVA, nome, posizione e telefono la richiesta entra', async () => {
    const r = await chiama(soloSpunte);
    expect(r.status).toBe(200);
    expect(richiesta()).toHaveLength(1);
    const scritto = richiesta()[0];
    expect(scritto).toMatchObject({ role: 'seller', approval_status: 'pending', is_approved: false });
    expect(typeof scritto.approval_requested_at).toBe('string');
    expect(typeof scritto.tos_accepted_at).toBe('string');
    for (const colonna of FACOLTATIVI) expect(colonna in scritto, `scriverebbe ${colonna}`).toBe(false);
  });

  it('si iscrive anche chi era entrato come cliente: il ruolo lo dà il server, mai approvato', async () => {
    stato.profilo = { role: 'buyer', approval_status: 'pending', approval_requested_at: null, store_name: null };
    expect((await chiama(soloSpunte)).status).toBe(200);
    expect(richiesta()[0]).toMatchObject({ role: 'seller', is_approved: false, approval_status: 'pending' });
    expect('approved_by' in richiesta()[0]).toBe(false);
  });

  it('campi lasciati vuoti valgono come non scritti', async () => {
    const r = await chiama({ ...soloSpunte, businessVatNumber: '', storeName: '  ', contactPhone: '', storeAddress: '' });
    expect(r.status).toBe(200);
    for (const colonna of FACOLTATIVI) expect(colonna in richiesta()[0], `scriverebbe ${colonna}`).toBe(false);
  });

  it('senza le spunte di legge non entra', async () => {
    for (const manca of ['acceptTos', 'acceptPrivacy', 'acceptAccuracy'] as const) {
      const corpo: Record<string, unknown> = { ...soloSpunte };
      delete corpo[manca];
      expect((await chiama(corpo)).status, manca).toBe(400);
      expect((await chiama({ ...soloSpunte, [manca]: false })).status, `${manca} falso`).toBe(400);
    }
    expect(stato.scritture).toHaveLength(0);
  });

  it('una partita IVA scritta si controlla come prima', async () => {
    expect((await chiama({ ...soloSpunte, businessVatNumber: '01234567890' })).status).toBe(400);
    expect((await chiama({ ...soloSpunte, businessVatNumber: '00000000000' })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
    expect((await chiama({ ...soloSpunte, businessVatNumber: 'IT 01234567897' })).status).toBe(200);
    expect(richiesta()[0].business_vat_number).toBe('01234567897');
  });

  it('una posizione a metà resta fuori: indirizzo senza punto sulla mappa, o punto senza indirizzo', async () => {
    expect((await chiama({ ...soloSpunte, storeAddress: 'Via Roma 1, Piacenza' })).status).toBe(400);
    expect((await chiama({ ...soloSpunte, storeLat: 45.05, storeLng: 9.69 })).status).toBe(400);
    expect((await chiama({ ...soloSpunte, storeAddress: 'Via Roma 1, Milano', storeLat: 45.46, storeLng: 9.19 })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });

  it('chi rimanda la richiesta con le sole spunte non perde nome, partita IVA e posizione già scritti', async () => {
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-01T10:00:00Z', store_name: 'Bar Roma' };
    expect((await chiama(soloSpunte)).status).toBe(200);
    for (const colonna of FACOLTATIVI) expect(colonna in richiesta()[0], `cancellerebbe ${colonna}`).toBe(false);
  });
});

describe('chi legge i campi diventati facoltativi', () => {
  it('l avviso allo staff dice che il nome manca, senza inventarlo', async () => {
    await chiama(soloSpunte);
    expect(stato.avvisi).toHaveLength(1);
    const [titolo, testo] = stato.avvisi[0];
    expect(titolo).toBe('Nuovo negozio da approvare');
    expect(testo).toContain('senza nome');
    expect(testo).toContain('forno@esempio.it');
    expect(testo).not.toMatch(/undefined|null/);
  });

  it('col nome l avviso resta quello di prima', async () => {
    await chiama({ ...soloSpunte, storeName: 'Bar Roma', businessType: 'bar' });
    expect(stato.avvisi[0][1]).toMatch(/^Bar Roma \(.+\) ha chiesto di entrare su MyCity/);
  });

  it('la scheda nel foglio Clienti parte quando arriva il nome, una volta sola', async () => {
    await chiama(soloSpunte);
    expect(stato.flusso).toHaveLength(0);
    // Il negozio torna e scrive il nome: è la prima volta, la scheda parte.
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-07T12:00:00Z', store_name: null };
    await chiama({ ...soloSpunte, storeName: 'Bar Roma' });
    expect(stato.flusso).toHaveLength(1);
    expect(stato.flusso[0]).toMatchObject({ nome: 'Bar Roma', indirizzo: null, citta: null, tipo: null });
    // Il nome c'era già: una correzione non manda una seconda scheda.
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-07T12:05:00Z', store_name: 'Bar Roma' };
    await chiama({ ...soloSpunte, storeName: 'Bar Roma Centro' });
    expect(stato.flusso).toHaveLength(1);
  });
});
