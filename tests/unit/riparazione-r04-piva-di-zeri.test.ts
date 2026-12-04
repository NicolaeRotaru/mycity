import { describe, it, expect, vi, beforeEach } from 'vitest';

/** R04-014 — il modulo /sell rifiuta la partita IVA «00000000000», come l'approvazione. */

const stato = vi.hoisted(() => ({
  scritture: [] as Record<string, unknown>[],
  inserimenti: [] as { tabella: string; valori: Record<string, unknown> }[],
  avvisi: [] as string[][],
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'utente-1' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: async (...a: string[]) => { stato.avvisi.push(a); return 'scritto'; },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: (tabella: string) => {
      let scrive = false;
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.in = () => c;
      c.or = () => c;
      c.maybeSingle = async () => ({ data: { role: 'buyer', approval_status: 'pending' }, error: null });
      c.update = (v: Record<string, unknown>) => { scrive = true; stato.scritture.push(v); return c; };
      c.insert = async (v: Record<string, unknown>) => { stato.inserimenti.push({ tabella, valori: v }); return { error: null }; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void) =>
        ok(scrive ? { data: [{ id: 'utente-1' }], error: null } : { data: null, error: null });
      return c;
    },
  }),
}));

const { POST } = await import('@/app/api/seller/apply/route');

const modulo = {
  contactPhone: '3331234567', legalFirstName: 'Mario', legalLastName: 'Rossi',
  legalFiscalCode: 'RSSMRA80E05G535X', legalBirthDate: '1980-05-05', legalResidenceAddr: 'Via Roma 1',
  legalResidenceCity: 'Piacenza', legalResidenceZip: '29121', businessLegalName: 'Forno Rossi',
  businessVatNumber: '01234567897', businessAddress: 'Via Roma 1', businessCity: 'Piacenza',
  businessZip: '29121', storeName: 'Forno Rossi', storeDescription: '', billingIban: '',
  storeLogo: null, storeMedia: [], storeAddress: 'Via Roma 1, Piacenza', storeLat: 45.05, storeLng: 9.69,
  acceptTos: true, acceptPrivacy: true, acceptAccuracy: true,
};
const invia = (corpo: unknown) =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/apply', { method: 'POST', body: JSON.stringify(corpo) }),
  );

beforeEach(() => { stato.scritture = []; stato.inserimenti = []; stato.avvisi = []; });


describe('R04-014 · partita IVA di soli zeri', () => {
  it('«00000000000» non passa dal modulo (400) e non scrive niente', async () => {
    const r = await invia({ ...modulo, businessVatNumber: '00000000000' });
    expect(r.status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });
  it('anche con IT davanti e spazi', async () => {
    expect((await invia({ ...modulo, businessVatNumber: 'IT 000 000 000 00' })).status).toBe(400);
  });
  it('una partita IVA vera passa ancora', async () => {
    expect((await invia(modulo)).status).toBe(200);
  });
});
