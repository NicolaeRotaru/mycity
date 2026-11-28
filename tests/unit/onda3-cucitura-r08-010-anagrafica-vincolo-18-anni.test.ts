import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ETA_NON_SUFFICIENTE } from '@/lib/errors';

/**
 * 28/11/2026 (onda3, cucitura B) — R08-010: SE IL DATABASE RIFIUTA I 18 ANNI, LA ROTTA LO DICE.
 *
 * R08 ha fatto contare il vincolo `profiles_maggiore_eta` col giorno di Piacenza, come il modulo e la
 * rotta: nel giorno del diciottesimo, fra mezzanotte e l'una, non dicono più cose diverse. Restava la
 * rotta dell'anagrafica del fattorino: se il database diceva di no lo stesso (23514 sul vincolo), la
 * persona leggeva «Non è stato possibile salvare i dati» con un 500, senza sapere cosa correggere.
 * Ora risponde 400 con la frase del vincolo, la stessa di lib/errors.ts (ETA_NON_SUFFICIENTE).
 * Un altro 23514, o un altro errore, resta un guasto (500): non si traveste da «età».
 */

const stato = vi.hoisted(() => ({
  erroreScrittura: null as { code: string; message: string; details?: string } | null,
  scritture: 0,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'fattorino-1', email: 'f@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async () => 'scritto' }));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      let scrive = false;
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.or = () => c;
      c.maybeSingle = async () => ({
        data: { role: 'rider', approval_status: 'pending', full_name: 'Mario Rossi', legal_first_name: null, legal_last_name: null, legal_fiscal_code: null, legal_birth_date: null },
        error: null,
      });
      c.update = () => { scrive = true; stato.scritture += 1; return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void) =>
        ok(scrive
          ? stato.erroreScrittura
            ? { data: null, error: stato.erroreScrittura }
            : { data: [{ id: 'fattorino-1' }], error: null }
          : { data: null, error: null });
      return c;
    },
  }),
}));

const { PATCH } = await import('@/app/api/rider/anagrafica/route');

const chiama = async () => {
  const r = await (PATCH as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/rider/anagrafica', {
      method: 'PATCH',
      body: JSON.stringify({ legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'RSSMRA90A01G535X', legalBirthDate: '1990-01-01' }),
    }),
  );
  return { status: r.status, corpo: (await r.json()) as { error?: { message?: string } } };
};

beforeEach(() => {
  stato.erroreScrittura = null;
  stato.scritture = 0;
});

describe('onda3 cucitura R08-010 · la rotta dell’anagrafica e il vincolo dei 18 anni', () => {
  it('il 23514 di profiles_maggiore_eta risponde 400 con la frase del vincolo, non un 500 generico', async () => {
    stato.erroreScrittura = {
      code: '23514',
      message: 'new row for relation "profiles" violates check constraint "profiles_maggiore_eta"',
    };
    const r = await chiama();
    expect(stato.scritture).toBe(1);
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toBe(ETA_NON_SUFFICIENTE);
  });

  it('il nome del vincolo può arrivare nei dettagli: vale lo stesso', async () => {
    stato.erroreScrittura = { code: '23514', message: 'check constraint violated', details: 'Failing row … profiles_maggiore_eta' };
    const r = await chiama();
    expect(r.status).toBe(400);
    expect(r.corpo.error?.message).toBe(ETA_NON_SUFFICIENTE);
  });

  it('un altro vincolo o un altro errore resta un guasto, non diventa «età»', async () => {
    stato.erroreScrittura = { code: '23514', message: 'violates check constraint "profiles_altro_vincolo"' };
    const altro = await chiama();
    expect(altro.status).toBe(500);
    expect(altro.corpo.error?.message).not.toBe(ETA_NON_SUFFICIENTE);

    stato.erroreScrittura = { code: '57014', message: 'canceling statement due to statement timeout profiles_maggiore_eta' };
    const guasto = await chiama();
    expect(guasto.status).toBe(500);
  });
});
