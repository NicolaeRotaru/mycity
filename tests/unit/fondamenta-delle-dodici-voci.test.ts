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
  // Il conto vero (pagati per intero, meno rimborsi e spedizione) lo fa il database: si prova in
  // le-fondamenta-delle-undici-voci-nel-database.test.ts. Qui solo che il numero arrivi intero.
  it('il numero del database passa com’è, anche se arriva come testo di cifre', () => {
    expect(venditeOnlineDellAnnoCents(185_000)).toBe(185_000);
    expect(venditeOnlineDellAnnoCents('185000')).toBe(185_000);
    expect(venditeOnlineDellAnnoCents(0)).toBe(0);
  });

  it('se il numero non arriva, o non è un numero, «non lo so» e non zero', () => {
    expect(venditeOnlineDellAnnoCents(null)).toBeNull();
    expect(venditeOnlineDellAnnoCents({ incasso_nel_periodo_cents: 1000 })).toBeNull();
    expect(venditeOnlineDellAnnoCents('mille')).toBeNull();
    expect(venditeOnlineDellAnnoCents(Number.NaN)).toBeNull();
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

  it('si contano giorni di calendario, anche nella notte dell’ora legale (secondo collaudo, 4/12 notte)', () => {
    // 2026-03-29T22:30Z sono le 00:30 del 30/3 a Piacenza: ieri è il 29, non il 28.
    expect(giornoDiPiacenza(1, new Date('2026-03-29T22:30:00Z'))).toBe('2026-03-29');
    expect(giornoDiPiacenza(0, new Date('2026-03-29T22:30:00Z'))).toBe('2026-03-30');
    // 2026-10-25T22:30Z sono le 23:30 del 25/10 (ora solare dalle 3 di notte): ieri è il 24.
    expect(giornoDiPiacenza(1, new Date('2026-10-25T22:30:00Z'))).toBe('2026-10-24');
  });
});

/** Un client finto che risponde per tabella; ricorda i filtri chiesti. */
function clientFinto(date: Record<string, unknown>) {
  // Una tabella non indicata risponde vuota, senza errore.
  const risposte = new Proxy(date, { get: (t, k: string) => (k in t ? t[k] : { data: null, error: null }) });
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
  const chiamate: Array<[string, unknown]> = [];
  return {
    filtri,
    chiamate,
    client: {
      from: (t: string) => catena(t),
      rpc: (nome: string, arg?: unknown) => (chiamate.push([nome, arg]), Promise.resolve(nome === 'numeri_del_negozio' ? risposte.ordini : risposte.rpc)),
    } as never,
  };
}

const MANCA = { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } };

describe('la lettura delle fondamenta', () => {
  beforeEach(() => vi.mocked(logger.warn).mockClear());

  it('con tutte le tabelle legge tutto, filtrando sul negozio per nome', async () => {
    const { client, filtri, chiamate } = clientFinto({
      numeri_del_negozio_dichiarati: { data: { incasso_annuo_euro: 150000, linea_mbps: 50, persone_che_lavorano: 2 }, error: null },
      rpc: { data: 300_000, error: null },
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
    // Il conto delle vendite è quello che toglie i rimborsi, non quello del cruscotto (migrazione 126):
    // quello serve solo a sapere se il negozio ha già venduto.
    expect(chiamate).toEqual([['vendite_online_dell_anno', undefined], ['numeri_del_negozio', { p_seller: 'n1', p_giorni: 30 }]]);
  });

  // Collaudo del 4/12, sera: togliendo questi due filtri le prove restavano verdi.
  it('contano solo i collaboratori entrati, non gli inviti in attesa', async () => {
    const { client, filtri } = clientFinto({ collaboratori_del_negozio: { count: 0, error: null } });
    await leggiFondamenta(client, 'n1');
    expect(filtri).toContainEqual(['collaboratori_del_negozio', 'stato', 'attivo']);
  });

  it('il gestionale conta solo le vendite mandate dalla cassa, non quelle scritte a mano dal negozio', async () => {
    const { client, filtri } = clientFinto({ vendite_al_banco: { data: [], error: null } });
    await leggiFondamenta(client, 'n1');
    expect(filtri).toContainEqual(['vendite_al_banco', 'origine', 'cassa']);
    expect(filtri).toContainEqual(['strumenti_usati_dal_negozio', 'strumento', 'scheda_dalla_foto']);
  });

  it('prima della migrazione: niente modulo, ogni dato «non lo so», e nessun allarme nei log', async () => {
    const { client } = clientFinto({
      numeri_del_negozio_dichiarati: MANCA, strumenti_usati_dal_negozio: MANCA, collaboratori_del_negozio: { count: null, ...MANCA }, vendite_al_banco: MANCA,
      rpc: { data: 5_000, error: null },
    });
    const l = await leggiFondamenta(client, 'n1');
    expect(l.numeriDisponibili).toBe(false);
    expect(l.dichiarati).toBeNull();
    expect(l.fondamenta.collaboratoriAttivi).toBeNull();
    expect(l.fondamenta.gestionaleConCassa).toBeNull();
    expect(l.fondamenta.schedaDallaFotoUsata).toBeNull();
    expect(l.fondamenta.venditeOnlineAnnoCents).toBe(5_000);
    expect(l.numeriNonLetti, 'la tabella che manca non è una lettura caduta').toBe(false);
    expect(l.nonLette).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('una lettura rotta (non una tabella mancante) si annota e lascia «non lo so», non zero', async () => {
    const ROTTA = { data: null, count: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const { client } = clientFinto({
      numeri_del_negozio_dichiarati: ROTTA, strumenti_usati_dal_negozio: ROTTA, collaboratori_del_negozio: ROTTA, vendite_al_banco: ROTTA, rpc: ROTTA, ordini: ROTTA, orders: ROTTA,
    });
    const l = await leggiFondamenta(client, 'n1');
    expect(l.fondamenta).toEqual({ incassoAnnuoEuro: null, lineaMbps: null, personeCheLavorano: null, venditeOnlineAnnoCents: null, collaboratoriAttivi: null, gestionaleConCassa: null, schedaDallaFotoUsata: null });
    expect(l.numeriDisponibili).toBe(false);
    // Secondo collaudo, 4/12 notte: caduta non vuol dire «non ancora attiva», e la pagina lo deve sapere.
    expect(l.numeriNonLetti).toBe(true);
    expect(l.nonLette).toBe(true);
    expect(l.haVenduto).toBeNull();
    // Sei letture più gli ordini dei trenta giorni, letti quando la funzione non risponde.
    expect(vi.mocked(logger.warn).mock.calls.length).toBe(7);
  });

  it('se il negozio ha già venduto lo dice con la regola della dashboard: di sempre, o negli ultimi 30 giorni', async () => {
    const leggi = async (ordini: unknown) => (await leggiFondamenta(clientFinto({ ordini }).client, 'n1')).haVenduto;
    expect(await leggi({ data: { ordini_contati: 3, ordini_nel_periodo: 0 }, error: null })).toBe(true);
    expect(await leggi({ data: { ordini_contati: 0, ordini_nel_periodo: 0 }, error: null })).toBe(false);
    expect(await leggi({ data: { ordini_nel_periodo: 2 }, error: null })).toBe(true);
    expect(await leggi({ data: {}, error: null }), 'senza il conteggio di sempre, uno zero non vuol dire «mai»').toBeNull();
  });

  // Secondo collaudo, 4/12 notte: con la funzione in errore la dashboard contava 3 ordini e la pagina nessuno.
  it('se la funzione degli ordini non risponde, conta gli ordini dei trenta giorni come la dashboard', async () => {
    const ROTTA = { data: null, error: { code: '57014', message: 'timeout' } };
    const ordine = (payment_status: string, delivery_status: string) => ({
      total_price: 20, payment_status, delivery_status, payment_method: 'card', application_fee_cents: 0, shipping_cost: 0,
      delivery_fee_cents: 0, refunded_amount_cents: 0, wallet_applied_cents: 0, seller_payout_cents: null, seller_payout_reversed_cents: null,
      created_at: '2026-12-01T10:00:00Z',
    });
    const conTre = clientFinto({ ordini: ROTTA, orders: { data: [ordine('PAID', 'DELIVERED'), ordine('PAID', 'DELIVERED'), ordine('PAID', 'PENDING')], error: null } });
    const l = await leggiFondamenta(conTre.client, 'n1', new Date('2026-12-04T12:00:00Z'));
    expect(l.haVenduto).toBe(true);
    expect(l.nonLette).toBe(false);
    expect(conTre.filtri).toContainEqual(['orders', 'seller_id', 'n1']);
    const soloAnnullati = clientFinto({ ordini: ROTTA, orders: { data: [ordine('PAID', 'CANCELED')], error: null } });
    expect((await leggiFondamenta(soloAnnullati.client, 'n1')).haVenduto, 'un ordine annullato non è una vendita').toBeNull();
    const nienteDiNiente = clientFinto({ ordini: ROTTA, orders: ROTTA });
    const n = await leggiFondamenta(nienteDiNiente.client, 'n1');
    expect(n.haVenduto).toBeNull();
    expect(n.nonLette, 'cadute tutte e due le letture: la pagina avvisa').toBe(true);
  });

  it('vendite pagate nell’anno vogliono dire «ha venduto», anche se il conto degli ordini dice zero', async () => {
    const l = await leggiFondamenta(clientFinto({ rpc: { data: 30_000, error: null }, ordini: { data: {}, error: null } }).client, 'n1');
    expect(l.haVenduto).toBe(true);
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
