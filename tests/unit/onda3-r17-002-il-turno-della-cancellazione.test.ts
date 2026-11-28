/**
 * onda3 R17-002 — CHI ANNULLA LA CANCELLAZIONE MENTRE GIRA LA NOTTE NON VIENE CANCELLATO LO STESSO.
 *
 * Il giro notturno leggeva la lista una volta e rileggeva la richiesta solo PRIMA di cancellaAccount:
 * un annullo arrivato mentre cancellaAccount lavorava rispondeva «Richiesta annullata.» e l'account
 * spariva lo stesso. Adesso il giro prende il turno dell'account (una scrittura condizionata su
 * `deletion_processing_at`, lib/account/turno-della-cancellazione.ts) prima dei passi irreversibili;
 * finché il turno è suo il database non lascia azzerare la richiesta (il guardiano della migrazione
 * 999zd, provato in tests/sql/rls/onda3-r17-il-turno-della-cancellazione.test.sql: qui lo fa
 * il finto) e la rotta di annullo risponde 409. Se la cancellazione non va a termine il turno si lascia.
 *
 * Le rotte vere (il giro e l'annullo), il database finto in memoria; cancellaAccount è finta e dentro
 * di lei la persona preme «Annulla».
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoGiroNotturno } from './aiuti/finto-giro-notturno';

type Esito = { ok: boolean; motivo?: string; errore?: string; fileRimossi: number; erroriFile: string[] };

const mondo = vi.hoisted(() => ({
  admin: null as unknown,
  /** Chi è entrato, per la rotta di annullo. */
  chi: '',
  /** Cosa fa la persona mentre cancellaAccount lavora un account (per id). */
  durante: {} as Record<string, () => Promise<void>>,
  esiti: {} as Record<string, Esito>,
  /** Il turno sul profilo quando cancellaAccount è partita, per id. */
  turnoAllaPartenza: {} as Record<string, unknown>,
  /** Il guardiano del database: senza la migrazione non c'è. */
  conLaMigrazione: true,
  /** La scrittura del turno cade con un errore qualunque (il database giù). */
  turnoRotto: false,
}));

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => mondo.admin, getCurrentUser: async () => null }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/stripe/client', () => ({
  isStripeConfigured: () => false,
  getStripe: () => {
    throw new Error('Stripe vero: mai nelle prove');
  },
}));
vi.mock('@/lib/api/middleware', async (originale) => {
  const vero = await originale<typeof import('@/lib/api/middleware')>();
  const entrato = (h: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    h({ user: { id: mondo.chi, email: `${mondo.chi}@esempio.it` }, profile: { id: mondo.chi, role: 'buyer', is_approved: false }, req, params: {} });
  return {
    ...vero,
    withAuth: (h: (c: Record<string, unknown>) => unknown) => entrato(h),
    withAuthRateLimit: (_o: unknown, h: (c: Record<string, unknown>) => unknown) => entrato(h),
  };
});
vi.mock('@/lib/account/cancellazione', async (originale) => {
  const vero = await originale<typeof import('@/lib/account/cancellazione')>();
  return {
    ...vero,
    cancellaAccount: vi.fn(async (_admin: unknown, userId: string) => {
      const db = (mondo.admin as { _db: Record<string, Array<Record<string, unknown>>> })._db;
      mondo.turnoAllaPartenza[userId] = db.profiles.find((p) => p.id === userId)?.deletion_processing_at ?? null;
      await mondo.durante[userId]?.();
      return mondo.esiti[userId] ?? { ok: true, fileRimossi: 0, erroriFile: [] };
    }),
  };
});

import { POST as notte } from '@/app/api/cron/process-deletions/route';
import { DELETE as annulla } from '@/app/api/account/delete/route';
import { cancellaAccount } from '@/lib/account/cancellazione';

// Un istante solo per tutta la prova: la richiesta nel profilo e quella che restituisce il giro devono
// essere la stessa data, come in produzione (la funzione del database rende proprio deletion_requested_at).
// Con due Date.now() sotto carico cadevano in due millisecondi diversi e il turno (R17-002) le leggeva
// come una richiesta annullata e rifatta.
const ORA_DELLA_PROVA = Date.now();
const giorniFa = (g: number) => new Date(ORA_DELLA_PROVA - g * 86_400_000).toISOString();
const ANNA = 'a1700000-0000-4000-8000-00000000000a';
const BRUNO = 'b1700000-0000-4000-8000-00000000000b';
const QUINDICI_MINUTI = 15 * 60_000;

/** Il database finto, col guardiano dell'annullo della migrazione 999zd. */
function laNotte(lista: Array<{ user_id: string; deleted_at: string }>, profili: Array<Record<string, unknown>>) {
  const giro = fintoGiroNotturno({
    tabelle: {
      profiles: [{ id: 'admin-1', role: 'admin' }, ...profili],
      notifications: [],
      audit_logs: [],
      cron_heartbeats: [],
      cod_reconciliations: [],
    },
    rpc: { process_expired_deletions: { data: lista, error: null } },
  });
  const base = giro.admin;
  const rifiuto = (error: { code: string; message: string }) => {
    const c: Record<string, unknown> = {
      then: (risolvi: (v: unknown) => unknown) => Promise.resolve({ data: null, error }).then(risolvi),
    };
    for (const f of ['eq', 'is', 'not', 'or', 'lt', 'select']) c[f] = () => c;
    return c;
  };
  mondo.admin = {
    ...base,
    _db: giro.db,
    from(tabella: string) {
      const q = base.from(tabella) as unknown as Record<string, (...a: unknown[]) => unknown>;
      if (tabella !== 'profiles') return q;
      const veraUpdate = q.update.bind(q);
      q.update = (valori: unknown) => {
        const v = valori as Record<string, unknown>;
        if ('deletion_processing_at' in v && !mondo.conLaMigrazione) {
          return rifiuto({ code: 'PGRST204', message: "Could not find the 'deletion_processing_at' column of 'profiles' in the schema cache" });
        }
        if ('deletion_processing_at' in v && mondo.turnoRotto) {
          return rifiuto({ code: '57014', message: 'canceling statement due to statement timeout' });
        }
        // Il guardiano: la richiesta non si azzera finché il turno è vivo (55006).
        if (mondo.conLaMigrazione && 'deletion_requested_at' in v && v.deletion_requested_at === null) {
          const riga = giro.db.profiles.find((p) => p.id === mondo.chi);
          const turno = riga?.deletion_processing_at ? Date.parse(String(riga.deletion_processing_at)) : NaN;
          if (riga?.deletion_requested_at && Number.isFinite(turno) && turno > Date.now() - QUINDICI_MINUTI) {
            return rifiuto({ code: '55006', message: 'profiles: cancellazione in corso, la richiesta non si annulla adesso' });
          }
        }
        return veraUpdate(valori);
      };
      return q;
    },
  };
  return giro;
}

const unGiro = () =>
  notte(new Request('http://localhost/api/cron/process-deletions?a_mano=1&cancella=1', {
    method: 'POST',
    headers: { authorization: 'Bearer segreto-dei-lavori' },
  }) as never);

/** La persona preme «Annulla» nelle impostazioni. */
async function premeAnnulla(chi: string) {
  mondo.chi = chi;
  const r = await annulla(new Request('http://localhost/api/account/delete', { method: 'DELETE' }) as never, {
    params: Promise.resolve({}),
  } as never);
  return { status: r.status, corpo: (await r.json()) as { message?: string; error?: { message?: string } } };
}

beforeEach(() => {
  vi.mocked(cancellaAccount).mockClear();
  mondo.durante = {};
  mondo.esiti = {};
  mondo.turnoAllaPartenza = {};
  mondo.conLaMigrazione = true;
  mondo.turnoRotto = false;
  process.env.CRON_SECRET = 'segreto-dei-lavori';
});

describe('onda3 R17-002 · il turno della cancellazione', () => {
  it('Anna preme «Annulla» mentre la notte la sta cancellando: non legge «annullata», legge che è in corso', async () => {
    const chiesta = giorniFa(8);
    const giro = laNotte([{ user_id: ANNA, deleted_at: chiesta }], [{ id: ANNA, role: 'buyer', deletion_requested_at: chiesta }]);
    let risposta: Awaited<ReturnType<typeof premeAnnulla>> | null = null;
    mondo.durante[ANNA] = async () => {
      risposta = await premeAnnulla(ANNA);
    };

    const r = await unGiro();

    expect(vi.mocked(cancellaAccount)).toHaveBeenCalledTimes(1);
    expect(mondo.turnoAllaPartenza[ANNA], 'la notte ha cominciato a cancellare senza prendere il turno').toBeTruthy();
    expect(risposta!.status, '«Richiesta annullata.» per un account che stava sparendo').toBe(409);
    expect(risposta!.corpo.error?.message).toContain('in corso');
    expect(risposta!.corpo.message ?? '').not.toContain('Richiesta annullata');
    // La richiesta è rimasta: la cancellazione è andata a termine per davvero, e la notte è verde.
    expect(giro.db.profiles.find((p) => p.id === ANNA)?.deletion_requested_at).toBe(chiesta);
    expect(r.status).toBe(200);
  });

  it('chi ha annullato prima che la notte arrivasse a lui non viene preso', async () => {
    const chiesta = giorniFa(9);
    laNotte(
      [{ user_id: BRUNO, deleted_at: chiesta }, { user_id: ANNA, deleted_at: chiesta }],
      [
        { id: BRUNO, role: 'buyer', deletion_requested_at: chiesta },
        { id: ANNA, role: 'buyer', deletion_requested_at: chiesta },
      ],
    );
    // Anna annulla mentre la notte lavora Bruno, prima di lei: nessun turno suo, l'annullo passa.
    let risposta: Awaited<ReturnType<typeof premeAnnulla>> | null = null;
    mondo.durante[BRUNO] = async () => {
      risposta = await premeAnnulla(ANNA);
    };

    const corpo = (await (await unGiro()).json()) as { processed?: number; annullateNelFrattempo?: number };

    expect(risposta!.status).toBe(200);
    expect(vi.mocked(cancellaAccount).mock.calls.map((c) => c[1])).toEqual([BRUNO]);
    expect(corpo.annullateNelFrattempo).toBe(1);
    expect(corpo.processed).toBe(1);
  });

  it('annullata e rifatta: sul profilo non c’è più la richiesta letta nella lista, l’account si salta', async () => {
    laNotte(
      [{ user_id: ANNA, deleted_at: giorniFa(8) }],
      // Ha annullato e chiesto di nuovo un attimo fa: i suoi 7 giorni ripartono da oggi.
      [{ id: ANNA, role: 'buyer', deletion_requested_at: giorniFa(0) }],
    );

    const corpo = (await (await unGiro()).json()) as { annullateNelFrattempo?: number };

    expect(vi.mocked(cancellaAccount), 'cancellata con la richiesta di oggi, senza i suoi 7 giorni').not.toHaveBeenCalled();
    expect(corpo.annullateNelFrattempo).toBe(1);
  });

  it('la cancellazione non va a termine: il turno si lascia, e Anna può annullare', async () => {
    const chiesta = giorniFa(8);
    const giro = laNotte([{ user_id: ANNA, deleted_at: chiesta }], [{ id: ANNA, role: 'buyer', deletion_requested_at: chiesta }]);
    mondo.esiti[ANNA] = { ok: false, motivo: 'cassa_da_versare', errore: 'contanti da versare', fileRimossi: 0, erroriFile: [] };

    await unGiro();

    expect(mondo.turnoAllaPartenza[ANNA], 'la notte ha cominciato a cancellare senza prendere il turno').toBeTruthy();
    expect(giro.db.profiles.find((p) => p.id === ANNA)?.deletion_processing_at ?? null).toBeNull();
    const risposta = await premeAnnulla(ANNA);
    expect(risposta.status).toBe(200);
    expect(giro.db.profiles.find((p) => p.id === ANNA)?.deletion_requested_at ?? null).toBeNull();
  });

  it('il turno non si scrive perché il database non risponde: niente si tocca, e la notte è rossa', async () => {
    const chiesta = giorniFa(8);
    laNotte([{ user_id: ANNA, deleted_at: chiesta }], [{ id: ANNA, role: 'buyer', deletion_requested_at: chiesta }]);
    mondo.turnoRotto = true;

    const r = await unGiro();

    expect(vi.mocked(cancellaAccount), 'cancellata senza turno').not.toHaveBeenCalled();
    expect(r.status).toBe(500);
  });

  it('senza la migrazione la colonna non c’è: la notte rilegge come prima e cancella chi non ha annullato', async () => {
    const chiesta = giorniFa(8);
    laNotte(
      [{ user_id: BRUNO, deleted_at: chiesta }, { user_id: ANNA, deleted_at: chiesta }],
      [
        { id: BRUNO, role: 'buyer', deletion_requested_at: chiesta },
        { id: ANNA, role: 'buyer', deletion_requested_at: null },
      ],
    );
    mondo.conLaMigrazione = false;

    const r = await unGiro();
    const corpo = (await r.json()) as { annullateNelFrattempo?: number };

    expect(vi.mocked(cancellaAccount).mock.calls.map((c) => c[1])).toEqual([BRUNO]);
    expect(corpo.annullateNelFrattempo).toBe(1);
    expect(r.status).toBe(200);
  });
});
