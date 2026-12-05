import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R15 — Con la posta spenta, lo stesso avviso mandato due volte entra in coda una volta sola.
 *
 * Il rimborso al cliente parte con una chiave di idempotenza (`rimborso-emesso:<ordine>:<rimborso>`): se
 * il rimborso si interrompe e riprende, il secondo invio porta la stessa chiave, e Resend non lo rispedisce.
 * Con la posta spenta il messaggio va in `email_queue`, e la riga perdeva la chiave: ogni invio scriveva
 * la sua riga, il giro send-emails le spediva tutte (una chiave per riga) e il cliente riceveva due email
 * dello stesso rimborso.
 * Qui si chiama il vero `sendEmail` due volte; Resend e il database sono finti (una coda in memoria).
 */

type Riga = { id: string; user_id: string; template: string; cancelled_at: string | null; metadata: Record<string, unknown> };

const stato = vi.hoisted(() => ({
  coda: [] as Riga[],
  chiamateResend: 0,
}));

vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async () => {
        stato.chiamateResend++;
        return { data: { id: 'em_1' }, error: null };
      },
    };
  },
}));
vi.mock('@/lib/env', () => ({
  env: {
    resendKey: () => 'chiave-finta',
    // La posta è spenta: manca il mittente.
    resendFrom: () => undefined,
    resendReplyTo: () => undefined,
  },
}));
vi.mock('@/lib/email/unsubscribe', () => ({ linkDisiscrizione: () => 'https://mycity.test/stop' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => 'scritto') }));

/** Una lettura di email_queue con i filtri di PostgREST che servono qui (`eq`, anche su metadata->>, e `is`). */
function lettura() {
  const filtri: Array<(r: Riga) => boolean> = [];
  const q = {
    select: () => q,
    eq: (colonna: string, valore: unknown) => {
      filtri.push((r) =>
        colonna.startsWith('metadata->>')
          ? r.metadata[colonna.slice('metadata->>'.length)] === valore
          : (r as unknown as Record<string, unknown>)[colonna] === valore);
      return q;
    },
    is: (colonna: string, valore: unknown) => {
      filtri.push((r) => (r as unknown as Record<string, unknown>)[colonna] === valore);
      return q;
    },
    limit: async (n: number) => ({ data: stato.coda.filter((r) => filtri.every((f) => f(r))).slice(0, n).map((r) => ({ id: r.id })), error: null }),
  };
  return q;
}

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => lettura(),
      insert: async (riga: Omit<Riga, 'id' | 'cancelled_at'>) => {
        stato.coda.push({ id: `riga-${stato.coda.length + 1}`, cancelled_at: null, ...riga });
        return { error: null };
      },
    }),
  }),
}));

const rimborso = {
  to: 'anna@cliente.test',
  subject: 'Rimborso emesso per l ordine #a1b2c3d4',
  html: '<p>Ti abbiamo rimborsato 11,50 €</p>',
  text: 'Ti abbiamo rimborsato 11,50 €',
  rimandaA: 'cliente-1',
};
const CHIAVE = 'rimborso-emesso:a1b2c3d4-0000-4000-8000-000000000000:re_1';

describe('R15 — posta spenta: lo stesso avviso con la stessa chiave entra in coda una volta', () => {
  beforeEach(() => {
    vi.resetModules();
    stato.coda = [];
    stato.chiamateResend = 0;
    process.env.VERCEL_ENV = 'production';
  });

  it('due invii con la stessa chiave: una riga sola in email_queue, con la chiave', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail({ ...rimborso, idempotencyKey: CHIAVE });
    await sendEmail({ ...rimborso, idempotencyKey: CHIAVE });
    expect(stato.chiamateResend).toBe(0);
    expect(stato.coda).toHaveLength(1);
    expect(stato.coda[0]).toMatchObject({ user_id: 'cliente-1', template: 'posta_rimandata' });
    expect(stato.coda[0].metadata.idempotencyKey).toBe(CHIAVE);
  });

  it('una riga di prima annullata (scaduta) non ferma il nuovo invio', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail({ ...rimborso, idempotencyKey: CHIAVE });
    stato.coda[0].cancelled_at = '2026-12-01T00:00:00.000Z';
    await sendEmail({ ...rimborso, idempotencyKey: CHIAVE });
    expect(stato.coda.filter((r) => r.cancelled_at === null)).toHaveLength(1);
  });

  it('controprova: chiavi diverse, o nessuna chiave, sono messaggi diversi e restano due righe', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail({ ...rimborso, idempotencyKey: CHIAVE });
    await sendEmail({ ...rimborso, idempotencyKey: `${CHIAVE}-altro` });
    expect(stato.coda).toHaveLength(2);
    stato.coda = [];
    await sendEmail(rimborso);
    await sendEmail(rimborso);
    expect(stato.coda).toHaveLength(2);
  });
});
