import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * R02 (lotto B) — ACCENDERE LE SPONSORIZZATE NON ACCENDE L'ABBONAMENTO DA 50 € AL MESE.
 *
 * Un interruttore solo apriva insieme la cassa delle sponsorizzate (4,99 € a settimana, una
 * tantum) e la cassa dell'abbonamento della vetrina (50 € al mese, ricorrente). Il giorno che
 * Nicola accendeva le sponsorizzate, un negozio che paga già il Base in contanti poteva aprire
 * dal pannello un abbonamento Stripe da 50 € al mese in più.
 *
 * La prova non nomina l'interruttore: li accende per finta UNO ALLA VOLTA, con i valori veri
 * per tutti gli altri, e guarda le due rotte vere (client finti, nessuno Stripe vero). Quello
 * che apre la cassa delle sponsorizzate non deve aprire anche la cassa dell'abbonamento.
 */

const NEGOZIO = 'aaaaaaaa-0000-4000-8000-000000000001';
const PRODOTTO = '11111111-1111-4111-8111-111111111111';

type Sessione = {
  mode: string;
  line_items: Array<{ price_data: { unit_amount: number; recurring?: unknown } }>;
  metadata: Record<string, string>;
};

const stato = vi.hoisted(() => ({
  acceso: null as string | null,
  sessioni: [] as Sessione[],
}));

// Ogni interruttore vero diventa un lettore: vale `true` solo quello acceso per finta. Un nome
// che il file degli interruttori non esporta vale `undefined`, cioè spento, come nel sito
// costruito (il finto di vitest invece si fermerebbe con un errore).
vi.mock('@/lib/funzioni-al-lancio', async (orig) => {
  const vero: Record<string, unknown> = { ...((await orig()) as Record<string, unknown>) };
  const unInterruttore = (nome: string | symbol): nome is string => typeof nome === 'string' && /^[A-Z][A-Z0-9_]+$/.test(nome);
  return new Proxy(vero, {
    has: (t, nome) => nome in t || unInterruttore(nome),
    get: (t, nome) => (unInterruttore(nome) && stato.acceso === nome ? true : t[nome as string]),
  });
});
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  env: { ...(await orig<typeof import('@/lib/env')>()).env, appUrl: () => 'http://localhost' },
}));

/** Il negozio: approvato, senza l'abbonamento da 50 €, ha già incassato (paga il Base in contanti). */
const clientDelNegozio = vi.hoisted(() => () => ({
  from: (tabella: string) => {
    const riga =
      tabella === 'profiles'
        ? { role: 'seller', is_approved: true, stripe_customer_id: 'cus_1', subscription_status: null }
        : tabella === 'products'
          ? { id: '11111111-1111-4111-8111-111111111111', name: 'Pane', seller_id: 'aaaaaaaa-0000-4000-8000-000000000001', status: 'available' }
          : null;
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'or', 'is', 'in', 'order']) c[m] = () => c;
    c.single = async () => ({ data: riga, error: null });
    c.maybeSingle = c.single;
    c.limit = async () => ({ data: tabella === 'orders' ? [{ id: 'o1' }] : [], error: null });
    return c;
  },
}));
vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, h: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    h({ user: { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'forno@example.com' }, req, supaUtente: clientDelNegozio() }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => clientDelNegozio(),
  getServerSupabase: async () => clientDelNegozio(),
}));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    customers: { list: async () => ({ data: [] }), create: async () => ({ id: 'cus_1' }) },
    subscriptions: { list: async () => ({ data: [] }) },
    checkout: {
      sessions: {
        list: async () => ({ data: [] }),
        create: async (p: Sessione) => {
          stato.sessioni.push(p);
          return { id: `cs_${stato.sessioni.length}`, url: `https://cassa.finta/${stato.sessioni.length}` };
        },
      },
    },
  }),
}));

type Rotta = (req: Request) => Promise<Response>;
const { POST: cassaAbbonamento } = (await import('@/app/api/seller/subscription/checkout/route')) as unknown as { POST: Rotta };
const { POST: cassaSponsorizzata } = (await import('@/app/api/sponsored/checkout/route')) as unknown as { POST: Rotta };
const veri = await vi.importActual<Record<string, unknown>>('@/lib/funzioni-al-lancio');
const interruttori = Object.keys(veri).filter((n) => typeof veri[n] === 'boolean');

const sponsorizza = () =>
  cassaSponsorizzata(
    new Request('http://localhost/api/sponsored/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'tentativo-1' },
      body: JSON.stringify({ productId: PRODOTTO, weeks: 1 }),
    }),
  );
const abbonati = () => cassaAbbonamento(new Request('http://localhost/api/seller/subscription/checkout', { method: 'POST' }));
const ricorrenti = () => stato.sessioni.filter((s) => s.mode === 'subscription' || s.line_items.some((l) => l.price_data.recurring));

/** Cosa apre ciascun interruttore acceso da solo. */
async function cheCosaApre(nome: string | null) {
  stato.acceso = nome;
  stato.sessioni = [];
  const sponsor = (await sponsorizza()).status;
  const sessioniSponsor = [...stato.sessioni];
  stato.sessioni = [];
  const abbonamento = (await abbonati()).status;
  const sessioniAbbonamento = [...stato.sessioni];
  const abbonamentoRicorrente = ricorrenti().length > 0;
  stato.acceso = null;
  return { sponsor, sessioniSponsor, abbonamento, sessioniAbbonamento, abbonamentoRicorrente };
}

/** Gli interruttori che un file legge da lib/funzioni-al-lancio. */
function interruttoriLettiDa(file: string): string[] {
  const src = readFileSync(join(process.cwd(), file), 'utf8');
  const m = src.match(/import\s*\{([^}]*)\}\s*from\s*'@\/lib\/funzioni-al-lancio'/);
  return m ? m[1]!.split(',').map((s) => s.trim().split(/\s+as\s+/)[0]!).filter(Boolean) : [];
}

beforeEach(() => {
  stato.acceso = null;
  stato.sessioni = [];
});

describe("accendere le sponsorizzate non accende l'abbonamento da 50 € al mese", () => {
  it('con gli interruttori veri di oggi le due casse restano chiuse', async () => {
    const r = await cheCosaApre(null);
    expect(r.sponsor).toBe(503);
    expect(r.abbonamento).toBe(503);
    expect(r.sessioniSponsor).toHaveLength(0);
    expect(r.sessioniAbbonamento).toHaveLength(0);
  });

  it("l'interruttore che apre le sponsorizzate non apre la cassa dell'abbonamento", async () => {
    const aprono: string[] = [];
    const legati: string[] = [];
    for (const nome of interruttori) {
      const r = await cheCosaApre(nome);
      if (r.sponsor !== 200) continue;
      aprono.push(nome);
      // La sponsorizzata è un pagamento una tantum da 4,99 €, non un abbonamento.
      expect(r.sessioniSponsor).toHaveLength(1);
      expect(r.sessioniSponsor[0]!.mode).toBe('payment');
      expect(r.sessioniSponsor[0]!.metadata.seller_id).toBe(NEGOZIO);
      expect(r.sessioniSponsor[0]!.line_items[0]!.price_data.unit_amount).toBe(499);
      expect(r.sessioniSponsor[0]!.line_items[0]!.price_data.recurring).toBeUndefined();
      if (r.abbonamento !== 503 || r.sessioniAbbonamento.length > 0 || r.abbonamentoRicorrente) {
        const importo = r.sessioniAbbonamento[0]?.line_items[0]?.price_data.unit_amount;
        legati.push(`${nome}: la cassa dell'abbonamento risponde ${r.abbonamento}${importo ? ` e chiede ${importo} centesimi al mese` : ''}`);
      }
    }
    expect(aprono, 'nessun interruttore apre la cassa delle sponsorizzate: la prova non arriva a Stripe').not.toHaveLength(0);
    expect(legati, "accendendo le sponsorizzate si apre anche l'abbonamento da 50 € al mese").toEqual([]);
  });

  it("controprova: la cassa dell'abbonamento si apre ancora, ma solo col suo interruttore", async () => {
    const aprono: string[] = [];
    for (const nome of interruttori) {
      const r = await cheCosaApre(nome);
      if (r.abbonamento === 200) {
        aprono.push(nome);
        expect(r.abbonamentoRicorrente).toBe(true);
        // Il suo interruttore non apre le sponsorizzate: sono due scelte separate.
        expect(r.sponsor, `${nome} apre anche le sponsorizzate`).toBe(503);
      }
    }
    expect(aprono, 'la cassa dell abbonamento non si apre con nessun interruttore: i finti non la raggiungono').toHaveLength(1);
  });

  it('la pagina «Sponsorizza» segue la rotta, il banner da 50 € no', async () => {
    let suo: string | null = null;
    for (const nome of interruttori) {
      if ((await cheCosaApre(nome)).sponsor === 200) suo = nome;
    }
    expect(suo).not.toBeNull();
    expect(interruttoriLettiDa('app/seller/promote/page.tsx'), 'la pagina non propone quello che la rotta accetta').toContain(suo);
    expect(
      interruttoriLettiDa('components/seller/SubscriptionBanner.tsx'),
      "accese le sponsorizzate, il pannello mostrerebbe «Attiva 50,00 €/mese»",
    ).not.toContain(suo);
  });
});

// R14 — L'aiuto dei negozi (app/seller/help/domande.ts) parlava delle sponsorizzate seguendo
// l'interruttore dell'abbonamento: accesi i 50 € al mese, prometteva «i prodotti sponsorizzati
// sono segnalati» mentre la loro cassa rispondeva 503. Il testo si calcola quando il modulo si
// carica, quindi per ogni interruttore acceso da solo il modulo si ricarica.
describe("l'aiuto dei negozi parla delle sponsorizzate solo col loro interruttore", () => {
  it("acceso da solo, l'interruttore delle sponsorizzate le nomina; quello dell'abbonamento no", async () => {
    const parlaDiSponsorizzate = async (nome: string | null) => {
      stato.acceso = nome;
      vi.resetModules();
      const { TOPICS } = (await import('@/app/seller/help/domande')) as {
        TOPICS: Array<{ items: Array<{ q: string; a: string }> }>;
      };
      stato.acceso = null;
      return /sponsorizzat/i.test(TOPICS.flatMap((t) => t.items.map((i) => `${i.q} ${i.a}`)).join('\n'));
    };
    let sponsor: string | null = null;
    let abbonamento: string | null = null;
    for (const nome of interruttori) {
      const r = await cheCosaApre(nome);
      if (r.sponsor === 200) sponsor = nome;
      if (r.abbonamento === 200) abbonamento = nome;
    }
    expect(sponsor).not.toBeNull();
    expect(abbonamento).not.toBeNull();
    expect(await parlaDiSponsorizzate(null), 'con tutto spento non se ne parla').toBe(false);
    expect(await parlaDiSponsorizzate(sponsor), 'accese le sponsorizzate, l aiuto le nomina').toBe(true);
    expect(
      await parlaDiSponsorizzate(abbonamento),
      'acceso solo l abbonamento da 50 €, l aiuto promette sponsorizzate che la cassa rifiuta',
    ).toBe(false);
  }, 30000);
});
