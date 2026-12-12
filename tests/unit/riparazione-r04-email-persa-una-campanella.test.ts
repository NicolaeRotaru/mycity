import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R04 — QUANDO LA CODA DELLA POSTA RIFIUTA L'EMAIL, UNA CAMPANELLA SOLA PER L'EMAIL PERSA.
 *
 * Sulle strade del webhook di Stripe l'esito di `sendEmail` passa da `avvisaSeLaPostaNonParte`
 * (lib/stripe/webhook/posta-non-partita.ts). Se Resend rifiuta (o la posta è spenta) e anche la
 * scrittura in email_queue cade, al vecchio «Email non partita… avvisa tu il destinatario» si
 * sommava il nuovo «Email persa: la coda della posta non l'ha presa», che non aveva una chiave: a
 * ogni ripetizione del webhook un avviso in più per ogni amministratore.
 *
 * Qui la strada è quella del webhook dei rimborsi: il vero `sendEmail`, il vero
 * `avvisaSeLaPostaNonParte` e il vero `notifyAdmins` (comune.ts), con la stessa unicità della
 * tabella notifications (l'id dell'avviso con chiave). Finti solo Resend e il database.
 */

const stato = vi.hoisted(() => ({
  avvisi: [] as Array<{ id?: string; user_id: string; title: string; body: string }>,
  admins: [{ id: 'admin-1' }, { id: 'admin-2' }],
  chiamateResend: 0,
}));

vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async () => {
        stato.chiamateResend++;
        return { data: null, error: { name: 'validation_error', message: 'The domain is not verified' } };
      },
    };
  },
}));
vi.mock('@/lib/email/unsubscribe', () => ({ linkDisiscrizione: () => 'https://mycity.test/stop' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => {
  const tavola = (nome: string) => {
    const c: Record<string, unknown> = {
      select: () => c,
      eq: () => c,
      is: () => c,
      limit: () => c,
      then: (ok: (r: unknown) => unknown) =>
        Promise.resolve(nome === 'profiles' ? { data: stato.admins, error: null } : { data: [], error: null }).then(ok),
      insert: async (righe: unknown) => {
        if (nome === 'email_queue') return { error: { message: 'connection terminated unexpectedly' } };
        if (nome !== 'notifications') return { error: null };
        const nuove = ([] as Array<{ id?: string; user_id: string; title: string; body: string }>).concat(righe as never);
        // Come la chiave primaria di notifications: lo stesso id una volta sola, e l'inserimento è tutto o niente.
        if (nuove.some((n) => n.id && stato.avvisi.some((a) => a.id === n.id))) {
          return { error: { code: '23505', message: 'duplicate key value violates unique constraint "notifications_pkey"' } };
        }
        stato.avvisi.push(...nuove);
        return { error: null };
      },
    };
    return c;
  };
  return { getAdminSupabase: () => ({ from: tavola }) };
});

/** Lo stesso invio del webhook dei rimborsi (lib/stripe/webhook/rimborsi.ts): senza chiave, con `rimandaA`. */
async function giroDelWebhook(ordine: string) {
  // Il client della posta tiene Resend in memoria: ogni prova lo ricarica (vi.resetModules qui sotto).
  const { sendEmail } = await import('@/lib/email/client');
  const { avvisaSeLaPostaNonParte } = await import('@/lib/stripe/webhook/posta-non-partita');
  await avvisaSeLaPostaNonParte('email di rimborso al cliente', { orderId: ordine },
    await sendEmail({
      to: 'anna@cliente.test',
      subject: `Rimborso emesso per l ordine #${ordine.slice(0, 8)}`,
      html: `<p>Ti abbiamo rimborsato 11,50 € per l ordine ${ordine}</p>`,
      text: `Ti abbiamo rimborsato 11,50 € per l ordine ${ordine}`,
      rimandaA: 'cliente-1',
    }));
}

const ORDINE = 'a1b2c3d4-1111-4111-8111-111111111111';
const ALTRO = 'e5f6a7b8-2222-4222-8222-222222222222';
const perAdmin = (id: string) => stato.avvisi.filter((a) => a.user_id === id);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T15:00:00Z'));
  stato.avvisi = [];
  stato.chiamateResend = 0;
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'MyCity <ordini@mycity.test>');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('R04 · email persa sulla strada del webhook: una campanella sola', () => {
  it('Resend rifiuta e la coda non prende la riga: un avviso per amministratore, non due', async () => {
    await giroDelWebhook(ORDINE);
    expect(stato.chiamateResend, 'Resend non è stato chiamato: la prova girerebbe a vuoto').toBeGreaterThan(0);
    for (const a of stato.admins) {
      expect(perAdmin(a.id).map((n) => n.title), `${a.id} riceve più avvisi per la stessa email persa`).toHaveLength(1);
    }
    expect(stato.avvisi[0].body).toMatch(/Avvisa tu il destinatario/);
  });

  it('Stripe ripete il webhook due volte: nessun avviso in più', async () => {
    await giroDelWebhook(ORDINE);
    await giroDelWebhook(ORDINE);
    await giroDelWebhook(ORDINE);
    for (const a of stato.admins) expect(perAdmin(a.id), JSON.stringify(perAdmin(a.id))).toHaveLength(1);
  });

  it('posta spenta e coda rotta: un avviso per amministratore anche sulle ripetizioni', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    await giroDelWebhook(ORDINE);
    await giroDelWebhook(ORDINE);
    expect(stato.chiamateResend).toBe(0);
    for (const a of stato.admins) expect(perAdmin(a.id), JSON.stringify(perAdmin(a.id))).toHaveLength(1);
  });

  it('la stessa email persa in due giorni diversi avvisa due volte (e una sola volta per giorno)', async () => {
    await giroDelWebhook(ORDINE);
    vi.setSystemTime(new Date('2026-12-10T23:59:00Z'));
    await giroDelWebhook(ORDINE);
    for (const a of stato.admins) expect(perAdmin(a.id), 'stesso giorno: un avviso solo').toHaveLength(1);
    vi.setSystemTime(new Date('2027-01-10T09:00:00Z'));
    await giroDelWebhook(ORDINE);
    await giroDelWebhook(ORDINE);
    for (const a of stato.admins) {
      expect(perAdmin(a.id), `${a.id}: la perdita di un altro giorno è stata scartata come doppione`).toHaveLength(2);
    }
  });

  it('controprova: due email perse diverse fanno due avvisi', async () => {
    await giroDelWebhook(ORDINE);
    await giroDelWebhook(ALTRO);
    for (const a of stato.admins) expect(perAdmin(a.id)).toHaveLength(2);
  });
});
