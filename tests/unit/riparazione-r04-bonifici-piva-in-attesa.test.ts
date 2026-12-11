import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R04 — LA PARTITA IVA ENTRATA DAL MODULO DEI BONIFICI DICE A NICOLA SE IL NEGOZIO SI PUÒ APPROVARE.
 *
 * La PATCH dei dati per i bonifici, alla prima partita IVA di un negozio in attesa, mandava «Dati
 * fiscali del negozio cambiati… verificati all'approvazione»: Nicola non sapeva se poteva approvare.
 * La rotta della partita IVA e quella di chi firma dicono «ora si può approvare» o cosa manca: qui lo
 * stesso, con la stessa regola (lib/admin/regole-approvazione.ts).
 *
 * Il database finto risponde come PostgREST: tornano solo le colonne chieste.
 */

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  scritture: [] as Record<string, unknown>[],
  avvisi: [] as Array<{ titolo: string; corpo: string }>,
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'forno-1', email: 'forno@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, corpo: string) => {
    stato.avvisi.push({ titolo, corpo });
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      let scrive = false;
      let colonne: string[] | null = null;
      const c: Record<string, unknown> = {};
      c.select = (sel = '*') => {
        if (!scrive) colonne = sel === '*' ? null : sel.split(',').map((s: string) => s.trim());
        return c;
      };
      c.eq = () => c;
      c.neq = () => c;
      c.or = () => c;
      c.maybeSingle = async () => ({
        data: stato.profilo && colonne ? Object.fromEntries(colonne.map((k) => [k, stato.profilo![k] ?? null])) : stato.profilo,
        error: null,
      });
      c.update = (valori: Record<string, unknown>) => { scrive = true; stato.scritture.push(valori); return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void) =>
        ok(scrive ? { data: [{ id: 'forno-1' }], error: null } : { data: null, error: null });
      return c;
    },
  }),
}));

const { PATCH } = await import('@/app/api/seller/apply/route');
const salva = (corpo: unknown) =>
  (PATCH as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/apply', { method: 'PATCH', body: JSON.stringify(corpo) }),
  );

const dati = {
  billingIban: 'it60 x054 2811 1010 0000 0123 456',
  businessLegalName: 'Pane Quotidiano snc',
  businessVatNumber: '01234567897',
  businessAddress: 'Via Calzolai 1',
  businessCity: 'Piacenza',
  businessZip: '29121',
  businessPec: '',
  businessSdi: '',
};

/** Un forno in attesa con tutto tranne la partita IVA: nome, posizione e chi firma. */
const inAttesaSenzaPiva = () => ({
  role: 'seller', approval_status: 'pending', billing_iban: null, store_name: 'Pane Quotidiano',
  store_address: 'Via Calzolai 1, Piacenza', store_lat: 45.05, store_lng: 9.69,
  legal_first_name: 'Mario', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSMRA80E05G535X', legal_birth_date: '1980-05-05',
});

const fiscali = () => stato.avvisi.filter((a) => a.titolo === 'Dati fiscali del negozio cambiati');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
  stato.scritture = [];
  stato.avvisi = [];
});
afterEach(() => vi.useRealTimers());

describe('R04 · prima partita IVA dal modulo dei bonifici, negozio in attesa', () => {
  it('ha tutto il resto: l avviso dice che ora si può approvare', async () => {
    stato.profilo = inAttesaSenzaPiva();
    const r = await salva(dati);
    expect(r.status).toBe(200);
    expect(fiscali()).toHaveLength(1);
    expect(fiscali()[0].corpo).toMatch(/si può approvare/);
    expect(fiscali()[0].corpo).not.toMatch(/verificati all'approvazione/);
  });

  it('manca chi firma: l avviso dice cosa manca ancora', async () => {
    stato.profilo = { ...inAttesaSenzaPiva(), legal_fiscal_code: null, legal_birth_date: '' };
    const r = await salva(dati);
    expect(r.status).toBe(200);
    const corpo = fiscali()[0]?.corpo ?? '';
    expect(corpo).toMatch(/manca ancora i dati di chi firma \(codice fiscale, data di nascita\)/);
    expect(corpo).not.toMatch(/si può approvare da Utenti/);
  });

  it('manca la posizione: l avviso lo dice', async () => {
    stato.profilo = { ...inAttesaSenzaPiva(), store_lat: null };
    await salva(dati);
    expect(fiscali()[0]?.corpo ?? '').toMatch(/manca ancora la posizione del negozio/);
  });

  it('controprova: un negozio approvato resta all avviso di prima', async () => {
    stato.profilo = { ...inAttesaSenzaPiva(), approval_status: 'approved' };
    const r = await salva(dati);
    expect(r.status).toBe(200);
    expect(fiscali()[0]?.corpo ?? '').toMatch(/verificati all'approvazione/);
  });
});
