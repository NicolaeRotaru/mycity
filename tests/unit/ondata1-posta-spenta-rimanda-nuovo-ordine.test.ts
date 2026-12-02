import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Ondata 1 — Se l'email «Nuovo ordine» al negozio non parte perché la posta è spenta, qualcuno la rimanda.
 *
 * Con RESEND_API_KEY o RESEND_FROM mancanti `sendEmail` esce con `skipped` senza chiamare Resend.
 * `rimandaA` metteva in coda solo i rifiuti di Resend: il «Nuovo ordine» nato con la posta spenta
 * restava perso anche dopo aver rimesso la variabile su Vercel. Adesso, sul sito vero, il messaggio
 * di servizio entra in `email_queue` (il giro send-emails lo tiene in attesa finché la posta torna).
 * Nessun invio vero: Resend e il database sono finti.
 */

const stato = vi.hoisted(() => ({
  chiave: 'chiave-finta' as string | undefined,
  mittente: 'MyCity <ordini@mycity.test>' as string | undefined,
  inCoda: [] as Array<Record<string, unknown>>,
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
    resendKey: () => stato.chiave,
    resendFrom: () => stato.mittente,
    resendReplyTo: () => undefined,
  },
}));
vi.mock('@/lib/email/unsubscribe', () => ({ linkDisiscrizione: () => 'https://mycity.test/stop' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => ({
      insert: async (riga: Record<string, unknown>) => {
        stato.inCoda.push({ tabella, ...riga });
        return { error: null };
      },
    }),
  }),
}));

const nuovoOrdine = {
  to: 'forno@negozio.test',
  subject: 'Nuovo ordine #abcd1234',
  html: '<p>Hai un nuovo ordine</p>',
  text: 'Hai un nuovo ordine',
  rimandaA: 'negozio-1',
};

describe('ondata 1 — posta spenta: il «Nuovo ordine» al negozio va in coda', () => {
  const ambientePrima = process.env.VERCEL_ENV;

  beforeEach(() => {
    // Il client di Resend resta in memoria nel modulo: ogni prova riparte da un modulo nuovo.
    vi.resetModules();
    stato.chiave = 'chiave-finta';
    stato.mittente = 'MyCity <ordini@mycity.test>';
    stato.inCoda = [];
    stato.chiamateResend = 0;
    process.env.VERCEL_ENV = 'production';
  });
  afterEach(() => {
    if (ambientePrima === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = ambientePrima;
  });

  it('senza RESEND_FROM il messaggio entra in email_queue per il negozio, senza chiamare Resend', async () => {
    stato.mittente = undefined;
    const { sendEmail } = await import('@/lib/email/client');
    const esito = await sendEmail(nuovoOrdine);
    expect(esito).toMatchObject({ ok: false, skipped: true });
    expect(stato.chiamateResend).toBe(0);
    expect(stato.inCoda).toHaveLength(1);
    expect(stato.inCoda[0]).toMatchObject({ tabella: 'email_queue', user_id: 'negozio-1', template: 'posta_rimandata' });
    expect((stato.inCoda[0].metadata as Record<string, unknown>).subject).toBe('Nuovo ordine #abcd1234');
    expect((stato.inCoda[0].metadata as Record<string, unknown>).html).toBe('<p>Hai un nuovo ordine</p>');
  });

  it('senza RESEND_API_KEY il messaggio entra in email_queue per il negozio', async () => {
    stato.chiave = undefined;
    const { sendEmail } = await import('@/lib/email/client');
    const esito = await sendEmail(nuovoOrdine);
    expect(esito).toMatchObject({ ok: false, skipped: true });
    expect(stato.inCoda).toHaveLength(1);
    expect(stato.inCoda[0]).toMatchObject({ user_id: 'negozio-1', template: 'posta_rimandata' });
  });

  it('in anteprima la posta spenta non mette niente in coda', async () => {
    process.env.VERCEL_ENV = 'preview';
    stato.mittente = undefined;
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail(nuovoOrdine);
    expect(stato.inCoda).toHaveLength(0);
  });

  it('una promozione o un messaggio senza account non vanno in coda', async () => {
    stato.mittente = undefined;
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail({ ...nuovoOrdine, tipo: 'marketing' });
    await sendEmail({ ...nuovoOrdine, rimandaA: null });
    expect(stato.inCoda).toHaveLength(0);
  });
});
