import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ONDA 3 · R11-009 (la parte che non dipende da una scelta) — IL RIPIEGO DELLA 124 DICE LA DIAGNOSI GIUSTA.
 *
 * Un PGRST204 che nomina una colonna della 124 lo dà PostgREST dalla sua memoria dello schema. In produzione la
 * 124 c'è: allora vuol dire memoria rimasta indietro, e `conRipiegoSchema` scrive senza `gross_total_cents` o
 * senza il tentativo del bonifico. Prima lo annotava come semplice avviso, «migrazione 124 non ancora applicata»:
 * una perdita sui soldi passava per una migrazione mancante. Casi (dato → atteso):
 *  · PGRST204 su gross_total_cents (o su un tentativo) → errore nel registro (Sentry), con la colonna, la parola
 *    «memoria» e il rimedio (NOTIFY pgrst); il ripiego resta com'era (si scrive senza);
 *  · 42703 (colonna che il database non ha davvero) o PGRST204 su una colonna della 126 → avviso, come prima.
 * Se il ripiego su PGRST204 vada spento del tutto è la domanda della voce: qui non cambia.
 */

const registro = vi.hoisted(() => ({ errori: [] as Array<[string, Record<string, unknown>]>, avvisi: [] as Array<[string, Record<string, unknown>]> }));
vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn((m: string, d: Record<string, unknown>) => { registro.errori.push([m, d]); }),
    warn: vi.fn((m: string, d: Record<string, unknown>) => { registro.avvisi.push([m, d]); }),
    info: vi.fn(),
  },
}));

const { CAMPI_124, conRipiegoSchema, senzaCampi } = await import('@/lib/db/migrazione-124');

const fuoriCache = (colonna: string) => ({ code: 'PGRST204', details: null, hint: null, message: `Could not find the '${colonna}' column of 'orders' in the schema cache` });

/** Una scrittura che PostgREST rifiuta per quella colonna, e che senza i campi della 124 passa. */
async function scriviCon(errore: Record<string, unknown>) {
  const scritture: Array<Record<string, unknown>> = [];
  const scrivi = async (v: Record<string, unknown>) => {
    scritture.push(v);
    return 'gross_total_cents' in v ? { data: null, error: errore } : { data: [{ id: 'o1' }], error: null };
  };
  const valori = { total_price: 15, gross_total_cents: 1500 };
  const esito = await conRipiegoSchema('prova R11-009', () => scrivi(valori), () => scrivi(senzaCampi(valori, CAMPI_124)));
  return { esito, scritture };
}

beforeEach(() => {
  registro.errori = [];
  registro.avvisi = [];
});

describe('R11-009 — PGRST204 su una colonna della 124', () => {
  it('si grida come errore con la diagnosi giusta, e il ripiego resta', async () => {
    const { esito, scritture } = await scriviCon(fuoriCache('gross_total_cents'));
    expect(esito.error).toBeNull();
    expect(scritture).toHaveLength(2);
    expect(registro.errori).toHaveLength(1);
    const [messaggio, dati] = registro.errori[0];
    expect(messaggio).toContain('memoria dello schema');
    expect(messaggio).toContain("NOTIFY pgrst, 'reload schema'");
    expect(messaggio).not.toContain('non ancora applicata');
    expect(dati).toMatchObject({ dove: 'prova R11-009', codice: 'PGRST204', colonne: ['gross_total_cents'] });
    expect(registro.avvisi).toHaveLength(0);
  });

  it('vale anche per i tentativi del bonifico, colonna per colonna', async () => {
    await scriviCon(fuoriCache('rider_payout_tentativo'));
    expect(registro.errori[0]?.[1]).toMatchObject({ colonne: ['rider_payout_tentativo'] });
  });

  it('una colonna che il database non ha davvero (42703), o una della 126, resta un avviso', async () => {
    await scriviCon({ code: '42703', message: 'column "gross_total_cents" does not exist' });
    await scriviCon(fuoriCache('payout_claimed_at'));
    expect(registro.errori).toHaveLength(0);
    expect(registro.avvisi.map(([m]) => m)).toEqual([
      '[db] migrazione 124 non ancora applicata: proseguo senza i campi nuovi',
      '[db] migrazione 124 non ancora applicata: proseguo senza i campi nuovi',
    ]);
  });
});
