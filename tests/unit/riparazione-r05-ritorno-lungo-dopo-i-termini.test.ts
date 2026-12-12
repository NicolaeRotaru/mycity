import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R05 — DOPO AVER RIACCETTATO I TERMINI SI TORNA DOVE SI ERA, ANCHE CON UN INDIRIZZO LUNGO.
 *
 * Il portiere manda chi ha accettato Termini vecchi a /accetta-condizioni con
 * `next` = dove stava andando. La pagina passa `next` da `safeInternalPath`, che
 * oltre i 512 caratteri scarta tutto e ripiega sulla home. Il ritorno dopo
 * l'accesso (`returnTo`) già tagliava alla sola strada: `next` no. Così la cassa
 * con molti parametri, o il negozio sui suoi prodotti con filtri lunghi, dopo
 * «accetto» finivano sulla home.
 *
 * Qui si prova tutto il giro: indirizzo → portiere → `next` → la stessa
 * `safeInternalPath(next, '/')` della pagina → dove si arriva. E che il giro non
 * apre un rinvio verso un altro sito.
 */

let ruolo: 'buyer' | 'seller' = 'buyer';
const RIGA_2_0 = { versione_testo: 'privacy-2.0+terms-2.0' };

function catena(tabella: string) {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'limit', 'update']) q[m] = () => q;
  q.single = async () => ({ data: { role: ruolo, is_approved: true }, error: null });
  q.maybeSingle = async () => ({
    data: tabella === 'consent_log' ? RIGA_2_0 : { tos_accepted_at: '2026-09-01T10:00:00Z' },
    error: null,
  });
  q.insert = () => Promise.resolve({ error: null });
  q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
    Promise.resolve({ data: null, error: null }).then(ok, ko);
  return q;
}

const MARIA = { id: 'maria', email_confirmed_at: '2026-09-01T10:00:00Z' };

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: MARIA }, error: null }) },
    from: (t: string) => catena(t),
  }),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://esempio.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'chiave-finta';
process.env.MIDDLEWARE_CACHE_SECRET = 'segreto-di-prova';

const { middleware } = await import('@/middleware');
const { NextRequest } = await import('next/server');
const { safeInternalPath } = await import('@/lib/safe-redirect');

const SITO = 'https://mycity.test';

async function portiere(indirizzo: string): Promise<Response> {
  const req = new NextRequest(new URL(indirizzo));
  req.cookies.set('sb-esempio-auth-token', 'sessione-di-maria');
  return middleware(req);
}

/** Dove porta il portiere e, se è la pagina dei Termini, dove si arriva dopo «accetto». */
async function giro(indirizzo: string) {
  const res = await portiere(indirizzo);
  const location = res.headers.get('location');
  const verso = location ? new URL(location, SITO) : null;
  const next = verso?.pathname === '/accetta-condizioni' ? verso.searchParams.get('next') : null;
  // Come app/accetta-condizioni/page.tsx: si torna solo a una pagina del sito.
  const dopoAccetto = next === null ? null : safeInternalPath(next, '/');
  return { verso, next, dopoAccetto };
}

function filtroLungo(chiave: string, quanti: number): string {
  return Array.from({ length: quanti }, (_, i) => `${chiave}=${'valore-del-filtro-'.repeat(2)}${i}`).join('&');
}

beforeEach(() => {
  ruolo = 'buyer';
});

describe('dopo «accetto» chi aveva un indirizzo lungo torna dove era, non sulla home', () => {
  it('la cassa con molti parametri: si torna alla cassa', async () => {
    const indirizzo = `${SITO}/checkout?passo=2&${filtroLungo('nota', 20)}`;
    expect(indirizzo.length - SITO.length).toBeGreaterThan(512);
    const { verso, dopoAccetto } = await giro(indirizzo);
    expect(verso?.pathname).toBe('/accetta-condizioni');
    expect(dopoAccetto, 'dopo «accetto» la cassa lunga finiva sulla home').toBe('/checkout');
  });

  it('il negozio sui suoi prodotti con filtri lunghi: si torna ai prodotti', async () => {
    ruolo = 'seller';
    const indirizzo = `${SITO}/seller/products?${filtroLungo('categoria', 20)}`;
    expect(indirizzo.length - SITO.length).toBeGreaterThan(512);
    const { verso, dopoAccetto } = await giro(indirizzo);
    expect(verso?.pathname).toBe('/accetta-condizioni');
    expect(dopoAccetto, 'dopo «accetto» il negozio finiva sulla home').toBe('/seller/products');
  });

  it('un indirizzo corto resta intero, coi suoi parametri', async () => {
    const { dopoAccetto } = await giro(`${SITO}/checkout?passo=2&registrazione=email`);
    expect(dopoAccetto).toBe('/checkout?passo=2&registrazione=email');
  });
});

describe('il giro non diventa mai un rinvio verso un altro sito', () => {
  const STRANI = [
    `${SITO}//sito-truffa.example/checkout?${filtroLungo('x', 20)}`,
    `${SITO}//sito-truffa.example/checkout`,
    `${SITO}/%5Csito-truffa.example/checkout?${filtroLungo('x', 20)}`,
    `${SITO}/%5Csito-truffa.example/checkout`,
    `${SITO}/checkout?next=https://sito-truffa.example/&${filtroLungo('x', 20)}`,
  ];

  for (const indirizzo of STRANI) {
    it(`${indirizzo.slice(SITO.length, SITO.length + 40)}… resta sul sito`, async () => {
      const { verso, dopoAccetto } = await giro(indirizzo);
      if (verso) expect(verso.origin).toBe(SITO);
      if (dopoAccetto !== null) {
        expect(new URL(dopoAccetto, SITO).origin).toBe(SITO);
        expect(dopoAccetto.startsWith('//')).toBe(false);
        expect(dopoAccetto.includes('\\')).toBe(false);
      }
    });
  }

  it('la pagina dei Termini rifiuta ancora «//», «/\\» e un altro sito come ritorno', () => {
    expect(safeInternalPath('//sito-truffa.example/checkout', '/')).toBe('/');
    expect(safeInternalPath('/\\sito-truffa.example/checkout', '/')).toBe('/');
    expect(safeInternalPath('https://sito-truffa.example/checkout', '/')).toBe('/');
    expect(safeInternalPath(`/checkout?${'a'.repeat(600)}`, '/')).toBe('/');
  });
});
