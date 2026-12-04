/**
 * R02-009 — Chi chiede di cancellare l'account non deve restare con la vetrina svuotata e l'account
 * ancora vivo.
 *
 * Il fornaio chiede di sparire. La notte la cancellazione toglieva logo, foto dei prodotti e storie
 * dai secchi pubblici (passo ②) PRIMA di chiudere l'account (passo ③). Se la chiusura falliva
 * («Database error deleting user»), l'account restava vivo, la richiesta si poteva annullare, e la
 * vetrina restava senza logo e senza foto: niente le rimette a posto.
 *
 * Adesso le cartelle pubbliche della persona (`products/<utente>/`, `stories/<utente>/`) si svuotano
 * solo dopo che l'account è sparito: il loro indirizzo dipende solo dall'identificativo, non serve il
 * legame nel database. Se dopo la chiusura lo storage dice di no, non c'è più una richiesta da
 * ritentare: lo si dice agli amministratori, con le cartelle da svuotare a mano.
 *
 * Finto database in memoria (tests/unit/aiuti/finto-giro-notturno.ts), nessuna chiamata vera.
 */
import { describe, it, expect, vi } from 'vitest';
import { fintoGiroNotturno } from './aiuti/finto-giro-notturno';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), spesa: vi.fn() },
}));

import { cancellaAccount } from '@/lib/account/cancellazione';

const IL_FORNO = 'f0000000-0000-4000-8000-0000000000aa';
const LOGO = `${IL_FORNO}/logos/logo.png`;
const PANE = `${IL_FORNO}/products/pane-casereccio.jpg`;
const STORIA = `${IL_FORNO}/storia.jpg`;
const PACCO = `${IL_FORNO}/returns/ordine-1/pacco.jpg`;

function ilMondo(opzioni: { chiusura?: 'riesce' | 'fallisce'; vetrinaDopoNonSiLegge?: boolean } = {}) {
  const giro = fintoGiroNotturno({
    tabelle: {
      profiles: [
        { id: 'admin-1', role: 'admin' },
        { id: IL_FORNO, role: 'seller', store_name: 'Il Forno' },
      ],
      notifications: [],
      cod_reconciliations: [],
    },
    secchi: {
      products: {
        [IL_FORNO]: [
          { name: 'logos', id: null },
          { name: 'products', id: null },
          { name: 'returns', id: null },
        ],
        [`${IL_FORNO}/logos`]: [{ name: 'logo.png', id: 'f-logo' }],
        [`${IL_FORNO}/products`]: [{ name: 'pane-casereccio.jpg', id: 'f-pane' }],
        [`${IL_FORNO}/returns`]: [{ name: 'ordine-1', id: null }],
        [`${IL_FORNO}/returns/ordine-1`]: [{ name: 'pacco.jpg', id: 'f-pacco' }],
      },
      stories: { [IL_FORNO]: [{ name: 'storia.jpg', id: 'f-storia' }] },
    },
  });
  let chiuso = false;
  const storage = giro.admin.storage;
  const admin = {
    ...giro.admin,
    storage: {
      from: (secchio: string) => {
        const vero = storage.from(secchio);
        if (secchio !== 'products' || !opzioni.vetrinaDopoNonSiLegge) return vero;
        return {
          ...vero,
          list: async (prefisso: string, o?: { limit?: number; offset?: number }) =>
            chiuso ? { data: null, error: { message: 'permission denied' } } : vero.list(prefisso, o),
        };
      },
    },
    auth: {
      admin: {
        ...giro.admin.auth.admin,
        deleteUser: async () => {
          giro.diario.push({ op: 'rpc', nome: 'deleteUser' });
          if (opzioni.chiusura === 'fallisce') return { error: { message: 'Database error deleting user', status: 500 } };
          chiuso = true;
          return { error: null };
        },
      },
    },
  };
  const rimossi = () =>
    giro.diario.flatMap((v, i) => (v.op === 'file-rimossi' ? v.percorsi.map((p) => ({ percorso: p, quando: i })) : []));
  const quandoChiude = () => giro.diario.findIndex((v) => v.op === 'rpc' && v.nome === 'deleteUser');
  return { giro, admin: admin as never, rimossi, quandoChiude };
}

describe('R02-009 · la vetrina si svuota solo quando l’account è sparito davvero', () => {
  it('se la chiusura dell’account fallisce, logo, foto dei prodotti e storie restano al loro posto', async () => {
    const m = ilMondo({ chiusura: 'fallisce' });

    const esito = await cancellaAccount(m.admin, IL_FORNO);

    expect(esito.ok).toBe(false);
    expect(esito.errore).toContain('non è stato cancellato');
    const tolti = m.rimossi().map((r) => r.percorso);
    expect(tolti, 'l’account è ancora vivo ma la vetrina è già senza logo, foto e storie').not.toContain(LOGO);
    expect(tolti).not.toContain(PANE);
    expect(tolti).not.toContain(STORIA);
  });

  it('se la chiusura riesce, la vetrina si svuota tutta, e dopo la chiusura', async () => {
    const m = ilMondo();

    const esito = await cancellaAccount(m.admin, IL_FORNO);

    expect(esito.ok).toBe(true);
    expect(esito.erroriFile).toEqual([]);
    const chiusura = m.quandoChiude();
    expect(chiusura).toBeGreaterThanOrEqual(0);
    for (const file of [LOGO, PANE, STORIA]) {
      const tolto = m.rimossi().find((r) => r.percorso === file);
      expect(tolto, `${file} resta nel secchio pubblico`).toBeDefined();
      expect(tolto!.quando, `${file} è stato tolto prima di chiudere l’account`).toBeGreaterThan(chiusura);
    }
    // La foto vecchia di un reso (etichetta con nome e indirizzo) non è vetrina: va via prima, come sempre.
    const pacco = m.rimossi().find((r) => r.percorso === PACCO);
    expect(pacco).toBeDefined();
    expect(pacco!.quando).toBeLessThan(chiusura);
  });

  it('se dopo la chiusura lo storage dice di no, lo sanno gli amministratori, con le cartelle da svuotare', async () => {
    const m = ilMondo({ vetrinaDopoNonSiLegge: true });

    const esito = await cancellaAccount(m.admin, IL_FORNO);

    expect(esito.ok, 'l’account è cancellato: la promessa è mantenuta').toBe(true);
    expect(esito.erroriFile.some((e) => e.startsWith('products:'))).toBe(true);
    const avvisi = m.giro.notifiche();
    expect(avvisi, 'nessuno sa che le foto del negozio cancellato restano online').toHaveLength(1);
    expect(String(avvisi[0].body)).toContain(`products/${IL_FORNO}/`);
    expect(String(avvisi[0].body)).toContain(`stories/${IL_FORNO}/`);
  });
});
