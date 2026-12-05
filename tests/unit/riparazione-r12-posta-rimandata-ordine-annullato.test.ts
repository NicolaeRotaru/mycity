import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Il «Nuovo ordine» rimesso in coda (modello `posta_rimandata`, vale fino a tre giorni) non parte se
 * l'ordine nel frattempo è stato annullato: la riga porta l'id dell'ordine (`soloSeOrdineNonAnnullato`)
 * e il giro send-emails, prima di spedire, guarda lo stato. Ordine CANCELED → riga chiusa col motivo.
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

function rigaRimandata(id: string, metadata: Record<string, unknown> = { soloSeOrdineNonAnnullato: ORDINE }) {
  return {
    id, user_id: 'negozio-1', template: 'posta_rimandata', attempts: 0,
    scade_at: '2026-12-06T10:00:00Z',
    metadata: { subject: 'Nuovo ordine — 24,00 €', html: '<p>Hai un nuovo ordine</p>', text: 'Hai un nuovo ordine', ...metadata },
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

describe('posta rimandata legata a un ordine', () => {
  it('ordine annullato nel frattempo: il «Nuovo ordine» non parte e la riga si chiude col motivo', async () => {
    giro.ordini = [{ id: ORDINE, delivery_status: 'CANCELED' }];
    giro.presa = [rigaRimandata('q1')];
    const corpo = await unGiro();
    expect(giro.spedite, 'il negozio ha ricevuto «Nuovo ordine» per un ordine annullato').toHaveLength(0);
    const chiusura = giro.segni.find((s) => s.id === 'q1' && typeof s.cancelled_at === 'string');
    expect(chiusura, 'la riga dell ordine annullato non si e chiusa: tornerebbe al giro dopo').toBeTruthy();
    expect(String(chiusura?.last_error)).toContain('annullato');
    expect(corpo.sent).toBe(0);
    expect(corpo.skipped).toBe(1);
  });

  it('controprova: ordine ancora vivo, il messaggio parte; una riga senza ordine (un rimborso) parte come prima', async () => {
    giro.ordini = [{ id: ORDINE, delivery_status: 'NEW' }];
    giro.presa = [rigaRimandata('q2'), rigaRimandata('q3', {})];
    const corpo = await unGiro();
    expect(giro.spedite).toHaveLength(2);
    expect(corpo.sent).toBe(2);
    expect(giro.segni.some((s) => typeof s.cancelled_at === 'string')).toBe(false);
  });

  it('stato dell ordine non letto: la riga non parte e non si butta, si rilascia per il giro dopo', async () => {
    giro.ordiniInErrore = true;
    giro.presa = [rigaRimandata('q4')];
    const corpo = await unGiro();
    expect(giro.spedite, 'senza sapere se l ordine e annullato il messaggio e partito').toHaveLength(0);
    const rilascio = giro.segni.find((s) => s.id === 'q4');
    expect(rilascio?.cancelled_at).toBeUndefined();
    expect(Date.parse(String(rilascio?.send_at))).toBeGreaterThan(ADESSO.getTime());
    expect(corpo.rinviate).toBe(1);
  });
});
