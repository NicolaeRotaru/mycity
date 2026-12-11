import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R03-006 — Durante l'appuntamento il negozio dove si trova Nicola deve restare in cima alla lista dei negozi da
 * riempire, non scendere sotto quelli senza appuntamento. Orologio finto: lunedì 7/12/2026 alle 10:30 (Roma).
 */
const VISITE: Record<string, string | null> = {};

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (gestore: (ctx: Record<string, unknown>) => unknown) => (req: Request) => gestore({ req, user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => {
  const ris = (data: unknown) => Promise.resolve({ data, error: null });
  const negozio = (id: string, nome: string) => ({ seller_id: id, accettato_il: '2026-12-01T10:00:00Z', profiles: { store_name: nome, store_address: null, is_approved: true } });
  return {
    getAdminSupabase: () => ({
      from: (t: string) => ({
        select: (colonne: string) => {
          if (t === 'preventivi_con_codice' && colonne.startsWith('seller_id, accettato_il')) {
            return { eq: () => ({ is: () => ({ order: () => ({ limit: () => ris([
              negozio('senza', 'Bar Senza'), negozio('forno', 'Forno'), negozio('passato', 'Passato'), negozio('futuro', 'Futuro'),
            ]) }) }) }) };
          }
          if (t === 'attivita_archiviate') return { in: () => ({ is: () => ({ limit: () => ris([]) }) }) };
          if (t === 'preventivi_con_codice' && colonne === 'seller_id, visita_il') {
            return { in: () => ({ limit: () => ris(Object.entries(VISITE).map(([seller_id, visita_il]) => ({ seller_id, visita_il }))) }) };
          }
          if (t === 'preventivi_con_codice') return { in: () => ({ limit: () => ris([]) }) };
          return { eq: () => ({ in: () => ({ order: () => ({ range: () => ris([]) }) }) }) };
        },
      }),
    }),
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-07T09:30:00.000Z')); // 10:30 a Roma
  Object.assign(VISITE, {
    senza: null,
    forno: '2026-12-07T09:00:00.000Z', // 10:00 a Roma: iniziato da mezz'ora
    passato: '2026-12-04T09:00:00.000Z', // di tre giorni fa
    futuro: '2026-12-09T09:00:00.000Z',
  });
});
afterEach(() => vi.useRealTimers());

async function ordine() {
  const { GET } = await import('@/app/api/admin/prodotti-da-inserire/route');
  const r = await (GET as unknown as (req: Request) => Promise<Response>)(new Request('http://x'));
  const corpo = (await r.json()) as { data: { sellerId: string }[] };
  return corpo.data.map((d) => d.sellerId);
}

describe('R03-006 — l\'appuntamento in corso resta in cima', () => {
  it('il negozio dell\'appuntamento iniziato da mezz\'ora viene prima di chi non ha appuntamento', async () => {
    const o = await ordine();
    expect(o.indexOf('forno')).toBeLessThan(o.indexOf('senza'));
    expect(o).toEqual(['forno', 'futuro', 'senza', 'passato']);
  });

  it('dopo oltre tre ore l\'appuntamento è passato e scende in fondo, come prima', async () => {
    vi.setSystemTime(new Date('2026-12-07T12:30:01.000Z')); // 13:30 a Roma: iniziato da 3 ore e 30 minuti
    const o = await ordine();
    expect(o).toEqual(['futuro', 'senza', 'forno', 'passato']);
  });

  it('a tre ore esatte l\'appuntamento non è più in corso: scende in fondo (meno di tre ore, non tre ore)', async () => {
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z')); // 13:00 a Roma: «forno» (10:00) è iniziato da 3 ore esatte
    const o = await ordine();
    expect(o).toEqual(['futuro', 'senza', 'forno', 'passato']);
  });
});
