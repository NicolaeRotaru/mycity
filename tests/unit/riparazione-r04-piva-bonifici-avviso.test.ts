import { describe, it, expect, vi, beforeEach } from 'vitest';

/** R04-015 — alla prima partita IVA dal modulo dei bonifici, per un negozio in attesa, l'avviso dice se si può approvare. */

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  scritture: [] as Record<string, unknown>[],
  filtri: [] as string[],
  avvisi: [] as string[],
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'forno-1', email: 'forno@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, corpo: string) => {
    if (titolo === 'Dati fiscali del negozio cambiati') stato.avvisi.push(corpo);
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      let scrive = false;
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = (col: string, v: unknown) => { stato.filtri.push(`${col}=${String(v)}`); return c; };
      c.neq = (col: string, v: unknown) => { stato.filtri.push(`${col}!=${String(v)}`); return c; };
      c.or = (f: string) => { stato.filtri.push(`or:${f}`); return c; };
      c.maybeSingle = async () => ({ data: stato.profilo, error: null });
      c.update = (valori: Record<string, unknown>) => { scrive = true; stato.scritture.push(valori); return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void) =>
        ok(scrive ? { data: [{ id: 'forno-1' }], error: null } : { data: null, error: null });
      return c;
    },
  }),
}));

const rotta = (await import('@/app/api/seller/apply/route')) as Record<string, unknown>;
const salva = (corpo: unknown) => {
  const gestore = rotta['PATCH'] as ((r: Request) => Promise<Response>) | undefined;
  if (typeof gestore !== 'function') return Promise.resolve(new Response(null, { status: 405 }));
  return gestore(new Request('http://localhost/api/seller/apply', { method: 'PATCH', body: JSON.stringify(corpo) }));
};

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

beforeEach(() => { stato.scritture = []; stato.filtri = []; stato.avvisi = []; });

const inAttesa = (extra: Record<string, unknown> = {}) => ({
  role: 'seller', approval_status: 'pending', billing_iban: null, store_name: 'Pane Quotidiano', ...extra,
});

describe('R04-015 · l\'avviso della prima partita IVA dal modulo dei bonifici', () => {
  it('negozio in attesa senza i dati di chi firma: dice cosa manca ancora', async () => {
    stato.profilo = inAttesa();
    expect((await salva(dati)).status).toBe(200);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0]).toMatch(/manca ancora/);
    expect(stato.avvisi[0]).toMatch(/chi firma/);
    expect(stato.avvisi[0]).not.toMatch(/verificati all'approvazione/);
  });

  it('negozio in attesa con tutto il resto: dice che si può approvare', async () => {
    stato.profilo = inAttesa({ legal_first_name: 'Mario', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSMRA80E05G535X', legal_birth_date: '1980-05-05' });
    expect((await salva(dati)).status).toBe(200);
    expect(stato.avvisi[0]).toMatch(/si può approvare/);
  });

  it('un negozio già approvato tiene l\'avviso di prima', async () => {
    stato.profilo = inAttesa({ approval_status: 'approved' });
    expect((await salva(dati)).status).toBe(200);
    expect(stato.avvisi[0]).toMatch(/verificati all'approvazione/);
  });
});
