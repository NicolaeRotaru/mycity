import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoArchivio } from './aiuti/finto-archivio';

/**
 * R04-001 — Archiviare un negozio con ordini pagati ancora aperti rispondeva «fatto».
 *
 * L'archiviazione (lib/account/archiviazione.ts, rotta app/api/admin/users/[id]/archivia) leggeva solo gli
 * abbonamenti, poi chiudeva l'accesso del titolare per cento anni: l'ordine con la carta accettato per
 * «Oggi · 13:00–16:30» restava ACCEPTED e nessuno poteva più segnarlo «Pronto» o rifiutarlo. Adesso, prima
 * della riga d'archivio, si leggono gli ordini con la regola della cancellazione (migrazione 572): se ce ne
 * sono, 409 col numero e «chiudili o annullali, poi archivia», e non si scrive niente.
 *
 * Il finto database tiene le righe e il servizio di accesso (tests/unit/aiuti/finto-archivio.ts). Dati finti.
 */

const ADMIN = '99999999-9999-4999-8999-999999999999';
const NEGOZIO = '11111111-1111-4111-8111-111111111111';

const stato = vi.hoisted(() => ({ admin: null as unknown }));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuthRateLimit:
    (_opts: unknown, handler: (ctx: { user: { id: string }; params: Record<string, string>; req: Request }) => unknown) =>
      async (req: Request, ctx?: { params: Promise<Record<string, string>> }) =>
        handler({ user: { id: '99999999-9999-4999-8999-999999999999' }, req, params: (await ctx?.params) ?? {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: vi.fn(async () => undefined) }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => stato.admin }));
vi.mock('@/lib/stripe/client', () => ({ isStripeConfigured: () => false, getStripe: () => ({}) }));

import { POST as ARCHIVIA } from '@/app/api/admin/users/[id]/archivia/route';

type Riga = Record<string, unknown>;

function mondo(ordini: Riga[]) {
  return fintoArchivio({
    tabelle: {
      profiles: [
        { id: NEGOZIO, role: 'seller', full_name: 'Titolare di prova', store_name: 'Forno di prova', approval_status: 'approved' },
        { id: ADMIN, role: 'admin', full_name: 'Amministratore', store_name: null },
      ],
      abbonamenti_servizi: [],
      attivita_archiviate: [],
      orders: ordini.map((o, i) => ({ id: `ord-${i + 1}`, seller_id: NEGOZIO, ...o })),
    },
    utenti: [
      { id: NEGOZIO, email: 'titolare@esempio.invalid', banned_until: null },
      { id: ADMIN, email: 'admin@esempio.invalid', banned_until: null },
    ],
  });
}

async function archivia(): Promise<{ status: number; corpo: { ok?: boolean; error?: { message?: string; details?: { ordiniAperti?: number } } } }> {
  const res = await ARCHIVIA(
    new Request(`http://localhost/api/admin/users/${NEGOZIO}/archivia`, {
      method: 'POST', body: JSON.stringify({ motivo: 'altro' }), headers: { 'content-type': 'application/json' },
    }) as never,
    { params: Promise.resolve({ id: NEGOZIO }) } as never,
  );
  return { status: res.status, corpo: await res.json() };
}

const entra = (m: ReturnType<typeof mondo>) => {
  const b = m.utente(NEGOZIO)?.banned_until;
  return !b || Date.parse(b) <= Date.now();
};

beforeEach(() => {
  delete process.env.N8N_ARCHIVIO_WEBHOOK_URL;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('R04-001 — un negozio con ordini pagati ancora aperti non si archivia', () => {
  it('ordine con la carta accettato per oggi: 409 col numero, niente archivio, il titolare entra ancora', async () => {
    const m = mondo([
      { delivery_status: 'ACCEPTED', payment_method: 'card', payment_status: 'PAID', payout_status: 'HELD', delivery_slot: 'Oggi · 13:00–16:30' },
      { delivery_status: 'DELIVERED', payment_method: 'card', payment_status: 'PAID', payout_status: 'TRANSFERRED' },
    ]);
    stato.admin = m.admin;
    const { status, corpo } = await archivia();
    expect(status).toBe(409);
    expect(corpo.error?.details?.ordiniAperti).toBe(1);
    expect(corpo.error?.message).toContain('chiudili o annullali, poi archivia');
    expect(m.tabelle().attivita_archiviate).toHaveLength(0);
    expect(entra(m), 'il titolare deve poter entrare a chiudere l ordine').toBe(true);
  });

  it('contrassegno nuovo, ordine senza stato di consegna, consegnato col bonifico ancora trattenuto: contano tutti', async () => {
    const m = mondo([
      { delivery_status: 'NEW', payment_method: 'cod', payment_status: 'PENDING', payout_status: null },
      { delivery_status: null, payment_method: 'card', payment_status: 'PARTIALLY_REFUNDED', payout_status: null },
      { delivery_status: 'DELIVERED', payment_method: 'card', payment_status: 'PAID', payout_status: 'HELD' },
      { delivery_status: 'DELIVERED', payment_method: 'cod', payment_status: 'PAID', payout_status: 'AWAITING_REMITTANCE' },
    ]);
    stato.admin = m.admin;
    const { status, corpo } = await archivia();
    expect(status).toBe(409);
    expect(corpo.error?.details?.ordiniAperti).toBe(4);
    expect(m.tabelle().attivita_archiviate).toHaveLength(0);
  });

  it('solo ordini chiusi (consegnati e pagati, annullati, carrelli mai pagati): si archivia come prima', async () => {
    const m = mondo([
      { delivery_status: 'DELIVERED', payment_method: 'card', payment_status: 'PAID', payout_status: 'TRANSFERRED' },
      { delivery_status: 'CANCELED', payment_method: 'card', payment_status: 'REFUNDED', payout_status: 'REFUNDED' },
      { delivery_status: 'CANCELED', payment_method: 'cod', payment_status: 'FAILED', payout_status: 'AWAITING_REMITTANCE' },
      { delivery_status: 'NEW', payment_method: 'card', payment_status: 'PENDING', payout_status: null },
    ]);
    stato.admin = m.admin;
    const { status } = await archivia();
    expect(status).toBe(200);
    expect(m.tabelle().attivita_archiviate).toHaveLength(1);
    expect(entra(m)).toBe(false);
  });

  it('se gli ordini non si leggono non si archivia: «non so» non vuol dire «nessuno»', async () => {
    const m = mondo([]);
    const guasto: Record<string, unknown> = {};
    for (const k of ['select', 'eq', 'in', 'is', 'limit', 'order']) guasto[k] = () => guasto;
    guasto.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'timeout' } }).then(ok);
    stato.admin = { ...m.admin, from: (t: string) => (t === 'orders' ? guasto : m.admin.from(t)) };
    const { status } = await archivia();
    expect(status).toBe(500);
    expect(m.tabelle().attivita_archiviate).toHaveLength(0);
    expect(entra(m)).toBe(true);
  });
});
