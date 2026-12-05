import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R15 — Se la coda della posta non accetta la riga, un amministratore lo sa.
 *
 * Un messaggio di servizio che non parte (Resend lo rifiuta, o la posta è spenta) entra in `email_queue`
 * con `rimandaA`. Se anche quella scrittura cade, il messaggio è perso: lo diceva solo una riga nel log.
 * Chi spedisce da un rimborso o da un reso guarda solo `ok: false` e non avvisa nessuno.
 * Qui si chiama solo il vero `sendEmail`, come fanno quei chiamanti; Resend, il database e il canale
 * degli avvisi sono finti. L'avviso va nella campanella del pannello, non per email: niente giro
 * posta → coda → posta.
 */

const stato = vi.hoisted(() => ({
  mittente: 'MyCity <ordini@mycity.test>' as string | undefined,
  codaRotta: true,
  righe: [] as Array<Record<string, unknown>>,
  avvisi: [] as Array<{ titolo: string; testo: string }>,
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
vi.mock('@/lib/env', () => ({
  env: {
    resendKey: () => 'chiave-finta',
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
        if (stato.codaRotta) return { error: { message: 'connection terminated unexpectedly' } };
        stato.righe.push({ tabella, ...riga });
        return { error: null };
      },
    }),
  }),
}));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, testo: string) => {
    stato.avvisi.push({ titolo, testo });
    return 'scritto';
  }),
}));

const rimborso = {
  to: 'anna@cliente.test',
  subject: 'Rimborso emesso per l ordine #a1b2c3d4',
  html: '<p>Ti abbiamo rimborsato 11,50 €</p>',
  text: 'Ti abbiamo rimborsato 11,50 €',
  rimandaA: 'cliente-1',
};

describe('R15 — la coda della posta rifiuta la riga: parte un avviso agli amministratori', () => {
  beforeEach(() => {
    vi.resetModules();
    stato.mittente = 'MyCity <ordini@mycity.test>';
    stato.codaRotta = true;
    stato.righe = [];
    stato.avvisi = [];
    stato.chiamateResend = 0;
    process.env.VERCEL_ENV = 'production';
  });

  it('Resend rifiuta e la coda non prende la riga: un avviso dice quale email è persa', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    const esito = await sendEmail(rimborso);
    expect(esito.ok).toBe(false);
    expect(stato.righe).toHaveLength(0);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0].testo).toContain('Rimborso emesso per l ordine #a1b2c3d4');
    expect(stato.avvisi[0].testo).toContain('connection terminated unexpectedly');
    expect(stato.avvisi[0].testo).toContain('Avvisa tu il destinatario');
  });

  it('posta spenta e la coda non prende la riga: lo stesso avviso, senza chiamare Resend', async () => {
    stato.mittente = undefined;
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail(rimborso);
    expect(stato.chiamateResend).toBe(0);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0].testo).toContain('Rimborso emesso per l ordine #a1b2c3d4');
    expect(stato.avvisi[0].testo).toContain('posta spenta');
  });

  it('controprova: la coda prende la riga, nessun avviso', async () => {
    stato.codaRotta = false;
    const { sendEmail } = await import('@/lib/email/client');
    await sendEmail(rimborso);
    expect(stato.righe).toHaveLength(1);
    expect(stato.avvisi).toHaveLength(0);
  });
});
