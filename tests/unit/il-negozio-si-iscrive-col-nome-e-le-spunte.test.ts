import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 11/12/2026 — IL NEGOZIO SI ISCRIVE COL NOME E LE SPUNTE (prima: «con le sole spunte»).
 *
 * Nicola, 11/12: «da oggi un venditore si inscrive solo con email e password, tutte le altre cose sono
 * facoltative, invece il nome del negozio è obbligatorio». Senza nome la rotta risponde 400 e non scrive
 * niente; chi il nome l'ha già salvato sul profilo non lo deve rimandare. Il resto della storia qui sotto vale.
 *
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
  /** 07/12/2026 — Cosa risponde il flusso n8n 16 (spento finché Nicola non lo collega). */
  esitoFlusso: 'inviato' as 'inviato' | 'spento' | 'fallito',
  /** Il registro delle azioni (audit_logs): è la memoria di «la scheda è già partita». */
  registro: [] as Record<string, unknown>[],
  registroIllegibile: false,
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
  // 07/12/2026 — La rotta di Admin → Utenti che fa partire la scheda quando Nicola scrive il primo nome.
  withAdminAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'admin-1' }, profile: {}, req, params: { id: 'utente-1' } }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: async (...a: string[]) => { stato.avvisi.push(a); return 'scritto'; },
}));
vi.mock('@/lib/agenzia/nuovo-cliente-n8n', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inviaNuovaAttivitaAlFlusso: async (a: Record<string, unknown>) => { stato.flusso.push(a); return stato.esitoFlusso; },
}));
/** Il registro delle azioni: legge le righe coi filtri `eq`, ne aggiunge una con `insert`. */
function registroDelleAzioni() {
  const filtri: Array<[string, unknown]> = [];
  const r: Record<string, unknown> = {};
  r.select = () => r;
  r.eq = (colonna: string, valore: unknown) => { filtri.push([colonna, valore]); return r; };
  r.insert = async (riga: Record<string, unknown>) => { stato.registro.push(riga); return { error: null }; };
  (r as { then: unknown }).then = (ok: (v: unknown) => void) =>
    ok(stato.registroIllegibile
      ? { data: null, error: { message: 'timeout' } }
      : { data: stato.registro.filter((riga) => filtri.every(([c, v]) => riga[c] === v)), error: null });
  return r;
}
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      if (tabella === 'audit_logs') return registroDelleAzioni();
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
const { POST: NOME_DA_ADMIN } = await import('@/app/api/admin/users/[id]/nuovo-cliente/route');
const { avviaDopoLIscrizione } = await import('@/lib/agenzia/dopo-iscrizione');
const { AZIONE_FLUSSO_16 } = await import('@/lib/agenzia/nuovo-cliente-una-volta');
const nicolaScriveIlNome = () =>
  (NOME_DA_ADMIN as unknown as (r: Request) => Promise<Response>)(new Request('http://localhost/api/admin/users/utente-1/nuovo-cliente', { method: 'POST' }));

const chiama = (corpo: unknown) =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/apply', { method: 'POST', body: JSON.stringify(corpo) }),
  );

/** Le sole spunte: dall'11/12 bastano solo a chi ha già il nome salvato sul profilo. */
const soloSpunte = { acceptTos: true, acceptPrivacy: true, acceptAccuracy: true, acceptBilling: false };
/** Quello che manda /sell a chi scrive il nome e spunta (components/SellerApplicationForm). */
const nomeESpunte = { ...soloSpunte, storeName: 'Forno Rossi' };

const aParte = (s: Record<string, unknown>) => {
  const chiavi = Object.keys(s);
  return chiavi.length === 1 && (chiavi[0] === 'su_mycity' || chiavi[0] === 'portatore');
};
const richiesta = () => stato.scritture.filter((s) => !aParte(s));

const FACOLTATIVI = ['business_vat_number', 'store_name', 'phone', 'store_phone', 'store_address', 'store_lat', 'store_lng', 'business_type'];
/** 11/12/2026 — Quelli ancora facoltativi: tutti tranne il nome. */
const FACOLTATIVI_SENZA_NOME = FACOLTATIVI.filter((c) => c !== 'store_name');

beforeEach(() => {
  stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: null, store_name: null };
  stato.scritture = [];
  stato.avvisi = [];
  stato.filtriScrittura = [];
  stato.rigaAllaScrittura = null;
  stato.flusso = [];
  stato.esitoFlusso = 'inviato';
  stato.registro = [];
  stato.registroIllegibile = false;
});

describe('iscrizione col nome e le spunte', () => {
  // 11/12/2026 — La prova della regola nuova: rossa sul codice di prima (rispondeva 200 e iscriveva un negozio senza nome).
  it('senza nome non entra: 400, niente scritto, nessun avviso e nessuna scheda', async () => {
    const r = await chiama(soloSpunte);
    expect(r.status).toBe(400);
    const corpo = (await r.json()) as { error?: { message?: string } };
    expect(corpo.error?.message).toMatch(/nome del tuo negozio/);
    expect(stato.scritture).toHaveLength(0);
    expect(stato.avvisi).toHaveLength(0);
    expect(stato.flusso).toHaveLength(0);
  });

  it('un nome fatto di spazi non è un nome', async () => {
    expect((await chiama({ ...soloSpunte, storeName: '   ' })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });

  it('col nome e le spunte entra, senza partita IVA, posizione e telefono', async () => {
    const r = await chiama(nomeESpunte);
    expect(r.status).toBe(200);
    expect(richiesta()).toHaveLength(1);
    const scritto = richiesta()[0];
    expect(scritto).toMatchObject({ role: 'seller', approval_status: 'pending', is_approved: false, store_name: 'Forno Rossi' });
    expect(typeof scritto.approval_requested_at).toBe('string');
    expect(typeof scritto.tos_accepted_at).toBe('string');
    for (const colonna of FACOLTATIVI_SENZA_NOME) expect(colonna in scritto, `scriverebbe ${colonna}`).toBe(false);
  });

  // 07/12/2026 (collaudo, sonda S1 e mutazione M8) — Ruolo e approvazione li decide il server, mai il corpo.
  it('ruolo e approvazione mandati dal browser non contano', async () => {
    const r = await chiama({ ...nomeESpunte, role: 'admin', is_approved: true, approval_status: 'approved', approved_by: 'x' });
    expect(r.status).toBe(200);
    expect(richiesta()[0]).toMatchObject({ role: 'seller', is_approved: false, approval_status: 'pending' });
    expect('approved_by' in richiesta()[0]).toBe(false);
  });

  it('si iscrive anche chi era entrato come cliente: il ruolo lo dà il server, mai approvato', async () => {
    stato.profilo = { role: 'buyer', approval_status: 'pending', approval_requested_at: null, store_name: null };
    expect((await chiama(nomeESpunte)).status).toBe(200);
    expect(richiesta()[0]).toMatchObject({ role: 'seller', is_approved: false, approval_status: 'pending' });
    expect('approved_by' in richiesta()[0]).toBe(false);
  });

  it('campi lasciati vuoti valgono come non scritti', async () => {
    const r = await chiama({ ...nomeESpunte, businessVatNumber: '', contactPhone: '', storeAddress: '' });
    expect(r.status).toBe(200);
    for (const colonna of FACOLTATIVI_SENZA_NOME) expect(colonna in richiesta()[0], `scriverebbe ${colonna}`).toBe(false);
  });

  it('senza le spunte di legge non entra', async () => {
    for (const manca of ['acceptTos', 'acceptPrivacy', 'acceptAccuracy'] as const) {
      // 11/12/2026 — Col nome: il 400 deve venire dalla spunta che manca, non dal nome.
      const corpo: Record<string, unknown> = { ...nomeESpunte };
      delete corpo[manca];
      expect((await chiama(corpo)).status, manca).toBe(400);
      expect((await chiama({ ...nomeESpunte, [manca]: false })).status, `${manca} falso`).toBe(400);
    }
    expect(stato.scritture).toHaveLength(0);
  });

  it('una partita IVA scritta si controlla come prima', async () => {
    expect((await chiama({ ...nomeESpunte, businessVatNumber: '01234567890' })).status).toBe(400);
    expect((await chiama({ ...nomeESpunte, businessVatNumber: '00000000000' })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
    expect((await chiama({ ...nomeESpunte, businessVatNumber: 'IT 01234567897' })).status).toBe(200);
    expect(richiesta()[0].business_vat_number).toBe('01234567897');
  });

  it('una posizione a metà resta fuori: indirizzo senza punto sulla mappa, o punto senza indirizzo', async () => {
    expect((await chiama({ ...nomeESpunte, storeAddress: 'Via Roma 1, Piacenza' })).status).toBe(400);
    expect((await chiama({ ...nomeESpunte, storeLat: 45.05, storeLng: 9.69 })).status).toBe(400);
    expect((await chiama({ ...nomeESpunte, storeAddress: 'Via Roma 1, Milano', storeLat: 45.46, storeLng: 9.19 })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });

  // 11/12/2026 — Le sole spunte bastano ancora a chi il nome l'ha già salvato: non lo deve riscrivere.
  it('chi rimanda la richiesta con le sole spunte non perde nome, partita IVA e posizione già scritti', async () => {
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-01T10:00:00Z', store_name: 'Bar Roma' };
    expect((await chiama(soloSpunte)).status).toBe(200);
    for (const colonna of FACOLTATIVI) expect(colonna in richiesta()[0], `cancellerebbe ${colonna}`).toBe(false);
  });
});

describe('chi legge i campi diventati facoltativi', () => {
  // 11/12/2026 — Dal nome obbligatorio l'avviso «senza nome ancora» non parte più: c'è sempre il nome.
  it('l avviso allo staff porta il nome già salvato quando il corpo non lo manda', async () => {
    stato.profilo = { role: 'seller', approval_status: 'rejected', approval_requested_at: '2026-11-20T10:00:00Z', store_name: 'Bar Roma' };
    await chiama(soloSpunte);
    expect(stato.avvisi).toHaveLength(1);
    const [titolo, testo] = stato.avvisi[0];
    expect(titolo).toBe('Nuovo negozio da approvare');
    expect(testo).toMatch(/^Bar Roma ha chiesto di entrare su MyCity/);
    expect(testo).not.toMatch(/undefined|null|senza nome/);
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
    expect(stato.registro).toEqual([{ action: AZIONE_FLUSSO_16, target_table: 'profiles', target_id: 'utente-1', metadata: { flusso: 'n8n-16' } }]);
  });
});

/**
 * 07/12/2026 (collaudo, sonde S6 e S7) — La scheda partiva solo se il nome arrivava nel corpo di /sell. Con 0 chiamate:
 * ① il nome scritto da un'altra strada (Nicola da Admin → Utenti); ② il negozio rifiutato che rimanda le sole spunte.
 */
describe('la scheda nel foglio Clienti parte una volta, qualunque sia la strada del nome', () => {
  it('S6 — nome scritto da un altra strada: parte al primo invio dopo, una volta sola', async () => {
    stato.profilo = { role: 'buyer', approval_status: 'pending', approval_requested_at: null, store_name: null };
    await chiama(soloSpunte);
    expect(stato.flusso).toHaveLength(0);
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-07T12:00:00Z', store_name: 'Bar Roma' };
    await chiama({ ...soloSpunte, storeName: 'Bar Roma' });
    expect(stato.flusso).toHaveLength(1);
    expect(stato.flusso[0]).toMatchObject({ idAttivita: 'utente-1', nome: 'Bar Roma' });
    await chiama(soloSpunte);
    expect(stato.flusso).toHaveLength(1);
  });

  it('S7 — il rifiutato che rimanda le sole spunte: il nome è quello già scritto, e parte', async () => {
    stato.profilo = { role: 'seller', approval_status: 'rejected', approval_requested_at: '2026-11-20T10:00:00Z', store_name: 'Bar Roma', store_address: 'Via Roma 1, 29121 Piacenza', business_type: 'bar' };
    expect((await chiama(soloSpunte)).status).toBe(200);
    expect(stato.flusso).toHaveLength(1);
    expect(stato.flusso[0]).toMatchObject({ nome: 'Bar Roma', indirizzo: 'Via Roma 1, 29121 Piacenza', citta: 'Piacenza', tipo: 'bar', tipoDescritto: 'bar o caffetteria' });
  });

  it('se era già partita (per esempio alla prima richiesta), il rifiutato che rimanda non la rimanda', async () => {
    stato.registro = [{ action: AZIONE_FLUSSO_16, target_table: 'profiles', target_id: 'utente-1' }];
    stato.profilo = { role: 'seller', approval_status: 'rejected', approval_requested_at: '2026-11-20T10:00:00Z', store_name: 'Bar Roma' };
    await chiama(soloSpunte);
    expect(stato.flusso).toHaveLength(0);
  });

  it('il nome scritto da Nicola in Admin → Utenti la fa partire, e chiamarla due volte non manda due schede', async () => {
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-07T12:00:00Z', store_name: 'Bar Roma', store_address: 'Via Roma 1, 29121 Piacenza' };
    expect((await nicolaScriveIlNome()).status).toBe(200);
    expect((await nicolaScriveIlNome()).status).toBe(200);
    expect(stato.flusso).toHaveLength(1);
    expect(stato.flusso[0]).toMatchObject({ idAttivita: 'utente-1', nome: 'Bar Roma', citta: 'Piacenza' });
    // E poi il negozio passa da /sell: niente seconda scheda.
    await chiama({ ...soloSpunte, storeName: 'Bar Roma' });
    expect(stato.flusso).toHaveLength(1);
  });

  it('dalla rotta di Admin → Utenti non parte niente per un negozio senza nome o per chi non è un negozio', async () => {
    stato.profilo = { role: 'seller', store_name: '  ' };
    await nicolaScriveIlNome();
    stato.profilo = { role: 'buyer', store_name: 'Bar Roma' };
    await nicolaScriveIlNome();
    expect(stato.flusso).toHaveLength(0);
  });

  it('spento o fallito non si ricorda: la strada dopo ci riprova', async () => {
    stato.esitoFlusso = 'spento';
    await chiama({ ...soloSpunte, storeName: 'Bar Roma' });
    expect(stato.registro).toHaveLength(0);
    stato.esitoFlusso = 'inviato';
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-12-07T12:00:00Z', store_name: 'Bar Roma' };
    await chiama(soloSpunte);
    expect(stato.flusso).toHaveLength(2);
    expect(stato.registro).toHaveLength(1);
  });

  it('se la memoria non si legge non la manda (meglio la strada dopo che una scheda doppia)', async () => {
    stato.registroIllegibile = true;
    expect((await chiama({ ...soloSpunte, storeName: 'Bar Roma' })).status).toBe(200);
    expect(stato.flusso).toHaveLength(0);
  });

  it('l attività iscritta dal modulo 12 o dall agente si ricorda: se poi il titolare passa da /sell, niente seconda scheda', async () => {
    const lavori: Array<() => Promise<void>> = [];
    const { getAdminSupabase } = await import('@/lib/supabase/server');
    avviaDopoLIscrizione(
      getAdminSupabase() as never,
      { id: 'utente-1', nuova: true, sito: null },
      { nome: 'Bar Roma', tipo_attivita: 'bar', indirizzo: 'Via Roma 1', citta: 'Piacenza' } as never,
      { dalModulo12: true, dopo: (fn) => { lavori.push(fn); } },
    );
    for (const fn of lavori) await fn();
    expect(stato.flusso).toHaveLength(1);
    expect(stato.registro).toMatchObject([{ action: AZIONE_FLUSSO_16, target_id: 'utente-1' }]);
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: null, store_name: 'Bar Roma' };
    await chiama(soloSpunte);
    expect(stato.flusso).toHaveLength(1);
  });
});
