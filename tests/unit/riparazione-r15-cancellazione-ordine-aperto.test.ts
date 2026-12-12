/**
 * R15-002 — Il cliente che ha chiesto di cancellare l'account e ha ancora un ordine da consegnare.
 *
 * Maria chiede di cancellare l'account martedì 24/11 alle 20. Martedì 1/12 alle 21 ordina con la carta
 * da Pane Quotidiano, per «Domani · 9:00–11:00». Mercoledì 2/12 alle 5 gira il giro notturno: la
 * richiesta ha più di sette giorni, e la cancellazione azzerava via, telefono, citofono e coordinate su
 * TUTTI i suoi ordini, anche su quello accettato e pagato, poi chiudeva l'account. Alle 9 il fattorino
 * aveva il pane e non sapeva dove portarlo né chi chiamare. La rotta dell'amministratore faceva lo stesso.
 *
 * Adesso, finché c'è un ordine aperto (la regola della migrazione 572: né consegnato né annullato, e
 * pagato o in contanti), la cancellazione aspetta: non tocca niente, la notte la conta fra i rinvii e lo
 * dice alla persona; il pannello risponde 409 col motivo. Consegnato l'ordine, la notte dopo riparte.
 *
 * La pipeline vera (lib/account/cancellazione.ts), la rotta notturna vera e la rotta dell'amministratore
 * vera, sopra il finto database in memoria (tests/unit/aiuti/finto-giro-notturno.ts). Nessun database
 * vero, nessuno Stripe, nessuna email vera. Orologio finto.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoGiroNotturno, type Guasto, type Riga } from './aiuti/finto-giro-notturno';

const mondo = vi.hoisted(() => ({ admin: null as unknown, chiusi: [] as string[], audit: [] as string[] }));

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => mondo.admin }));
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
vi.mock('@/lib/audit', () => ({
  writeAudit: vi.fn(async (r: { action: string }) => {
    mondo.audit.push(r.action);
  }),
}));
vi.mock('@/lib/api/middleware', async (originale) => ({
  ...(await originale<typeof import('@/lib/api/middleware')>()),
  // La rotta dell'amministratore senza il controllo d'accesso vero: chiama un amministratore qualsiasi.
  withAdminAuthRateLimit:
    (_opzioni: unknown, gestore: (ctx: { user: { id: string }; params: Record<string, string>; req: Request }) => unknown) =>
    async (req: Request, ctx?: { params: Promise<Record<string, string>> }) =>
      gestore({ user: { id: '99999999-9999-4999-8999-999999999999' }, req, params: (await ctx?.params) ?? {} }),
}));

import { cancellaAccount } from '@/lib/account/cancellazione';
import { POST as GIRO_NOTTURNO } from '@/app/api/cron/process-deletions/route';
import { DELETE as CANCELLA_DAL_PANNELLO } from '@/app/api/admin/users/[id]/delete/route';

const MARIA = '00000000-0000-4000-8000-0000000000a1';
const ORDINE_DI_DOMANI = 'd0d0d0d0-0000-4000-8000-000000000001';
const ORDINE_DI_SETTEMBRE = 'e1e1e1e1-0000-4000-8000-000000000002';
const ADESSO = new Date('2026-12-02T05:00:00+01:00').getTime();
const CHIESTA = new Date('2026-11-24T20:00:00+01:00').toISOString();
const GIORNO = 86_400_000;

/** I campi che servono al fattorino per arrivare alla porta giusta. */
const PER_IL_FATTORINO = [
  'delivery_full_name',
  'delivery_phone',
  'delivery_address',
  'delivery_zip',
  'delivery_notes',
  'delivery_lat',
  'delivery_lng',
] as const;

const casaDiMaria = {
  delivery_full_name: 'Maria Rossi',
  delivery_phone: '+39 333 1234567',
  delivery_address: 'Via Roma 10',
  delivery_city: 'Piacenza',
  delivery_zip: '29121',
  delivery_notes: 'citofono Rossi, secondo piano',
  delivery_lat: 45.0526,
  delivery_lng: 9.6929,
};

/** L'ordine di martedì sera: accettato, pagato con la carta, da consegnare domattina. */
function ordineDiDomani(cambia: Riga = {}): Riga {
  return {
    id: ORDINE_DI_DOMANI,
    user_id: MARIA,
    seller_id: 'pane-quotidiano',
    delivery_status: 'ACCEPTED',
    delivery_slot: 'Domani · 9:00–11:00',
    payment_method: 'card',
    payment_status: 'PAID',
    total_price: 18,
    ...casaDiMaria,
    ...cambia,
  };
}

/** Un ordine vecchio, consegnato: quello sì si ripulisce. */
function ordineDiSettembre(): Riga {
  return {
    id: ORDINE_DI_SETTEMBRE,
    user_id: MARIA,
    seller_id: 'pane-quotidiano',
    delivery_status: 'DELIVERED',
    payment_method: 'card',
    payment_status: 'PAID',
    total_price: 24.5,
    ...casaDiMaria,
  };
}

function ilMondo(ordini: Riga[], guasti: Guasto[] = []) {
  const giro = fintoGiroNotturno({
    tabelle: {
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: MARIA, role: 'buyer', full_name: 'Maria Rossi', store_name: null, deletion_requested_at: CHIESTA },
      ],
      orders: ordini,
      notifications: [],
      audit_logs: [],
      cron_heartbeats: [],
      cod_reconciliations: [],
    },
    rpc: { process_expired_deletions: { data: [{ user_id: MARIA, deleted_at: CHIESTA }], error: null } },
    indirizzi: { [MARIA]: 'maria.rossi@example.it' },
    guasti,
  });
  mondo.admin = {
    ...giro.admin,
    auth: {
      admin: {
        ...giro.admin.auth.admin,
        deleteUser: async (id: string) => {
          mondo.chiusi.push(id);
          return { error: null };
        },
      },
    },
  };
  return giro;
}

const ordine = (giro: ReturnType<typeof ilMondo>, id: string) => giro.righe('orders').find((o) => o.id === id)!;
const perIlFattorino = (riga: Riga) => Object.fromEntries(PER_IL_FATTORINO.map((c) => [c, riga[c]]));
const casaIntatta = Object.fromEntries(PER_IL_FATTORINO.map((c) => [c, casaDiMaria[c]]));
const casaVuota = Object.fromEntries(PER_IL_FATTORINO.map((c) => [c, null]));

const unaNotte = async () => {
  const r = await GIRO_NOTTURNO(
    new Request('http://localhost/api/cron/process-deletions?a_mano=1&cancella=1', {
      method: 'POST',
      headers: { authorization: 'Bearer segreto-dei-lavori' },
    }) as never,
  );
  return { stato: r.status, corpo: (await r.json()) as Record<string, unknown> };
};

const dalPannello = (id: string) =>
  CANCELLA_DAL_PANNELLO(new Request(`http://localhost/api/admin/users/${id}/delete`, { method: 'DELETE' }) as never, {
    params: Promise.resolve({ id }),
  } as never);

const segretoSalvato = process.env.CRON_SECRET;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  mondo.chiusi = [];
  mondo.audit = [];
  process.env.CRON_SECRET = 'segreto-dei-lavori';
});
afterEach(() => {
  vi.useRealTimers();
  process.env.CRON_SECRET = segretoSalvato;
});

describe('R15-002 · la cancellazione aspetta l’ordine ancora da consegnare', () => {
  it('ordine pagato per domattina: indirizzo, telefono e coordinate restano, l’account non si chiude', async () => {
    const giro = ilMondo([ordineDiDomani(), ordineDiSettembre()]);

    const esito = await cancellaAccount(mondo.admin as never, MARIA);

    expect(
      perIlFattorino(ordine(giro, ORDINE_DI_DOMANI)),
      'l’ordine in consegna ha perso indirizzo e telefono: il fattorino non sa più dove andare',
    ).toEqual(casaIntatta);
    expect(mondo.chiusi, 'l’account si è chiuso con un ordine ancora da consegnare').toEqual([]);
    expect(esito.ok).toBe(false);
    expect(esito.motivo, 'è un rinvio deciso da noi, non un guasto').toBe('ordini_aperti_del_cliente');
    expect(esito.errore).toMatch(/consegn/);
  });

  it('non comincia nessun passo: niente dati azzerati, niente file tolti, finché l’ordine è in strada', async () => {
    const giro = ilMondo([ordineDiDomani({ delivery_status: 'OUT_FOR_DELIVERY' }), ordineDiSettembre()]);

    await cancellaAccount(mondo.admin as never, MARIA);

    const scritture = giro.diario.filter((v) => v.op === 'update' || v.op === 'delete' || v.op === 'file-rimossi');
    expect(scritture, 'la cancellazione è partita a metà con un ordine ancora da consegnare').toEqual([]);
  });

  it('anche l’ordine in contanti, che si paga alla consegna, la trattiene', async () => {
    const giro = ilMondo([ordineDiDomani({ delivery_status: 'NEW', payment_method: 'cod', payment_status: 'PENDING' })]);

    const esito = await cancellaAccount(mondo.admin as never, MARIA);

    expect(perIlFattorino(ordine(giro, ORDINE_DI_DOMANI))).toEqual(casaIntatta);
    expect(mondo.chiusi).toEqual([]);
    expect(esito.ok).toBe(false);
  });

  it('se gli ordini non si leggono ci si ferma, come un guasto: niente cancellazione alla cieca', async () => {
    const giro = ilMondo([ordineDiDomani()], [{ tabella: 'orders', azione: 'select', messaggio: 'permission denied for table orders' }]);

    const esito = await cancellaAccount(mondo.admin as never, MARIA);

    expect(perIlFattorino(ordine(giro, ORDINE_DI_DOMANI))).toEqual(casaIntatta);
    expect(mondo.chiusi).toEqual([]);
    expect(esito.ok).toBe(false);
    expect(esito.motivo, 'un guasto non passa per un rinvio: deve svegliare qualcuno').toBeUndefined();
  });

  it('con gli ordini consegnati o annullati, o un carrello mai pagato, si cancella come prima', async () => {
    const giro = ilMondo([
      ordineDiSettembre(),
      ordineDiDomani({ id: 'annullato-1', delivery_status: 'CANCELED' }),
      ordineDiDomani({ id: 'carrello-1', delivery_status: 'NEW', payment_status: 'PENDING' }),
    ]);

    const esito = await cancellaAccount(mondo.admin as never, MARIA);

    expect(esito.ok).toBe(true);
    expect(mondo.chiusi).toEqual([MARIA]);
    for (const o of giro.righe('orders')) expect(perIlFattorino(o), String(o.id)).toEqual(casaVuota);
  });

  // Ogni stato a metà strada, uno per uno: la guardia non deve chiudere un ordine che è ancora in giro
  // (PICKED_UP è proprio il pane nella borsa del fattorino), né leggere lo stato vuoto come consegnato,
  // né dimenticare il pagamento rimborsato solo in parte (l'ordine resta da consegnare).
  it.each<[string, Riga]>([
    ['stato vuoto (null), che vale NEW', { delivery_status: null }],
    ['stato assente, che vale NEW', { delivery_status: undefined }],
    ['pronto in negozio (READY)', { delivery_status: 'READY' }],
    ['fattorino assegnato (ASSIGNED)', { delivery_status: 'ASSIGNED' }],
    ['merce nella borsa del fattorino (PICKED_UP)', { delivery_status: 'PICKED_UP' }],
    ['pagato e rimborsato in parte (PARTIALLY_REFUNDED)', { payment_status: 'PARTIALLY_REFUNDED' }],
  ])('%s: l’ordine trattiene la cancellazione e la casa resta', async (_caso, cambia) => {
    const giro = ilMondo([ordineDiDomani(cambia)]);

    const esito = await cancellaAccount(mondo.admin as never, MARIA);

    expect(perIlFattorino(ordine(giro, ORDINE_DI_DOMANI)), 'l’ordine ancora aperto ha perso la casa').toEqual(casaIntatta);
    expect(mondo.chiusi, 'l’account si è chiuso con un ordine ancora aperto').toEqual([]);
    expect(esito.motivo).toBe('ordini_aperti_del_cliente');
  });
});

describe('R15-002 · la strada del giro notturno', () => {
  it('la notte non svuota l’ordine aperto, conta un rinvio (non un guasto) e dice a Maria perché', async () => {
    const giro = ilMondo([ordineDiDomani(), ordineDiSettembre()]);

    const { stato, corpo } = await unaNotte();

    expect(perIlFattorino(ordine(giro, ORDINE_DI_DOMANI)), 'la notte ha tolto l’indirizzo all’ordine di domattina').toEqual(casaIntatta);
    expect(mondo.chiusi, 'la notte ha chiuso l’account con un ordine da consegnare').toEqual([]);
    expect(corpo.processed).toBe(0);
    expect(corpo.rinviate, 'l’attesa dell’ordine è un rinvio deciso da noi').toBe(1);
    expect(corpo.failed, 'un rinvio non è un guasto: non sveglia nessuno ogni notte').toBe(0);
    expect(stato).toBe(200);
    const aMaria = giro.righe('notifications').filter((n) => n.user_id === MARIA);
    expect(aMaria, 'Maria aspetta senza sapere perché').toHaveLength(1);
    expect(String(aMaria[0].body)).toMatch(/consegn/);
  });

  it('consegnato l’ordine, la notte dopo la cancellazione riparte da sola e ripulisce tutto', async () => {
    const giro = ilMondo([ordineDiDomani(), ordineDiSettembre()]);
    await unaNotte();

    ordine(giro, ORDINE_DI_DOMANI).delivery_status = 'DELIVERED';
    vi.setSystemTime(ADESSO + GIORNO);
    const { corpo } = await unaNotte();

    expect(corpo.processed).toBe(1);
    expect(mondo.chiusi).toEqual([MARIA]);
    expect(perIlFattorino(ordine(giro, ORDINE_DI_DOMANI))).toEqual(casaVuota);
    expect(perIlFattorino(ordine(giro, ORDINE_DI_SETTEMBRE))).toEqual(casaVuota);
  });
});

describe('R15-002 · la strada dell’amministratore', () => {
  it('il pannello risponde 409 col motivo e non tocca l’ordine né l’account', async () => {
    const giro = ilMondo([ordineDiDomani(), ordineDiSettembre()]);

    const res = await dalPannello(MARIA);

    expect(perIlFattorino(ordine(giro, ORDINE_DI_DOMANI)), 'il pannello ha tolto l’indirizzo all’ordine in consegna').toEqual(casaIntatta);
    expect(mondo.chiusi, 'il pannello ha chiuso l’account con un ordine da consegnare').toEqual([]);
    expect(res.status, 'una regola che funziona non è un errore interno').toBe(409);
    const corpo = (await res.json()) as { error?: { message?: string } };
    expect(String(corpo.error?.message)).toMatch(/consegn/);
    expect(mondo.audit).not.toContain('user.delete');
  });
});
