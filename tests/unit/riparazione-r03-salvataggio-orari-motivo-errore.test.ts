import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * R03-007 — Se il salvataggio di quantità e orari non riesce, il messaggio dà la colpa alla migrazione 999zn solo
 * quando la colonna manca davvero; un guasto del database passa dal logger come errore (arriva a Sentry), e il
 * negozio senza preventivo risponde 404.
 */
const stato = vi.hoisted(() => ({
  esito: { data: [] as unknown, error: null as null | { code?: string; message: string } },
  lancia: false,
  errori: [] as unknown[][],
  avvisi: [] as unknown[][],
}));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (gestore: (ctx: Record<string, unknown>) => unknown) => (req: Request) => gestore({ req, user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: (...a: unknown[]) => { stato.errori.push(a); }, warn: (...a: unknown[]) => { stato.avvisi.push(a); }, info: vi.fn() },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      update: () => ({
        eq: () => ({
          select: () => (stato.lancia ? Promise.reject(new Error('socket chiuso')) : Promise.resolve(stato.esito)),
        }),
      }),
    }),
  }),
}));

const CORPO = {
  sellerId: '11111111-1111-4111-8111-111111111111',
  disponibilita: { prodotti: '21-50', giorni: ['lun', 'mer'], momenti: ['mattina'] },
};

async function scrivi() {
  const { POST } = await import('@/app/api/admin/prodotti-da-inserire/route');
  const r = await (POST as unknown as (req: Request) => Promise<Response>)(
    new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CORPO) }),
  );
  return { status: r.status, corpo: (await r.json()) as { error?: { message?: string } } };
}

beforeEach(() => {
  stato.esito = { data: [{ seller_id: 'a' }], error: null };
  stato.lancia = false;
  stato.errori = [];
  stato.avvisi = [];
});

describe('R03-007 — il motivo del salvataggio fallito', () => {
  it('colonna mancante: il messaggio cita la 999zn', async () => {
    stato.esito = { data: null, error: { code: '42703', message: 'column preventivi_con_codice.prodotti_stimati does not exist' } };
    const { status, corpo } = await scrivi();
    expect(status).toBe(503);
    expect(corpo.error?.message).toContain('999zn');
  });

  it('timeout del database: il messaggio NON cita la 999zn e l\'errore passa dal logger.error', async () => {
    stato.esito = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const { status, corpo } = await scrivi();
    expect(status).toBe(503);
    expect(corpo.error?.message).not.toContain('999zn');
    expect(stato.errori.length).toBe(1);
  });

  it('eccezione: il messaggio NON cita la 999zn e passa dal logger.error', async () => {
    stato.lancia = true;
    const { corpo } = await scrivi();
    expect(corpo.error?.message).not.toContain('999zn');
    expect(stato.errori.length).toBe(1);
  });

  it('zero righe (negozio senza preventivo): 404, non la 999zn, e lascia un log', async () => {
    stato.esito = { data: [], error: null };
    const { status, corpo } = await scrivi();
    expect(status).toBe(404);
    expect(corpo.error?.message).not.toContain('999zn');
    expect(stato.errori.length + stato.avvisi.length).toBeGreaterThan(0);
  });

  it('salvataggio riuscito: 200', async () => {
    const { status } = await scrivi();
    expect(status).toBe(200);
  });
});
