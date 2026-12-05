import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R15 — Un'email rifiutata da Resend e rimessa in coda non chiede agli amministratori di avvisare a mano.
 *
 * Con `rimandaA` il messaggio rifiutato entra in `email_queue` e il giro send-emails lo rimanda da solo.
 * L'avviso agli amministratori diceva lo stesso «Avvisa tu il destinatario»: l'esito di `sendEmail` non
 * diceva che il messaggio era in coda. Chi seguiva l'avviso scriveva al negozio, e poi la coda gli
 * mandava anche l'email: due avvisi dello stesso ordine.
 * Qui il vero `sendEmail` passa il suo esito al vero `avvisaSeLaPostaNonParte`; Resend, il database e
 * il canale degli avvisi sono finti.
 */

const stato = vi.hoisted(() => ({
  righe: [] as Array<Record<string, unknown>>,
  avvisi: [] as Array<{ titolo: string; testo: string }>,
}));

vi.mock('resend', () => ({
  Resend: class {
    emails = {
      // Un rifiuto certo e non passeggero: niente secondo tentativo, si rimette in coda.
      send: async () => ({ data: null, error: { name: 'validation_error', message: 'The domain is not verified' } }),
    };
  },
}));
vi.mock('@/lib/env', () => ({
  env: {
    resendKey: () => 'chiave-finta',
    resendFrom: () => 'MyCity <ordini@mycity.test>',
    resendReplyTo: () => undefined,
  },
}));
vi.mock('@/lib/email/unsubscribe', () => ({ linkDisiscrizione: () => 'https://mycity.test/stop' }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => ({
      insert: async (riga: Record<string, unknown>) => {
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

const nuovoOrdine = {
  to: 'forno@negozio.test',
  subject: 'Nuovo ordine #abcd1234',
  html: '<p>Hai un nuovo ordine</p>',
  text: 'Hai un nuovo ordine',
};

describe('R15 — rifiuto di Resend: l avviso agli amministratori dice se l email è in coda', () => {
  beforeEach(() => {
    vi.resetModules();
    stato.righe = [];
    stato.avvisi = [];
  });

  it('con rimandaA il messaggio entra in coda e l avviso dice «È in coda», non «Avvisa tu»', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    const { avvisaSeLaPostaNonParte } = await import('@/lib/stripe/webhook/posta-non-partita');
    const esito = await sendEmail({ ...nuovoOrdine, rimandaA: 'negozio-1' });
    await avvisaSeLaPostaNonParte('avviso al negozio', { orderId: 'a1b2c3d4-0000-0000-0000-000000000000' }, esito);

    expect(stato.righe).toHaveLength(1);
    expect(stato.righe[0]).toMatchObject({ tabella: 'email_queue', user_id: 'negozio-1', template: 'posta_rimandata' });
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0].testo).toContain('È in coda');
    expect(stato.avvisi[0].testo).not.toContain('Avvisa tu');
  });

  it('controprova: senza rimandaA niente coda, e l avviso chiede di avvisare il destinatario', async () => {
    const { sendEmail } = await import('@/lib/email/client');
    const { avvisaSeLaPostaNonParte } = await import('@/lib/stripe/webhook/posta-non-partita');
    const esito = await sendEmail(nuovoOrdine);
    await avvisaSeLaPostaNonParte('avviso al negozio', { orderId: 'a1b2c3d4-0000-0000-0000-000000000000' }, esito);

    expect(stato.righe).toHaveLength(0);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0].testo).toContain('Avvisa tu il destinatario.');
    expect(stato.avvisi[0].testo).not.toContain('È in coda');
  });
});
