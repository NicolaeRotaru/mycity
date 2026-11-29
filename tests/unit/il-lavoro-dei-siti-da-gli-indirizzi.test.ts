import { describe, expect, it, vi } from 'vitest';

/**
 * 29/11/2026 (collaudo, lente A) — Il lavoro a orario siti-dei-clienti deve davvero dare gli indirizzi
 * nome.vercel.app, e dire rosso quando non ci riesce. Rossa se il passo degli indirizzi sparisce dal lavoro, o se
 * una chiave rifiutata, la 999zh mancante o un sito senza nessun nome libero lasciano il semaforo verde.
 */
const giro = vi.hoisted(() => ({ esito: { spento: null as string | null, assegnati: [] as unknown[], senzaNome: [] as string[], daRiprovare: 0, chiaveRifiutata: false }, chiamate: [] as unknown[] }));
vi.mock('@/lib/agenzia/sito-finito/indirizzo-vercel', () => ({
  assegnaGliIndirizziMancanti: vi.fn(async (_admin: unknown, opz: unknown) => { giro.chiamate.push(opz); return giro.esito; }),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'or', 'order', 'limit', 'upsert', 'insert', 'eq', 'update']) q[m] = () => q;
      q.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
      return q;
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
process.env.CRON_SECRET = 'segreto';

const { GET } = await import('@/app/api/cron/siti-dei-clienti/route');
const chiama = async () => {
  const r = await GET(new Request('http://localhost/api/cron/siti-dei-clienti?a_mano=1', { headers: { authorization: 'Bearer segreto' } }) as never);
  return { stato: r.status, corpo: (await r.json()) as Record<string, unknown> };
};

describe('il lavoro siti-dei-clienti', () => {
  it('dà gli indirizzi, cinque per giro, dentro i suoi cinque minuti', async () => {
    giro.chiamate = [];
    giro.esito = { spento: null, assegnati: [{ ordine: 'o1', dominio: 'raquel-cafe.vercel.app' }], senzaNome: [], daRiprovare: 0, chiaveRifiutata: false };
    const r = await chiama();
    expect(r.stato).toBe(200);
    expect(giro.chiamate).toHaveLength(1);
    expect(giro.chiamate[0]).toMatchObject({ quanti: 5 });
    expect((giro.chiamate[0] as { entroMs: number }).entroMs).toBeLessThanOrEqual(270_000);
  });
  it('senza la chiave è spento ma verde: è una scelta, non un guasto', async () => {
    giro.esito = { spento: 'manca la chiave SITI_VERCEL_TOKEN su Vercel', assegnati: [], senzaNome: [], daRiprovare: 0, chiaveRifiutata: false };
    expect((await chiama()).stato).toBe(200);
  });
  it('chiave rifiutata, 999zh mancante o nessun nome libero: rosso', async () => {
    for (const esito of [
      { spento: null, assegnati: [], senzaNome: [], daRiprovare: 0, chiaveRifiutata: true },
      { spento: 'manca la migrazione 999zh', assegnati: [], senzaNome: [], daRiprovare: 0, chiaveRifiutata: false },
      { spento: null, assegnati: [], senzaNome: ['o1'], daRiprovare: 0, chiaveRifiutata: false },
    ]) {
      giro.esito = esito;
      expect((await chiama()).stato, JSON.stringify(esito)).toBe(500);
    }
  });
});
