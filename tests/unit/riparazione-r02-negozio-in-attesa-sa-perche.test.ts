/**
 * R02-005 — Il negozio che chiede di cancellare l'account mentre ha ancora un ordine o un bonifico
 * aperto deve ricevere la spiegazione: perché aspetta e cosa deve chiudersi.
 *
 * Dalla migrazione 572 la funzione notturna non restituisce quel negozio, e il giro lo diceva solo
 * agli amministratori. Il fornaio con il bonifico fallito aspettava per sempre senza una riga, la sua
 * pagina contava «tra 0 giorni», e passato il mese della legge nessuno veniva svegliato.
 *
 * Qui il giro notturno vero (la rotta) con il finto database in memoria e la posta finta: nessuna
 * email vera, nessun database vero. Orologio finto.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoGiroNotturno } from './aiuti/finto-giro-notturno';

const mondo = vi.hoisted(() => ({ admin: null as unknown, cancellati: [] as string[] }));
const posta = vi.hoisted(() => vi.fn(async (_l: { to: string; subject: string }) => ({ ok: true })));

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => mondo.admin }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: posta }));

import { POST } from '@/app/api/cron/process-deletions/route';
import { motivoDellAttesa } from '@/lib/privacy/avvisi-a-chi-aspetta';

const NEGOZIO = '00000000-0000-4000-8000-0000000000f5';
const EMAIL_DEL_NEGOZIO = 'fornaio@example.it';
const ORDINE_FALLITO = 'abc123de-0000-4000-8000-000000000001';
const ORDINE_CHIUSO = 'fff999aa-0000-4000-8000-000000000002';
const ADESSO = new Date('2026-12-09T04:00:00+01:00').getTime();
const CHIESTA = new Date('2026-12-01T10:00:00+01:00').toISOString();
const GIORNO = 86_400_000;

type Ordine = Record<string, unknown>;
const ORDINI_DEL_FORNAIO: Ordine[] = [
  // Consegnato il 2/10, ma il bonifico al negozio è fallito: la 572 lo tiene fuori.
  { id: ORDINE_FALLITO, seller_id: NEGOZIO, delivery_status: 'DELIVERED', payment_status: 'PAID', payout_status: 'FAILED' },
  // Consegnato e pagato al negozio: non trattiene niente, non si nomina.
  { id: ORDINE_CHIUSO, seller_id: NEGOZIO, delivery_status: 'DELIVERED', payment_status: 'PAID', payout_status: 'TRANSFERRED' },
];

function laNotte(ordini: Ordine[] = ORDINI_DEL_FORNAIO) {
  const giro = fintoGiroNotturno({
    tabelle: {
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: NEGOZIO, role: 'seller', deletion_requested_at: CHIESTA },
      ],
      orders: ordini.map((o) => ({ ...o })),
      notifications: [],
      cron_heartbeats: [],
      cod_reconciliations: [],
    },
    // La 572: il negozio ha un bonifico aperto, la funzione non lo restituisce.
    rpc: { process_expired_deletions: { data: [], error: null } },
    indirizzi: { [NEGOZIO]: EMAIL_DEL_NEGOZIO },
  });
  mondo.admin = {
    ...giro.admin,
    auth: {
      admin: {
        ...giro.admin.auth.admin,
        deleteUser: async (id: string) => {
          mondo.cancellati.push(id);
          return { error: null };
        },
      },
    },
  };
  return giro;
}

const unGiro = async () => {
  const r = await POST(
    new Request('http://localhost/api/cron/process-deletions', {
      method: 'POST',
      headers: { authorization: 'Bearer segreto-dei-lavori' },
    }) as never,
  );
  return { stato: r.status, corpo: (await r.json()) as Record<string, unknown> };
};

const alNegozio = (giro: ReturnType<typeof laNotte>) =>
  giro.righe('notifications').filter((n) => n.user_id === NEGOZIO);
const emailAlNegozio = () => posta.mock.calls.filter(([l]) => l.to === EMAIL_DEL_NEGOZIO);

const segretoSalvato = process.env.CRON_SECRET;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ADESSO);
  mondo.cancellati = [];
  posta.mockClear();
  process.env.CRON_SECRET = 'segreto-dei-lavori';
});
afterEach(() => {
  vi.useRealTimers();
  process.env.CRON_SECRET = segretoSalvato;
});

describe('R02-005 · il negozio la cui cancellazione aspetta gli ordini sa perché', () => {
  it('la prima notte riceve la spiegazione, nel pannello e per email, con il bonifico da sistemare', async () => {
    const giro = laNotte();

    const { corpo } = await unGiro();

    expect(mondo.cancellati, 'il negozio con il bonifico aperto non si cancella').toEqual([]);
    expect(corpo.rinviatePerOrdiniAperti).toBe(1);
    const avvisi = alNegozio(giro);
    expect(avvisi, 'il negozio resta in attesa senza ricevere nessuna spiegazione').toHaveLength(1);
    expect(avvisi[0].title).toBe('La tua richiesta di cancellazione è in attesa');
    const testo = String(avvisi[0].body);
    expect(testo).toContain('#ABC123');
    expect(testo).toMatch(/bonifico .* non è andato a buon fine/);
    expect(testo).toContain('parte da sola');
    expect(testo, 'un ordine chiuso non si nomina').not.toContain('#FFF999');
    expect(emailAlNegozio(), 'la spiegazione non è partita per email').toHaveLength(1);

    // La pagina dell'account legge la stessa riga: non conta più «tra 0 giorni» senza un perché.
    const attesa = await motivoDellAttesa(mondo.admin as never, NEGOZIO, CHIESTA, { info() {}, warn() {}, error() {} } as never);
    expect(attesa.inAttesa).toBe(true);
    expect(attesa.motivo).toContain('#ABC123');
  });

  it('le notti dopo non la ripete: una spiegazione sola, un’email sola', async () => {
    const giro = laNotte();
    await unGiro();
    vi.setSystemTime(ADESSO + GIORNO);
    await unGiro();
    vi.setSystemTime(ADESSO + 2 * GIORNO);
    await unGiro();

    expect(alNegozio(giro)).toHaveLength(1);
    expect(emailAlNegozio()).toHaveLength(1);
  });

  it('passato il mese della legge, il negozio lo sa e qualcuno viene svegliato', async () => {
    const giro = laNotte();
    await unGiro();
    vi.setSystemTime(new Date('2027-01-03T04:00:00+01:00').getTime());

    const { stato, corpo } = await unGiro();

    const titoli = alNegozio(giro).map((n) => n.title);
    expect(titoli).toContain('La tua cancellazione è in ritardo');
    expect(corpo.scadute).toBe(1);
    expect(stato, 'la notte con un termine di legge passato non può essere verde').toBe(500);
    expect(giro.notifiche().some((n) => n.title === 'Cancellazioni account non eseguite')).toBe(true);
  });
});

describe('R02-005 · la spiegazione dice cosa deve chiudersi', () => {
  it('nomina l’ordine da consegnare e i soldi da ricevere, non quello che non trattiene niente (572)', async () => {
    const giro = laNotte([
      { id: 'aaaaaa11-0000-4000-8000-000000000001', seller_id: NEGOZIO, delivery_status: 'ACCEPTED', payment_status: 'PAID' },
      { id: 'bbbbbb22-0000-4000-8000-000000000002', seller_id: NEGOZIO, delivery_status: 'DELIVERED', payout_status: 'PENDING_SELLER_ONBOARDING' },
      // Un contrassegno annullato resta AWAITING_REMITTANCE ma non trattiene niente.
      { id: 'cccccc33-0000-4000-8000-000000000003', seller_id: NEGOZIO, delivery_status: 'CANCELED', payment_method: 'cod', payout_status: 'AWAITING_REMITTANCE' },
      // Un carrello mai pagato non trattiene niente.
      { id: 'dddddd44-0000-4000-8000-000000000004', seller_id: NEGOZIO, delivery_status: 'NEW', payment_status: 'PENDING' },
      // L'ordine aperto di un altro negozio non è affar suo.
      { id: 'eeeeee55-0000-4000-8000-000000000005', seller_id: 'un-altro-negozio', delivery_status: 'ACCEPTED', payment_status: 'PAID' },
    ]);
    await unGiro();
    const testo = String(alNegozio(giro)[0]?.body ?? '');
    expect(testo).toContain("l'ordine #AAAAAA non è ancora consegnato");
    expect(testo).toContain("dell'ordine #BBBBBB aspetta che tu completi il conto");
    expect(testo).not.toContain('#CCCCCC');
    expect(testo).not.toContain('#DDDDDD');
    expect(testo).not.toContain('#EEEEEE');
  });

  it('se fra la funzione e la lettura gli ordini si sono chiusi, non gli si scrive una cosa falsa', async () => {
    const giro = laNotte([ORDINI_DEL_FORNAIO[1]]);
    const { corpo } = await unGiro();
    expect(corpo.rinviatePerOrdiniAperti, 'gli amministratori lo sanno come prima').toBe(1);
    expect(alNegozio(giro)).toHaveLength(0);
    expect(emailAlNegozio()).toHaveLength(0);
  });

  it('se gli ordini non si leggono, dice lo stesso perché aspetta', async () => {
    const giro = laNotte();
    giro.guasti.push({ tabella: 'orders', azione: 'select', messaggio: 'permission denied for table orders' });
    await unGiro();
    const avvisi = alNegozio(giro);
    expect(avvisi).toHaveLength(1);
    expect(String(avvisi[0].body)).toMatch(/ordine aperto o dei soldi da ricevere/);
    expect(String(avvisi[0].body), 'il messaggio del database non arriva al negozio').not.toContain('permission');
  });
});
