import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * 07/12/2026 — UN NEGOZIO SENZA NOME E SENZA POSIZIONE NON SI APPROVA.
 *
 * Dal 7/12 un negozio si iscrive con le sole spunte (Nicola: «solo con email e password»). Il collaudo del 7/12
 * ne ha iscritto uno così, gli ha fatto scrivere partita IVA e chi firma (quello che la pagina d'attesa
 * chiedeva) e lo ha approvato: sul database di prova i suoi prodotti erano in vetrina e la pagina del negozio
 * non c'era («vetrina true / prodotti 1 / scheda 0»), perché la vista pubblica dei negozi vuole il nome.
 * Qui si prova che:
 *  · la regola dell'approvazione chiede anche nome e posizione, e lo dice in parole;
 *  · la rotta di moderazione rifiuta quel negozio e non scrive niente;
 *  · la regola resta quella di prima per il resto: la partita IVA serve per farsi vedere, non per iscriversi;
 *  · l'elenco di Admin → Utenti chiama «Negozio senza nome» un negozio senza nome, non col nome della persona.
 */

const ADMIN = { id: 'admin-1', email: 'a@x.com' };
let profiloBersaglio: Record<string, unknown> | null = null;
let aggiornamenti: Record<string, unknown>[] = [];

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth:
    (h: (ctx: { req: Request; user: typeof ADMIN; params: { id: string } }) => unknown) =>
    (req: Request) =>
      h({ req, user: ADMIN, params: { id: 'seller-1' } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) =>
      tabella === 'profiles'
        ? {
            select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: profiloBersaglio, error: null }) }) }),
            update: (patch: Record<string, unknown>) => {
              aggiornamenti.push(patch);
              const b: Record<string, unknown> = { eq: () => b, is: () => b, then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ error: null, count: 1 }).then(ok, ko) };
              return b;
            },
          }
        : { insert: () => Promise.resolve({ error: null }) },
  }),
}));
vi.mock('@/lib/audit', () => ({ writeAudit: () => Promise.resolve() }));

const { POST: MODERA } = await import('@/app/api/admin/users/[id]/moderate/route');
const { COLONNE_PER_APPROVARE, cosaMancaAlNegozioPerLApprovazione, cosaMancaInDettaglio, motivoPerNonApprovare } = await import('@/lib/admin/regole-approvazione');
const { nomeDaMostrare, nuovoNomeDiUnNegozio, NEGOZIO_SENZA_NOME } = await import('@/lib/admin/elenco-utenti');

const OGGI = '2026-12-07';
/** Il negozio della sonda del collaudo: partita IVA e chi firma, niente nome e niente posizione. */
const DELLA_SONDA = {
  role: 'seller', approval_status: 'pending',
  business_vat_number: '01234567897', legal_first_name: 'Anna', legal_last_name: 'Rossi',
  legal_fiscal_code: 'RSSNNA80A41G535X', legal_birth_date: '1980-01-01',
  store_name: null, store_address: null, store_lat: null, store_lng: null,
};
const POSIZIONE = { store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693 };

const richiesta = (action: string) =>
  new Request('http://localhost/api/admin/users/seller-1/moderate', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }),
  }) as never;

beforeEach(() => {
  aggiornamenti = [];
  profiloBersaglio = { id: 'seller-1', full_name: 'Anna Rossi', ...DELLA_SONDA };
});

describe('la regola: nome e posizione prima di approvare', () => {
  it('il negozio della sonda non si approva, e il motivo dice cosa manca e dove si scrive', () => {
    const motivo = motivoPerNonApprovare(DELLA_SONDA, 'approve', OGGI);
    expect(motivo).toContain('manca il nome del negozio e la posizione');
    expect(motivo).toContain('Modifica la richiesta');
    expect(cosaMancaAlNegozioPerLApprovazione(DELLA_SONDA)).toEqual([
      'il nome del negozio',
      'la posizione del negozio (indirizzo e punto sulla mappa)',
    ]);
    expect(cosaMancaInDettaglio(DELLA_SONDA)).toMatchObject({ partitaIva: null, chiFirma: [], nome: true, posizione: true });
  });

  it('un nome di soli spazi non è un nome; un indirizzo senza punto sulla mappa non è una posizione', () => {
    expect(motivoPerNonApprovare({ ...DELLA_SONDA, ...POSIZIONE, store_name: '   ' }, 'approve', OGGI)).toContain('il nome del negozio');
    const senzaPunto = motivoPerNonApprovare({ ...DELLA_SONDA, store_name: 'Bar Roma', store_address: 'Via Roma 1', store_lat: null, store_lng: 9.69 }, 'approve', OGGI);
    expect(senzaPunto).toContain('la posizione');
    expect(senzaPunto).not.toContain('il nome');
    expect(motivoPerNonApprovare({ ...DELLA_SONDA, store_name: 'Bar Roma', store_lat: 45.05, store_lng: 9.69, store_address: '  ' }, 'approve', OGGI)).toContain('la posizione');
  });

  it('con nome e posizione si approva; le coordinate lette come testo valgono', () => {
    expect(motivoPerNonApprovare({ ...DELLA_SONDA, ...POSIZIONE, store_name: 'Bar Roma' }, 'approve', OGGI)).toBeNull();
    expect(motivoPerNonApprovare({ ...DELLA_SONDA, store_name: 'Bar Roma', store_address: 'Via Roma 1', store_lat: '45.05', store_lng: '9.69' }, 'approve', OGGI)).toBeNull();
    expect(cosaMancaAlNegozioPerLApprovazione({ ...DELLA_SONDA, ...POSIZIONE, store_name: 'Bar Roma' })).toEqual([]);
  });

  it('la partita IVA resta la prima cosa che si chiede: senza, il motivo parla di lei', () => {
    expect(motivoPerNonApprovare({ role: 'seller', approval_status: 'pending' }, 'approve', OGGI)).toMatch(/partita IVA/);
  });

  it('riattivare un rifiutato senza nome non lo manda su /sell; un sospeso già approvato torna attivo come prima', () => {
    const daRifiutato = motivoPerNonApprovare({ ...DELLA_SONDA, approval_status: 'rejected' }, 'reactivate', OGGI);
    expect(daRifiutato).toContain('il nome del negozio');
    expect(daRifiutato).not.toContain('/sell');
    expect(motivoPerNonApprovare({ ...DELLA_SONDA, approval_status: 'suspended', approved_by: 'admin-0' }, 'reactivate', OGGI)).toBeNull();
  });

  it('la rotta legge le colonne del nome e della posizione', () => {
    const colonne = COLONNE_PER_APPROVARE.split(',').map((c) => c.trim());
    for (const c of ['store_name', 'store_address', 'store_lat', 'store_lng']) expect(colonne).toContain(c);
  });
});

describe('la rotta di moderazione', () => {
  it('rifiuta di approvare il negozio della sonda e non scrive niente', async () => {
    const r = await MODERA(richiesta('approve'));
    expect(r.status).toBe(400);
    const corpo = (await r.json()) as { error?: { message?: string } };
    expect(corpo.error?.message).toContain('il nome del negozio');
    expect(aggiornamenti).toHaveLength(0);
  });

  it('con nome e posizione lo approva', async () => {
    profiloBersaglio = { ...profiloBersaglio, ...POSIZIONE, store_name: 'Bar Roma' };
    const r = await MODERA(richiesta('approve'));
    expect(r.status).toBe(200);
    expect(aggiornamenti[0]).toMatchObject({ is_approved: true, approval_status: 'approved' });
  });
});

describe('Admin → Utenti', () => {
  it('un negozio senza nome si chiama «Negozio senza nome», non col nome della persona o della ditta', () => {
    expect(NEGOZIO_SENZA_NOME).toBe('Negozio senza nome');
    const base = { id: 'abcdef123456', full_name: 'Anna Rossi', business_legal_name: 'Rossi srl', email: 'anna@esempio.it' };
    expect(nomeDaMostrare({ ...base, role: 'seller', store_name: null })).toBe('Negozio senza nome');
    expect(nomeDaMostrare({ ...base, role: 'seller', store_name: '   ' })).toBe('Negozio senza nome');
    expect(nomeDaMostrare({ ...base, role: 'seller', store_name: ' Bar Roma ' })).toBe('Bar Roma');
    // Gli altri account restano com'erano.
    expect(nomeDaMostrare({ ...base, role: 'buyer', store_name: null })).toBe('Rossi srl');
    expect(nomeDaMostrare({ id: 'abcdef123456', role: 'rider' })).toBe('Utente abcdef');
  });

  it('chiede la scheda clienti solo quando il salvataggio dà il primo nome a un negozio', () => {
    expect(nuovoNomeDiUnNegozio({ ruoloDiPartenza: 'seller', patch: { store_name: 'Bar Roma' }, nomePrima: null })).toBe(true);
    expect(nuovoNomeDiUnNegozio({ ruoloDiPartenza: 'buyer', patch: { role: 'seller', store_name: 'Bar Roma' }, nomePrima: '' })).toBe(true);
    expect(nuovoNomeDiUnNegozio({ ruoloDiPartenza: 'seller', patch: { store_name: 'Bar Roma 2' }, nomePrima: 'Bar Roma' })).toBe(false);
    expect(nuovoNomeDiUnNegozio({ ruoloDiPartenza: 'seller', patch: { store_name: null }, nomePrima: null })).toBe(false);
    expect(nuovoNomeDiUnNegozio({ ruoloDiPartenza: 'buyer', patch: { store_name: 'Bar Roma' }, nomePrima: null })).toBe(false);
  });
});
