import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R15 — Con la posta spenta, la campanella dice «È in coda» solo se la riga in email_queue c'è davvero.
 *
 * Sul sito vero, con RESEND_FROM (o RESEND_API_KEY) mancante, `sendEmail` prova a mettere il messaggio
 * di servizio in `email_queue`. Se quella scrittura cade (un intoppo del database), il messaggio non è in
 * coda: la campanella diceva lo stesso «È in coda: parte da sola appena la posta torna», e nessuno
 * avvisava il negozio del nuovo ordine.
 * Qui il vero `sendEmail` passa per il vero `segnaLaCodaSeLaPostaESpenta` e il vero
 * `avvisaSeLaPostaNonParte`, come fa il webhook della carta; Resend, il database e il canale degli avvisi
 * sono finti.
 */

const stato = vi.hoisted(() => ({
  codaRotta: false,
  righe: [] as Array<Record<string, unknown>>,
  avvisi: [] as Array<{ titolo: string; testo: string }>,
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

const ORDINE = 'a1b2c3d4-0000-4000-8000-000000000000';
const nuovoOrdine = {
  to: 'forno@negozio.test',
  subject: 'Nuovo ordine #a1b2c3d4',
  html: '<p>Hai un nuovo ordine</p>',
  text: 'Hai un nuovo ordine',
  rimandaA: 'negozio-1',
};

async function mandaComeIlWebhook(): Promise<string[]> {
  const { sendEmail } = await import('@/lib/email/client');
  const { avvisaSeLaPostaNonParte, segnaLaCodaSeLaPostaESpenta } = await import('@/lib/stripe/webhook/posta-non-partita');
  const esito = segnaLaCodaSeLaPostaESpenta(await sendEmail(nuovoOrdine), nuovoOrdine.rimandaA);
  await avvisaSeLaPostaNonParte('avviso al negozio', { orderId: ORDINE, sellerId: 'negozio-1' }, esito);
  expect(stato.chiamateResend).toBe(0);
  return stato.avvisi.filter((a) => a.titolo.includes('la posta del sito è spenta')).map((a) => a.testo);
}

describe('R15 — posta spenta: «È in coda» solo se la scrittura in email_queue è riuscita', () => {
  beforeEach(() => {
    vi.resetModules();
    stato.codaRotta = false;
    stato.righe = [];
    stato.avvisi = [];
    stato.chiamateResend = 0;
    process.env.VERCEL_ENV = 'production';
  });

  it('la scrittura in email_queue cade: la campanella non dice «È in coda» e chiede di avvisare a mano', async () => {
    stato.codaRotta = true;
    const campanelle = await mandaComeIlWebhook();
    expect(stato.righe).toHaveLength(0);
    expect(campanelle).toHaveLength(1);
    expect(campanelle[0]).not.toContain('È in coda');
    expect(campanelle[0]).toContain('non può andare in coda');
    expect(campanelle[0]).toContain('Avvisa tu');
  });

  it('controprova: la riga entra in email_queue e la campanella dice «È in coda»', async () => {
    const campanelle = await mandaComeIlWebhook();
    expect(stato.righe).toHaveLength(1);
    expect(stato.righe[0]).toMatchObject({ tabella: 'email_queue', user_id: 'negozio-1', template: 'posta_rimandata' });
    expect(campanelle).toHaveLength(1);
    expect(campanelle[0]).toContain('È in coda');
    expect(campanelle[0]).not.toContain('Avvisa tu');
  });
});
