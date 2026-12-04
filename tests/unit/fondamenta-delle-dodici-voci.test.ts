import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 4/12/2026 — LE FONDAMENTA DELLE DODICI VOCI: I CONTI, LA LETTURA, L'USO DELLA SCHEDA DALLA FOTO.
 *
 * Il database vero si prova in le-fondamenta-delle-undici-voci-nel-database.test.ts. Qui: che i numeri
 * scritti male non entrino, che le vendite dell'anno si contino per difetto, che una lettura rotta
 * dica «non lo so» invece di uno zero, e che segnare un uso non fermi mai la risposta.
 */

const rpcFinta = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({ rpc: rpcFinta }) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const { controllaNumeriDichiarati, venditeOnlineDellAnnoCents, usataNellUltimoAnno, giornoDiPiacenza } = await import('@/lib/digitalizzazione/fondamenta');
const { leggiFondamenta } = await import('@/lib/digitalizzazione/leggi-fondamenta');
const { segnaSchedaDallaFoto } = await import('@/lib/digitalizzazione/strumenti-usati');
const { logger } = await import('@/lib/logger');

describe('i numeri che il negozio scrive', () => {
  it('passano interi e dentro i limiti; vuoto vuol dire «non lo dico»', () => {
    expect(controllaNumeriDichiarati({ incassoAnnuoEuro: 150000, lineaMbps: 100, personeCheLavorano: 3 })).toEqual({ ok: true, numeri: { incassoAnnuoEuro: 150000, lineaMbps: 100, personeCheLavorano: 3 } });
    expect(controllaNumeriDichiarati({ incassoAnnuoEuro: '', lineaMbps: null })).toEqual({ ok: true, numeri: { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null } });
    expect(controllaNumeriDichiarati(null)).toEqual({ ok: true, numeri: { incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null } });
  });

  it('decimali, testo, zero, negativi e numeri enormi no, ognuno col suo errore', () => {
    const e = controllaNumeriDichiarati({ incassoAnnuoEuro: 1.5, lineaMbps: '100', personeCheLavorano: 0 });
    expect(e.ok).toBe(false);
    if (!e.ok) expect(Object.keys(e.errori).sort()).toEqual(['incassoAnnuoEuro', 'lineaMbps', 'personeCheLavorano']);
    expect(controllaNumeriDichiarati({ incassoAnnuoEuro: 100_000_001 }).ok).toBe(false);
    expect(controllaNumeriDichiarati({ personeCheLavorano: -1 }).ok).toBe(false);
    expect(controllaNumeriDichiarati({ lineaMbps: Number.NaN }).ok).toBe(false);
  });
});

describe('le vendite dell’anno su MyCity', () => {
  it('si contano per difetto: dall’incasso del periodo si tolgono spedizioni e consegne di sempre', () => {
    expect(venditeOnlineDellAnnoCents({ incasso_nel_periodo_cents: 200_000, non_del_negozio_cents: 15_000 })).toBe(185_000);
    expect(venditeOnlineDellAnnoCents({ incasso_nel_periodo_cents: 1_000, non_del_negozio_cents: 5_000 })).toBe(0);
    expect(venditeOnlineDellAnnoCents({ incasso_nel_periodo_cents: 1_000 })).toBe(1_000);
  });

  it('se il numero non arriva, «non lo so» e non zero', () => {
    expect(venditeOnlineDellAnnoCents(null)).toBeNull();
    expect(venditeOnlineDellAnnoCents({ incasso_nel_periodo_cents: '1000' })).toBeNull();
  });

  it('«usata nell’ultimo anno»: 365 giorni sì, 366 no, una data storta no', () => {
    const adesso = new Date('2026-12-04T12:00:00Z');
    expect(usataNellUltimoAnno('2025-12-04T12:00:00Z', adesso)).toBe(true);
    expect(usataNellUltimoAnno('2025-12-03T11:00:00Z', adesso)).toBe(false);
    expect(usataNellUltimoAnno('boh', adesso)).toBe(false);
    expect(usataNellUltimoAnno(null, adesso)).toBe(false);
  });

  it('il giorno è quello di Piacenza', () => {
    expect(giornoDiPiacenza(0, new Date('2026-12-03T23:30:00Z'))).toBe('2026-12-04');
    expect(giornoDiPiacenza(30, new Date('2026-12-04T12:00:00Z'))).toBe('2026-11-04');
  });
});

/** Un client finto che risponde per tabella; ricorda i filtri chiesti. */
function clientFinto(risposte: Record<string, unknown>) {
  const filtri: Array<[string, string, unknown]> = [];
  const catena = (tabella: string) => {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'gte', 'limit']) c[m] = () => c;
    c.eq = (col: string, val: unknown) => {
      filtri.push([tabella, col, val]);
      return c;
    };
    c.maybeSingle = () => Promise.resolve(risposte[tabella]);
    c.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(risposte[tabella]).then(ok, ko);
    return c;
  };
  return {
    filtri,
    client: { from: (t: string) => catena(t), rpc: () => Promise.resolve(risposte.rpc) } as never,
  };
}

const MANCA = { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } };

describe('la lettura delle fondamenta', () => {
  beforeEach(() => vi.mocked(logger.warn).mockClear());

  it('con tutte le tabelle legge tutto, filtrando sul negozio per nome', async () => {
    const { client, filtri } = clientFinto({
      numeri_del_negozio_dichiarati: { data: { incasso_annuo_euro: 150000, linea_mbps: 50, persone_che_lavorano: 2 }, error: null },
      rpc: { data: { incasso_nel_periodo_cents: 300_000, non_del_negozio_cents: 0 }, error: null },
      strumenti_usati_dal_negozio: { data: { ultimo_uso: '2026-12-01T10:00:00Z' }, error: null },
      collaboratori_del_negozio: { count: 1, error: null },
      vendite_al_banco: { data: [], error: null },
    });
    const l = await leggiFondamenta(client, 'n1', new Date('2026-12-04T12:00:00Z'));
    expect(l.numeriDisponibili).toBe(true);
    expect(l.fondamenta).toEqual({ incassoAnnuoEuro: 150000, lineaMbps: 50, personeCheLavorano: 2, venditeOnlineAnnoCents: 300_000, collaboratoriAttivi: 1, gestionaleConCassa: false, schedaDallaFotoUsata: true });
    for (const t of ['numeri_del_negozio_dichiarati', 'strumenti_usati_dal_negozio', 'collaboratori_del_negozio', 'vendite_al_banco']) {
      expect(filtri, `${t} senza il filtro sul negozio`).toContainEqual([t, 'seller_id', 'n1']);
    }
  });

  it('prima della migrazione: niente modulo, ogni dato «non lo so», e nessun allarme nei log', async () => {
    const { client } = clientFinto({
      numeri_del_negozio_dichiarati: MANCA, strumenti_usati_dal_negozio: MANCA, collaboratori_del_negozio: { count: null, ...MANCA }, vendite_al_banco: MANCA,
      rpc: { data: { incasso_nel_periodo_cents: 5_000 }, error: null },
    });
    const l = await leggiFondamenta(client, 'n1');
    expect(l.numeriDisponibili).toBe(false);
    expect(l.dichiarati).toBeNull();
    expect(l.fondamenta.collaboratoriAttivi).toBeNull();
    expect(l.fondamenta.gestionaleConCassa).toBeNull();
    expect(l.fondamenta.schedaDallaFotoUsata).toBeNull();
    expect(l.fondamenta.venditeOnlineAnnoCents).toBe(5_000);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('una lettura rotta (non una tabella mancante) si annota e lascia «non lo so», non zero', async () => {
    const ROTTA = { data: null, count: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const { client } = clientFinto({
      numeri_del_negozio_dichiarati: ROTTA, strumenti_usati_dal_negozio: ROTTA, collaboratori_del_negozio: ROTTA, vendite_al_banco: ROTTA, rpc: ROTTA,
    });
    const l = await leggiFondamenta(client, 'n1');
    expect(l.fondamenta).toEqual({ incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null, venditeOnlineAnnoCents: null, collaboratoriAttivi: null, gestionaleConCassa: null, schedaDallaFotoUsata: null });
    expect(l.numeriDisponibili).toBe(false);
    expect(vi.mocked(logger.warn).mock.calls.length).toBe(5);
  });
});

describe('segnare un uso della scheda dalla foto', () => {
  beforeEach(() => {
    rpcFinta.mockReset();
    vi.mocked(logger.warn).mockClear();
  });

  it('chiama la funzione del database col negozio e lo strumento', async () => {
    rpcFinta.mockResolvedValue({ error: null });
    await segnaSchedaDallaFoto('n1');
    expect(rpcFinta).toHaveBeenCalledWith('segna_strumento_usato', { p_seller: 'n1', p_strumento: 'scheda_dalla_foto' });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('se il database non risponde, dopo due secondi lascia andare la risposta e lo annota', async () => {
    vi.useFakeTimers();
    rpcFinta.mockReturnValue(new Promise(() => {}));
    const fatto = segnaSchedaDallaFoto('n1');
    await vi.advanceTimersByTimeAsync(2_001);
    await expect(fatto).resolves.toBeUndefined();
    vi.useRealTimers();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('un errore, anche lanciato, non sale mai; la funzione che non c’è ancora non si annota', async () => {
    rpcFinta.mockImplementation(() => { throw new Error('rete'); });
    await expect(segnaSchedaDallaFoto('n1')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    rpcFinta.mockReset();
    rpcFinta.mockResolvedValue({ error: { code: 'PGRST202', message: 'Could not find the function' } });
    await segnaSchedaDallaFoto('n1');
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
