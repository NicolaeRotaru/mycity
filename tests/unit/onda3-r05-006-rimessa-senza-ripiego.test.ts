import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Onda 3 R05-006 — «Conferma rimessa» non rilascia mai gli incassi che l'amministratore non ha visto.
 *
 * La rotta accettava ancora una conferma senza l'elenco degli ordini mostrati, e se la forma con
 * l'elenco (migrazione 501) mancava ripiegava sulla forma per (fattorino, giorno): in tutti e due i
 * casi `confirm_cod_remittance` rendeva pagabili anche gli ordini dichiarati dopo l'apertura della
 * pagina, contanti mai contati. Ora l'elenco è obbligatorio e, senza la 501, la conferma si ferma.
 */

const RIDER = '11111111-1111-4111-8111-111111111111';
const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const rpc = vi.fn();
const audit = vi.fn(async () => {});

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (h: (c: unknown) => unknown) => async (req: Request) => h({ req, user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/supabase/server', () => ({ getServerSupabase: async () => ({ rpc }) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/audit', () => ({ writeAudit: audit }));

async function manda(corpo: unknown): Promise<Response> {
  const { POST } = await import('@/app/api/admin/cod-remittance/route');
  return (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) }));
}

/** Le chiamate a confirm_cod_remittance senza l'elenco: quelle che rilasciano tutto il giorno. */
const perGiorno = () => rpc.mock.calls.filter(([, args]) => !('p_order_ids' in (args as Record<string, unknown>)));

beforeEach(() => {
  rpc.mockReset();
  audit.mockClear();
});

describe('Onda 3 R05-006 — la conferma rimessa rilascia solo gli ordini visti', () => {
  it('senza l’elenco degli ordini mostrati la conferma si rifiuta e il database non viene chiamato', async () => {
    rpc.mockResolvedValue({ data: { rilasciati: 3, saltati_senza_incasso: 0 }, error: null });
    const res = await manda({ riderId: RIDER, date: '2026-11-05', contatiCents: 3000, attesiCents: 3000 });
    expect(res.status, 'una conferma senza elenco rilascia anche gli incassi registrati dopo').toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('se la forma con l’elenco manca nel database, nessun ripiego sulla forma per giorno: 503 e niente rilasciato', async () => {
    rpc.mockImplementation(async (_n: string, args: Record<string, unknown>) =>
      'p_order_ids' in args
        ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
        : { data: { rilasciati: 3, saltati_senza_incasso: 0 }, error: null });
    const res = await manda({ riderId: RIDER, date: '2026-11-05', contatiCents: 3000, attesiCents: 3000, orderIds: [A] });
    expect(perGiorno(), 'la rotta ha ripiegato sulla forma che rilascia tutto il giorno').toHaveLength(0);
    expect(res.status).toBe(503);
    const corpo = (await res.json()) as { error?: { message?: string } | string };
    expect(JSON.stringify(corpo)).toContain('Nessun ordine è stato rilasciato');
    expect(audit).not.toHaveBeenCalled();
  });

  it('anche con l’errore di Postgres (42883, funzione inesistente) niente ripiego', async () => {
    rpc.mockImplementation(async (_n: string, args: Record<string, unknown>) =>
      'p_order_ids' in args
        ? { data: null, error: { code: '42883', message: 'function does not exist' } }
        : { data: { rilasciati: 3, saltati_senza_incasso: 0 }, error: null });
    const res = await manda({ riderId: RIDER, date: '2026-11-05', orderIds: [A] });
    expect(perGiorno()).toHaveLength(0);
    expect(res.status).toBe(503);
  });

  it('con l’elenco la funzione riceve solo quegli ordini e la conferma va a buon fine', async () => {
    rpc.mockResolvedValue({ data: { rilasciati: 1, saltati_senza_incasso: 0 }, error: null });
    const res = await manda({ riderId: RIDER, date: '2026-11-05', contatiCents: 1500, attesiCents: 1500, orderIds: [A] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, released: 1 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('confirm_cod_remittance', { p_rider: RIDER, p_date: '2026-11-05', p_order_ids: [A] });
  });
});
