import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R08-002 — un negozio già approvato senza partita IVA adesso la può inserire
 * (app/api/seller/partita-iva). Prima l'unico modulo (/api/seller/apply)
 * rispondeva 409 a chi era approvato e 403 a chi era sospeso.
 *
 * Il finto Supabase applica i filtri dell'update come il database: tocca la
 * riga solo se combaciano tutti, e restituisce quante righe ha toccato.
 */

type Riga = Record<string, unknown>;
const db = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  scritture: 0,
  avvisi: [] as string[],
  utente: 'negozio-1',
  dopoLaLettura: null as null | (() => void),
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async (t: string, c: string) => { db.avvisi.push(`${t} | ${c}`); } }));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, h: (c: unknown) => unknown) => async (req: Request) =>
    h({ req, user: { id: db.utente } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => {
        const letto = db.profilo ? { ...db.profilo } : null;
        db.dopoLaLettura?.();
        return { data: letto, error: null };
      } }) }),
      update: (patch: Riga) => {
        const filtri: Array<(r: Riga) => boolean> = [];
        const b: Record<string, unknown> = {
          eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return b; },
          in: (c: string, vs: unknown[]) => { filtri.push((r) => vs.includes(r[c])); return b; },
          or: (espr: string) => {
            // Le forme usate dalla rotta: «col.is.null», «col.eq.<valore>» (anche vuoto), «col.neq.<valore>»,
            // «col.not.is.null». Basta che una delle parti separate da virgola combaci, come in PostgREST.
            const parti = espr.split(',').map((t) => {
              const [col, ...resto] = t.split('.');
              const op = resto.join('.');
              if (op === 'is.null') return (r: Riga) => r[col] == null;
              if (op === 'not.is.null') return (r: Riga) => r[col] != null;
              if (op.startsWith('neq.')) return (r: Riga) => r[col] !== op.slice(4);
              if (op.startsWith('eq.')) return (r: Riga) => r[col] === op.slice(3);
              throw new Error(`forma di .or() non prevista dal finto database: ${t}`);
            });
            filtri.push((r) => parti.some((f) => f(r)));
            return b;
          },
          then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
            const r = db.profilo;
            const tocca = Boolean(r && filtri.every((f) => f(r)));
            if (tocca) { db.profilo = { ...r, ...patch }; db.scritture += 1; }
            return Promise.resolve({ error: null, count: tocca ? 1 : 0 }).then(ok, ko);
          },
        };
        return b;
      },
    }),
  }),
}));

import { POST } from '@/app/api/seller/partita-iva/route';
const INVIA = POST as unknown as (r: Request) => Promise<Response>;

const invia = (partitaIva: unknown) =>
  INVIA(new Request('http://x/api/seller/partita-iva', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ partitaIva }),
  }));

// 01234567897 ha la cifra di controllo giusta (la stessa usata dalle prove dell'approvazione)
const VALIDA = '01234567897';
const STORICO = { id: 'negozio-1', role: 'seller', approval_status: 'approved', business_vat_number: null, store_name: 'Forno Storico' };

beforeEach(() => {
  db.scritture = 0; db.avvisi = []; db.utente = 'negozio-1'; db.dopoLaLettura = null;
});

describe('R08-002 — la partita IVA di chi è già approvato', () => {
  it('un negozio approvato senza partita IVA la inserisce: 200 e la colonna scritta', async () => {
    db.profilo = { ...STORICO };
    const r = await invia(`IT ${VALIDA}`);
    expect(r.status).toBe(200);
    expect(db.profilo?.business_vat_number).toBe(VALIDA);
    expect(db.avvisi).toHaveLength(1);
  });

  it('anche un negozio sospeso (lo stato che /sell rifiuta con 403)', async () => {
    db.profilo = { ...STORICO, approval_status: 'suspended', business_vat_number: '' };
    expect((await invia(VALIDA)).status).toBe(200);
    expect(db.profilo?.business_vat_number).toBe(VALIDA);
  });

  it('se la partita IVA c’è già risponde 409 e non la cambia', async () => {
    db.profilo = { ...STORICO, business_vat_number: '12345678903' };
    expect((await invia(VALIDA)).status).toBe(409);
    expect(db.profilo?.business_vat_number).toBe('12345678903');
    expect(db.scritture).toBe(0);
  });

  it('una partita IVA sbagliata (cifra di controllo) risponde 400', async () => {
    db.profilo = { ...STORICO };
    expect((await invia('01234567890')).status).toBe(400);
    expect((await invia('00000000000')).status).toBe(400);
    expect(db.scritture).toBe(0);
  });

  it('un cliente non scrive una partita IVA da qui: 403', async () => {
    db.profilo = { ...STORICO, role: 'buyer', approval_status: null };
    expect((await invia(VALIDA)).status).toBe(403);
    expect(db.scritture).toBe(0);
  });

  it('un negozio in attesa che non ha mandato la richiesta usa il modulo /sell: 409', async () => {
    db.profilo = { ...STORICO, approval_status: 'pending', approval_requested_at: null };
    const r = await invia(VALIDA);
    expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain('Prima manda la richiesta');
    expect(db.scritture).toBe(0);
  });
});

/**
 * 2/12/2026 — Il titolare entrato dal link del preventivo è «in attesa» con la richiesta già mandata, e la
 * partita IVA non l'ha scritta nessuno: l'agente lo iscrive dalla scheda, che non la trova. Prima questa
 * rotta gli rispondeva 409 («usa /sell») e /sell gli mostrava «Richiesta in valutazione» senza il campo:
 * nel database vero «Te La Do Io La Merenda» è fermo così dal 30/11. Ora la scrive qui, una volta sola.
 */
describe('la partita IVA del negozio in attesa entrato dal link', () => {
  // 07/12/2026 — Con la posizione: dal 7/12 l'approvazione pretende anche nome e posizione (regole-approvazione).
  const DAL_LINK = { ...STORICO, store_name: 'Te La Do Io', approval_status: 'pending', approval_requested_at: '2026-11-30T13:35:00Z',
    store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693,
    legal_first_name: null, legal_last_name: null, legal_fiscal_code: null, legal_birth_date: null };

  it('la scrive, e Nicola legge che manca ancora chi firma', async () => {
    db.profilo = { ...DAL_LINK };
    expect((await invia(VALIDA)).status).toBe(200);
    expect(db.profilo?.business_vat_number).toBe(VALIDA);
    expect(db.avvisi).toHaveLength(1);
    expect(db.avvisi[0]).toContain('manca ancora i dati di chi firma (nome, cognome, codice fiscale, data di nascita)');
    expect(db.avvisi[0]).not.toContain('si può approvare');
  });

  it('con chi firma già scritto, Nicola legge che si può approvare', async () => {
    db.profilo = { ...DAL_LINK, legal_first_name: 'Anna', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSNNA80A41G535X', legal_birth_date: '1980-01-01' };
    expect((await invia(VALIDA)).status).toBe(200);
    expect(db.scritture).toBe(1);
    expect(db.avvisi[0]).toContain('si può approvare');
  });

  it('se la richiesta sparisce fra la lettura e la scrittura, la scrittura non passa', async () => {
    db.profilo = { ...DAL_LINK };
    db.dopoLaLettura = () => { db.profilo = { ...db.profilo, approval_requested_at: null }; };
    expect((await invia(VALIDA)).status).toBe(409);
    expect(db.scritture).toBe(0);
  });

  it('una volta sola: con la partita IVA già scritta risponde 409', async () => {
    db.profilo = { ...DAL_LINK, business_vat_number: '12345678903' };
    expect((await invia(VALIDA)).status).toBe(409);
    expect(db.profilo?.business_vat_number).toBe('12345678903');
  });

  it('se il negozio viene respinto fra la lettura e la scrittura, la scrittura non passa', async () => {
    db.profilo = { ...STORICO };
    // L'amministratore respinge il negozio subito DOPO che la rotta l'ha letto approvato.
    db.dopoLaLettura = () => { db.profilo = { ...db.profilo, approval_status: 'rejected' }; };
    expect((await invia(VALIDA)).status).toBe(409);
    expect(db.scritture).toBe(0);
  });

  it('due invii insieme ne scrivono uno solo', async () => {
    db.profilo = { ...STORICO };
    const [a, b] = await Promise.all([invia(VALIDA), invia('12345678903')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(db.scritture).toBe(1);
  });
});
