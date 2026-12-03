import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 3/12/2026 — Admin → Prodotti da inserire (app/api/admin/prodotti-da-inserire/route.ts). Casi (dato → atteso):
 *  · tre negozi «Solo MyCity»: appuntamento che deve venire, nessun appuntamento, appuntamento passato → in
 *    quest'ordine; il primo porta le risposte e i prodotti in vendita, gli altri `null` e 0;
 *  · un'attività archiviata (archivio aperto, 999zi) → non c'è;
 *  · più di 1000 prodotti in vendita (PostgREST ne dà 1000 per volta) → contati tutti, leggendo a pagine;
 *  · la vetrina si apre solo per i negozi approvati: `approvato` lo dice;
 *  · senza le colonne delle risposte (999zl non applicata) la lista si apre lo stesso, senza risposte;
 *  · il conteggio dei prodotti che cade → `null` («non contati»), mai 0;
 *  · Nicola scrive le risposte: valide → salvate; con la domenica → rifiutate senza scrivere.
 */

const stato = vi.hoisted(() => ({
  prodottiOltre: 0,
  erroreRisposte: null as null | { message: string },
  erroreProdotti: null as null | { message: string },
  scritte: [] as Record<string, unknown>[],
  filtri: [] as unknown[][],
}));

vi.mock('@/lib/api/middleware', () => ({
  withAdminAuth: (gestore: (ctx: Record<string, unknown>) => unknown) => (req: Request) => gestore({ req, user: { id: 'admin-1' } }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/supabase/server', () => {
  const risultato = (data: unknown, error: unknown = null) => Promise.resolve({ data, error });
  return {
    getAdminSupabase: () => ({
      from: (t: string) => ({
        update: (v: Record<string, unknown>) => {
          stato.scritte.push(v);
          return { eq: (...filtro: unknown[]) => { stato.filtri.push(filtro); return { select: () => risultato([{ seller_id: 'a' }]) }; } };
        },
        select: (colonne: string) => {
          if (t === 'preventivi_con_codice' && colonne.startsWith('seller_id, accettato_il')) {
            return { eq: () => ({ is: () => ({ order: () => ({ limit: () => risultato([
              { seller_id: 'passato-1', accettato_il: '2026-12-03T10:00:00Z', profiles: { store_name: 'Forno Passato', store_address: null, is_approved: true } },
              { seller_id: 'senza-1', accettato_il: '2026-12-02T10:00:00Z', profiles: { store_name: 'Bar Senza', store_address: null, is_approved: false } },
              { seller_id: 'archiviata-1', accettato_il: '2026-12-02T09:00:00Z', profiles: { store_name: 'Chiusa', store_address: null, is_approved: true } },
              { seller_id: 'con-1', accettato_il: '2026-12-01T10:00:00Z', profiles: { store_name: 'Fiori di Ada', store_address: 'Via Roma 1, Piacenza', is_approved: true } },
            ]) }) }) }) };
          }
          if (t === 'attivita_archiviate') {
            return { in: () => ({ is: () => ({ limit: () => risultato([{ id_attivita: 'archiviata-1' }]) }) }) };
          }
          if (t === 'preventivi_con_codice' && colonne === 'seller_id, visita_il') {
            return { in: () => ({ limit: () => risultato([
              { seller_id: 'con-1', visita_il: '2099-12-07T09:00:00.000Z' },
              { seller_id: 'senza-1', visita_il: null },
              { seller_id: 'passato-1', visita_il: '2020-11-28T09:00:00.000Z' },
            ]) }) };
          }
          if (t === 'preventivi_con_codice') {
            return { in: () => ({ limit: () => (stato.erroreRisposte ? risultato(null, stato.erroreRisposte) : risultato([
              { seller_id: 'con-1', prodotti_stimati: '21-50', giorni_disponibili: ['lun', 'mer'], momenti_disponibili: ['mattina'] },
              { seller_id: 'senza-1', prodotti_stimati: null, giorni_disponibili: null, momenti_disponibili: null },
            ])) }) };
          }
          if (t === 'products') {
            // Come PostgREST: al massimo 1000 righe per lettura, la pagina la dice `range`.
            const tutti = [...Array(3 + stato.prodottiOltre)].map(() => ({ seller_id: 'con-1' }));
            return { eq: () => ({ in: () => ({ order: () => ({
              range: (da: number, a: number) => (stato.erroreProdotti ? risultato(null, stato.erroreProdotti) : risultato(tutti.slice(da, Math.min(a + 1, da + 1000)))),
            }) }) }) };
          }
          throw new Error(`tabella inattesa ${t} ${colonne}`);
        },
      }),
    }),
  };
});

import { GET, POST } from '@/app/api/admin/prodotti-da-inserire/route';

const leggi = async () => (await (GET as unknown as (r: Request) => Promise<Response>)(new Request('https://mycity.example/api/admin/prodotti-da-inserire'))).json();
const scrivi = (corpo: unknown) =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('https://mycity.example/api/admin/prodotti-da-inserire', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) }),
  );

beforeEach(() => { stato.prodottiOltre = 0; stato.erroreRisposte = null; stato.erroreProdotti = null; stato.scritte = []; stato.filtri = []; });

describe('i negozi da riempire', () => {
  it('prima l appuntamento che deve venire, poi chi non ce l ha, in fondo quello passato; le archiviate no', async () => {
    const corpo = await leggi();
    expect(corpo.ok).toBe(true);
    expect(corpo.data.map((r: { negozio: string }) => r.negozio)).toEqual(['Fiori di Ada', 'Bar Senza', 'Forno Passato']);
    expect(corpo.data[0]).toMatchObject({
      visitaIl: '2099-12-07T09:00:00.000Z',
      indirizzo: 'Via Roma 1, Piacenza',
      approvato: true,
      disponibilita: { prodotti: '21-50', giorni: ['lun', 'mer'], momenti: ['mattina'] },
      prodottiInseriti: 3,
    });
    expect(corpo.data[1]).toMatchObject({ visitaIl: null, approvato: false, disponibilita: null, prodottiInseriti: 0 });
  });

  it('oltre 1000 prodotti in vendita li conta tutti, a pagine', async () => {
    stato.prodottiOltre = 1500;
    const corpo = await leggi();
    expect(corpo.data[0].prodottiInseriti).toBe(1503);
  });

  it('senza le colonne delle risposte la lista si apre lo stesso', async () => {
    stato.erroreRisposte = { message: 'column preventivi_con_codice.prodotti_stimati does not exist' };
    const corpo = await leggi();
    expect(corpo.ok).toBe(true);
    expect(corpo.data.every((r: { disponibilita: unknown }) => r.disponibilita === null)).toBe(true);
  });

  it('se il conteggio dei prodotti cade non si scrive 0', async () => {
    stato.erroreProdotti = { message: 'timeout' };
    const corpo = await leggi();
    expect(corpo.data.map((r: { prodottiInseriti: unknown }) => r.prodottiInseriti)).toEqual([null, null, null]);
  });
});

describe('Nicola scrive le risposte', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('valide: salvate', async () => {
    const r = await scrivi({ sellerId: id, disponibilita: { prodotti: 'oltre-100', giorni: ['sab'], momenti: ['sera'] } });
    expect(r.status).toBe(200);
    expect(stato.scritte).toEqual([{ prodotti_stimati: 'oltre-100', giorni_disponibili: ['sab'], momenti_disponibili: ['sera'] }]);
    // Solo il preventivo di quel negozio: senza il filtro la scrittura toccherebbe tutti (collaudo del 3/12).
    expect(stato.filtri).toEqual([['seller_id', id]]);
  });

  it('con la domenica: rifiutate, niente scritto', async () => {
    const r = await scrivi({ sellerId: id, disponibilita: { prodotti: 'fino-20', giorni: ['dom'], momenti: ['sera'] } });
    expect(r.status).toBe(400);
    expect(stato.scritte).toEqual([]);
  });
});
