import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Onda 3 (R09-003) — IL FRENO DI SEI ORE SUI PRODOTTI IMPORTATI IN ERRORE VALE FRA TUTTE LE COPIE.
 *
 * Un prodotto importato in errore si ritenta al massimo una volta ogni sei ore: la chiamata AI
 * costa. Il freno era solo il contatore di lib/rate-limit.ts: senza Upstash ogni copia del sito
 * ha il suo, e ogni copia ripagava la chiamata. Adesso il permesso si prende con una scrittura
 * condizionata su products.external_sync_error_at (migrazione onda3_R09_1), che vedono tutte.
 *
 * «Una copia del sito» qui e' un grafo di moduli nuovo (vi.resetModules): contatore in memoria
 * vuoto, come una funzione Vercel appena accesa. Il database finto e' uno solo per tutte, e fa
 * quello che fa PostgREST con update + filtri (eq, or, is, lt): la riga si scrive solo se passa i
 * filtri, e la risposta porta le righe scritte. Il modello e' finto; il freno e le rotte sono veri.
 */
type Riga = Record<string, unknown> & { id: string };

const db = vi.hoisted(() => ({
  products: [] as Riga[],
  senzaColonna: false,
  errore: null as null | 'tetto' | 'guasto',
  chiamate: [] as string[],
}));

vi.mock('@/lib/funzioni-al-lancio', async (orig) => {
  const vero = await orig<typeof import('@/lib/funzioni-al-lancio')>();
  return { ...vero, AI_NEGOZI_ACCESA: true };
});
vi.mock('@/lib/env', async (orig) => {
  const vero = await orig<typeof import('@/lib/env')>();
  return { ...vero, env: { ...vero.env, anthropicKey: () => 'sk-test' } };
});
vi.mock('@/lib/api/middleware', () => ({
  withCronAuth: (h: (r: unknown) => unknown) => (r: unknown) => h(r),
  withAdminAuth:
    (h: (ctx: { params: Record<string, string> }) => unknown) =>
    (_req: unknown, ctx: { params: Record<string, string> }) =>
      h({ params: ctx.params }),
}));
// Solo la chiamata al modello e' finta. lib/products/externalSync e lib/rate-limit restano veri, e
// nascono di nuovo in ogni copia (un modulo finto con importOriginal non rinasce con resetModules:
// le «copie» avrebbero diviso lo stesso contatore, e la prova non avrebbe provato niente).
vi.mock('@/lib/ai/run', async (orig) => {
  const vero = await orig<typeof import('@/lib/ai/run')>();
  return {
    ...vero,
    runMessage: async () => {
      db.chiamate.push('chiamata AI');
      if (db.errore === 'tetto') throw vero.AiCallError.perTettoSpesa('marketplace-import');
      if (db.errore === 'guasto') throw new vero.AiCallError('marketplace-import', 500);
      return { text: '', toolInput: { name: 'Lampada', price_eur: 12, availability: 'in_stock', source_title: 'Lampada' }, stopReason: 'tool_use' };
    },
  };
});

function soddisfa(valore: unknown, op: string, atteso: unknown): boolean {
  if (op === 'is') return atteso === null ? valore === null || valore === undefined : valore === atteso;
  if (op === 'eq') return valore === atteso;
  if (op === 'neq') return valore !== atteso;
  if (op === 'lt') return typeof valore === 'string' && Date.parse(valore) < Date.parse(String(atteso));
  throw new Error(`filtro sconosciuto: ${op}`);
}

vi.mock('@/lib/supabase/server', () => {
  const tavola = (nome: string) => {
    const filtri: Array<(r: Riga) => boolean> = [];
    let modifica: Record<string, unknown> | null = null;
    let una = false;
    const esegui = (): Promise<{ data: unknown; error: unknown }> => {
      if (nome !== 'products') return Promise.resolve({ data: null, error: null });
      if (modifica) {
        if (db.senzaColonna && 'external_sync_error_at' in modifica) {
          return Promise.resolve({ data: null, error: { code: 'PGRST204', message: "Could not find the 'external_sync_error_at' column of 'products'" } });
        }
        const scritte = db.products.filter((r) => filtri.every((f) => f(r)));
        for (const r of scritte) Object.assign(r, modifica);
        return Promise.resolve({ data: scritte.map((r) => ({ id: r.id })), error: null });
      }
      const righe = db.products.filter((r) => filtri.every((f) => f(r))).map((r) => ({ ...r }));
      return Promise.resolve({ data: una ? (righe[0] ?? null) : righe, error: null });
    };
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      insert: () => q,
      update: (v: Record<string, unknown>) => ((modifica = v), q),
      eq: (c: string, v: unknown) => (filtri.push((r) => soddisfa(r[c], 'eq', v)), q),
      neq: (c: string, v: unknown) => (filtri.push((r) => soddisfa(r[c], 'neq', v)), q),
      not: (c: string, op: string, v: unknown) => (filtri.push((r) => !soddisfa(r[c], op, v)), q),
      or: (espressione: string) => {
        const parti = espressione.split(',').map((p) => {
          const [c, op, ...resto] = p.split('.');
          const v = resto.join('.');
          return [c, op, v === 'null' ? null : v] as const;
        });
        filtri.push((r) => parti.some(([c, op, v]) => soddisfa(r[c], op, v)));
        return q;
      },
      order: () => q,
      limit: () => q,
      single: () => ((una = true), esegui()),
      maybeSingle: () => ((una = true), esegui()),
      then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => esegui().then(ok, ko),
    });
    return q;
  };
  return { getAdminSupabase: () => ({ from: tavola }), getServerSupabase: async () => ({ from: tavola }) };
});

const ID = '33333333-3333-4333-8333-333333333333';

function prodotto(campi: Partial<Riga> = {}): Riga {
  return {
    id: ID, name: 'Lampada', seller_id: 's1', external_marketplace: 'amazon', external_source_url: 'https://amazon.it/x',
    external_data: { price: 10, source_title: 'Lampada' }, external_synced_at: null,
    external_sync_status: 'error', external_sync_error_at: null,
    ...campi,
  };
}

/** Una copia del sito appena accesa: moduli nuovi, contatore in memoria vuoto. */
async function copiaDelSito() {
  vi.resetModules();
  const lib = await import('@/lib/products/externalSync');
  const pagina = await import('@/app/api/products/[id]/external-refresh/route');
  const giro = await import('@/app/api/cron/external-price-alerts/route');
  return {
    ritento: () => lib.ritentoDopoErroreConsentito(ID),
    restituisci: () => lib.restituisciRitentoDopoErrore(ID),
    apriLaScheda: () =>
      (pagina.GET as unknown as (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response>)(
        new Request(`http://x/api/products/${ID}/external-refresh`, { headers: { 'x-forwarded-for': '1.2.3.4' } }),
        { params: Promise.resolve({ id: ID }) },
      ),
    giro: async () => (await (giro.GET as unknown as (r: Request) => Promise<Response>)(new Request('http://x'))).json() as Promise<Record<string, unknown>>,
  };
}

const riga = () => db.products[0];
const alle = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  vi.useFakeTimers({ toFake: ['Date'] });
  alle('2026-11-28T10:00:00Z');
  db.products = [];
  db.senzaColonna = false;
  db.errore = null;
  db.chiamate.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('R09-003 — il freno di sei ore sui prodotti importati in errore vale per tutte le copie del sito', () => {
  it('due copie: il prodotto in errore ha un ritentativo solo ogni sei ore, non uno per copia', async () => {
    db.products = [prodotto()];
    const a = await copiaDelSito();
    expect(await a.ritento()).toBe(true);
    const b = await copiaDelSito();
    expect(await b.ritento(), 'la seconda copia ha concesso un altro ritentativo (e un\'altra chiamata AI)').toBe(false);
    alle('2026-11-28T16:01:00Z');
    expect(await b.ritento(), 'passate le sei ore il ritentativo torna').toBe(true);
    expect(await a.ritento()).toBe(false);
  });

  it('due copie nello stesso istante: il permesso lo prende una sola', async () => {
    db.products = [prodotto()];
    const a = await copiaDelSito();
    const b = await copiaDelSito();
    const esiti = await Promise.all([a.ritento(), b.ritento(), a.ritento(), b.ritento()]);
    expect(esiti.filter(Boolean)).toHaveLength(1);
  });

  it('l\'errore segnato dal giro fa partire il freno da quell\'ora, anche per la scheda servita da un\'altra copia', async () => {
    db.products = [prodotto({ external_sync_status: 'idle' })];
    db.errore = 'guasto';
    await (await copiaDelSito()).giro();
    expect(riga().external_sync_status).toBe('error');
    expect(riga().external_sync_error_at, 'l\'ora dell\'errore non e\' scritta nel database').toBe('2026-11-28T10:00:00.000Z');
    expect(db.chiamate).toHaveLength(1);

    // Un'ora dopo un cliente apre la scheda, servita da un'altra copia: niente chiamata AI.
    db.errore = null;
    alle('2026-11-28T11:00:00Z');
    await (await copiaDelSito()).apriLaScheda();
    await new Promise((r) => setTimeout(r, 20));
    expect(db.chiamate, 'un\'altra copia ha ripagato la chiamata AI un\'ora dopo l\'errore').toHaveLength(1);

    // Dopo sei ore si ritenta, da qualunque copia.
    alle('2026-11-28T16:01:00Z');
    await (await copiaDelSito()).apriLaScheda();
    await vi.waitFor(() => expect(db.chiamate).toHaveLength(2));
    await vi.waitFor(() => expect(riga().external_sync_status).toBe('idle'));
  });

  it('anche «aggiorna ora» che fallisce scrive l\'ora dell\'errore', async () => {
    db.products = [prodotto({ external_sync_status: 'idle' })];
    db.errore = 'guasto';
    vi.resetModules();
    const { POST } = await import('@/app/api/products/[id]/external-refresh/route');
    await (POST as unknown as (r: Request, c: { params: Record<string, string> }) => Promise<Response>)(new Request('http://x', { method: 'POST' }), { params: { id: ID } });
    expect(riga().external_sync_status).toBe('error');
    expect(riga().external_sync_error_at).toBe('2026-11-28T10:00:00.000Z');
  });

  it('budget AI finito: il permesso torna nel database, e un\'altra copia ritenta appena il budget c\'e\'', async () => {
    db.products = [prodotto({ external_sync_error_at: '2026-11-28T03:00:00.000Z' })];
    db.errore = 'tetto';
    const r1 = await (await copiaDelSito()).giro();
    expect(r1.fermo).toBeTruthy();
    expect(riga().external_sync_status).toBe('error');
    expect(riga().external_sync_error_at, 'il permesso preso per un tentativo fermato dal budget non e\' tornato').toBeNull();

    db.errore = null;
    alle('2026-11-28T10:30:00Z');
    const r2 = await (await copiaDelSito()).giro();
    expect(r2.checked).toBe(1);
    expect(db.chiamate).toHaveLength(2);
  });

  it('il permesso che torna non cancella un errore scritto dopo', async () => {
    db.products = [prodotto()];
    const a = await copiaDelSito();
    expect(await a.ritento()).toBe(true);
    riga().external_sync_error_at = '2026-11-28T10:00:30.000Z';
    await a.restituisci();
    expect(riga().external_sync_error_at).toBe('2026-11-28T10:00:30.000Z');
  });

  it('prima della migrazione (colonna assente) il freno resta il contatore della copia, e lo stato «error» si scrive', async () => {
    db.senzaColonna = true;
    db.products = [prodotto()];
    const a = await copiaDelSito();
    expect(await a.ritento()).toBe(true);
    expect(await a.ritento()).toBe(false);

    db.products = [prodotto({ external_sync_status: 'idle' })];
    db.errore = 'guasto';
    await (await copiaDelSito()).giro();
    expect(riga().external_sync_status).toBe('error');
  });
});
