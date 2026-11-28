import { describe, it, expect, vi } from 'vitest';

/**
 * onda3 R04-004 — CHIUSO L'ACCOUNT, L'ABBONAMENTO IN CONTANTI NON RESTA «IN CORSO».
 *
 * L'abbonamento ai servizi pagato in contanti (migrazione 999) sblocca la pagina del negozio fino
 * alla disdetta. La cancellazione dell'account chiudeva gli abbonamenti Stripe (cancellando il
 * cliente) ma non quello in contanti: Admin → Preventivi col link continuava a dire «pagina
 * sbloccata · contanti da ritirare» per chi aveva chiesto di andarsene. Ora la cancellazione lo
 * ferma (stato `canceled`, la riga non si cancella), con la stessa funzione del pulsante di Admin,
 * prima del passo irreversibile. Un guasto lì non ferma la cancellazione: dopo, la riga sparisce
 * comunque col profilo (ON DELETE CASCADE).
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { cancellaAccount } from '@/lib/account/cancellazione';
import { fintoMondo } from './aiuti/finta-cancellazione-account';

const NEGOZIO = '22222222-2222-4222-8222-222222222222';

type Fermata = { valori: Record<string, unknown>; filtri: Array<[string, string, unknown]> };

/** Il finto mondo della cancellazione, con la tabella degli abbonamenti che risponde come PostgREST. */
function mondoConAbbonamento(opzioni: { guasto?: 'errore' | 'eccezione' } = {}) {
  const { admin, diario } = fintoMondo();
  const fermate: Fermata[] = [];
  const ordine: string[] = [];
  const fromVero = admin.from.bind(admin);
  const conAbbonamenti = {
    ...admin,
    from(tabella: string) {
      if (tabella !== 'abbonamenti_servizi') return fromVero(tabella);
      return {
        // Lettura degli abbonamenti Stripe (②ter): nessun cliente Stripe.
        select: () => ({ eq: async () => ({ data: [], error: null }) }),
        update(valori: Record<string, unknown>) {
          if (opzioni.guasto === 'eccezione') throw new Error('rete giù');
          const f: Fermata = { valori, filtri: [] };
          const q = {
            eq(c: string, v: unknown) { f.filtri.push(['eq', c, v]); return q; },
            in(c: string, v: unknown) { f.filtri.push(['in', c, v]); return q; },
            select: async () => {
              ordine.push('ferma-contanti');
              if (opzioni.guasto === 'errore') return { data: null, error: { message: 'timeout' } };
              fermate.push(f);
              return { data: [{ id: 'a1' }], error: null };
            },
          };
          return q;
        },
      };
    },
    auth: {
      admin: {
        ...admin.auth.admin,
        deleteUser: async (id: string) => {
          ordine.push('cancella-account');
          return (admin.auth.admin.deleteUser as unknown as (id: string) => Promise<unknown>)(id);
        },
      },
    },
  };
  return { admin: conAbbonamenti, diario, fermate, ordine };
}

describe('onda3 R04-004 · la chiusura dell account ferma l abbonamento in contanti', () => {
  it('lo ferma (canceled, non cancellato), solo quello in contanti in corso, prima del passo irreversibile', async () => {
    const m = mondoConAbbonamento();
    const esito = await cancellaAccount(m.admin as never, NEGOZIO);

    expect(esito.ok).toBe(true);
    expect(m.fermate, 'l abbonamento in contanti resta «in corso» e Admin lo mostra sbloccato').toHaveLength(1);
    expect(m.fermate[0].valori.stato).toBe('canceled');
    expect(m.fermate[0].filtri).toEqual(
      expect.arrayContaining([
        ['eq', 'seller_id', NEGOZIO],
        ['eq', 'origine', 'contanti'],
        ['in', 'stato', ['active', 'past_due']],
      ]),
    );
    expect(m.ordine, 'dopo il passo irreversibile la riga non c è più: va fermata prima').toEqual([
      'ferma-contanti',
      'cancella-account',
    ]);
  });

  it('se fermarlo non riesce la cancellazione va avanti lo stesso (la riga se ne va col profilo)', async () => {
    for (const guasto of ['errore', 'eccezione'] as const) {
      const m = mondoConAbbonamento({ guasto });
      const esito = await cancellaAccount(m.admin as never, NEGOZIO);
      expect(esito.ok, `con il guasto «${guasto}» la cancellazione si è fermata`).toBe(true);
      expect(m.ordine).toContain('cancella-account');
    }
  });
});
