import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R03-016 — Chi rimette in coda il «Nuovo ordine» non scrive `soloSeOrdineNonAnnullato`: il giro
 * riconosce l'ordine dall'oggetto e dal link /seller/orders/<id> che la riga già contiene.
 * Nessun invio vero: Resend è finto, il database è finto.
 */

const ORDINE = '0b7c1d2e-3f40-4a51-9b62-7c83d94ea5f6';

const giro = vi.hoisted(() => ({
  presa: [] as Array<Record<string, unknown>>,
  segni: [] as Array<Record<string, unknown>>,
  spedite: [] as Array<Record<string, unknown>>,
  ordini: [] as Array<{ id: string; delivery_status: string | null }>,
  ordiniInErrore: false,
}));

vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (payload: Record<string, unknown>) => {
        giro.spedite.push(payload);
        return { data: { id: `em_${giro.spedite.length}` }, error: null };
      },
    };
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/api/middleware', () => ({
  withCronAuth: (h: (req: unknown) => unknown) => (req: unknown) => h(req),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const scrittura = (valori: Record<string, unknown>) => {
      const q: Record<string, unknown> = {
        eq: async (_c: string, id: string) => { giro.segni.push({ id, ...valori }); return { error: null }; },
        is: () => q, lt: () => q, lte: () => q, not: () => q, neq: () => q,
        select: async () => ({ data: [], error: null }),
      };
      return q;
    };
    return {
      rpc: async () => ({ data: giro.presa, error: null }),
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'forno@negozio.test' } }, error: null }) } },
      from: (tabella: string) => {
        if (tabella === 'profiles') {
          return { select: () => ({ in: async () => ({ data: [{ id: 'negozio-1', full_name: 'Forno', email_marketing: false }], error: null }) }) };
        }
        if (tabella === 'orders') {
          // La sentinella della posta d'ordine conta i consegnati; il giro legge lo stato degli ordini delle righe.
          const conta = { not: () => conta, gte: () => conta, lte: async () => ({ count: 0, error: null }) };
          return {
            select: () => ({
              ...conta,
              in: async (_c: string, ids: string[]) => giro.ordiniInErrore
                ? { data: null, error: { message: 'timeout' } }
                : { data: giro.ordini.filter((o) => ids.includes(o.id)), error: null },
            }),
          };
        }
        return { update: scrittura };
      },
    };
  },
}));

const ADESSO = new Date('2026-12-04T10:00:00Z');

/** Come la scrive lib/email/client.ts: oggetto, corpo, testo, e NESSUNA chiave dell'ordine. */
function rigaRimandata(id: string, metadata: Record<string, unknown> = {}) {
  return {
    id, user_id: 'negozio-1', template: 'posta_rimandata', attempts: 0,
    scade_at: '2026-12-06T10:00:00Z',
    metadata: {
      subject: 'Nuovo ordine — 24,00 €',
      html: `<p>Hai un nuovo ordine</p><a href="https://mycity.example/seller/orders/${ORDINE}">Apri</a>`,
      text: 'Hai un nuovo ordine', ...metadata,
    },
  };
}

async function unGiro() {
  const { POST } = await import('@/app/api/cron/send-emails/route');
  const res = await (POST as unknown as (req: Request) => Promise<Response>)(
    new Request('http://localhost/api/cron/send-emails', { method: 'POST' }),
  );
  return res.json();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  giro.presa = [];
  giro.segni.length = 0;
  giro.spedite.length = 0;
  giro.ordini = [];
  giro.ordiniInErrore = false;
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'MyCity <ordini@mycity.example>');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://mycity.example');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('R03-016 · posta rimandata riconosciuta senza la chiave', () => {
  it('«Nuovo ordine» di un ordine annullato: non parte e la riga si chiude', async () => {
    giro.ordini = [{ id: ORDINE, delivery_status: 'CANCELED' }];
    giro.presa = [rigaRimandata('q1')];
    const corpo = await unGiro();
    expect(giro.spedite, 'il negozio ha ricevuto «Nuovo ordine» per un ordine annullato').toHaveLength(0);
    const chiusura = giro.segni.find((s) => s.id === 'q1' && typeof s.cancelled_at === 'string');
    expect(chiusura).toBeTruthy();
    expect(corpo.sent).toBe(0);
  });

  it('ordine ancora vivo: parte', async () => {
    giro.ordini = [{ id: ORDINE, delivery_status: 'NEW' }];
    giro.presa = [rigaRimandata('q2')];
    const corpo = await unGiro();
    expect(giro.spedite).toHaveLength(1);
    expect(corpo.sent).toBe(1);
  });

  it('un altro messaggio rimandato che nomina lo stesso ordine (un rimborso) parte anche se annullato', async () => {
    giro.ordini = [{ id: ORDINE, delivery_status: 'CANCELED' }];
    giro.presa = [rigaRimandata('q3', { subject: 'Il tuo rimborso' })];
    const corpo = await unGiro();
    expect(giro.spedite).toHaveLength(1);
    expect(corpo.sent).toBe(1);
  });
});
