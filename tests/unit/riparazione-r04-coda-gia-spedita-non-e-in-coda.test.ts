/**
 * R04-008 — Con la stessa chiave di idempotenza, se la riga in `email_queue` l'ha già spedita il giro
 * (`sent_at` pieno), `sendEmail` non dice «in coda» e non chiede un avviso a mano: il messaggio è partito.
 * Una riga ancora da spedire resta «in coda». Nessun invio vero: Resend e la coda sono finti.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stato = vi.hoisted(() => ({
  righe: [] as Array<{ id: string; sent_at: string | null }>,
  inserite: [] as Array<Record<string, unknown>>,
}));

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: async () => ({ data: null, error: { name: 'daily_quota_exceeded', message: 'quota finita' } }) };
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is']) q[m] = () => q;
      // Un finto che sa di `sent_at` solo se la lettura lo chiede: senza la colonna non si può distinguere.
      let colonne = '';
      q.select = (c: string) => { colonne = c; return q; };
      q.limit = async () => ({ data: stato.righe.map((r) => (colonne.includes('sent_at') ? r : { id: r.id })), error: null });
      q.insert = async (riga: Record<string, unknown>) => { stato.inserite.push(riga); return { error: null }; };
      return q;
    },
  }),
}));

const MESSAGGIO = {
  to: 'forno@negozio.test',
  subject: 'Rimborso #c3d4e5f6',
  html: '<p>Rimborso</p>',
  tipo: 'transazionale' as const,
  rimandaA: 'negozio-1',
  idempotencyKey: 'rimborso:c3d4e5f6',
};

async function invia() {
  const { sendEmail } = await import('@/lib/email/client');
  return sendEmail(MESSAGGIO);
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  stato.righe = [];
  stato.inserite = [];
  vi.stubEnv('RESEND_API_KEY', 're_prova');
  vi.stubEnv('RESEND_FROM', 'MyCity <ordini@mycity.example>');
});

describe('R04-008 la coda che ha già spedito non è «in coda»', () => {
  async function conAttesa() {
    const p = invia();
    await vi.advanceTimersByTimeAsync(1000);
    return p;
  }

  it('riga già spedita dal giro: né «inCoda», né richiesta di avvisare a mano, e nessuna riga nuova', async () => {
    stato.righe = [{ id: 'r1', sent_at: '2026-12-10T10:00:00Z' }];
    const esito = await conAttesa();
    expect(esito).not.toMatchObject({ inCoda: true });
    expect(esito.ok, 'il messaggio è partito dalla coda: non è un errore da segnalare').toBe(true);
    expect(stato.inserite).toHaveLength(0);
  });

  it('riga ancora da spedire: resta «in coda», e nessuna riga nuova', async () => {
    stato.righe = [{ id: 'r1', sent_at: null }];
    const esito = await conAttesa();
    expect(esito).toMatchObject({ ok: false, inCoda: true });
    expect(stato.inserite).toHaveLength(0);
  });

  it('nessuna riga: se ne scrive una e si dice «in coda»', async () => {
    const esito = await conAttesa();
    expect(esito).toMatchObject({ ok: false, inCoda: true });
    expect(stato.inserite).toHaveLength(1);
  });
});
