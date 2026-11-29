/**
 * onda3 R17-005 — QUANDO UN NEGOZIO CANCELLA L'ACCOUNT, LOGO, FOTO DELLA VETRINA E DEI PRODOTTI E
 * STORIE NON RESTANO NEI SECCHI PUBBLICI.
 *
 * Le regole dello storage fanno caricare ogni file nella cartella `<utente>/` di chi carica, anche nei
 * secchi pubblici `products` (logo, copertina, vetrina, sito del negozio, prodotti, avatar, resi) e
 * `stories` (le storie del negozio). La cancellazione svuotava kyc-docs, cod-proof e reviews, e di
 * products la sola sottocartella dei resi: il logo con la faccia del fornaio restava all'indirizzo
 * pubblico. Adesso si svuota la cartella intera della persona nei due secchi pubblici, e un guardiano
 * confronta l'elenco con le regole dei magazzini (lib/storage/regole-secchi.ts).
 *
 * Storage finto in memoria, che si comporta come quello vero: `list` dà i figli diretti (le cartelle
 * con id nullo), `remove` toglie i file.
 */
import { describe, it, expect } from 'vitest';
import {
  CARTELLE_PERSONALI_NEI_SECCHI_PUBBLICI,
  SECCHI_CON_FILE_PERSONALI,
  cancellaFilePersonali,
} from '@/lib/account/cancellazione';
import { secchiConRegola } from '@/lib/storage/regole-secchi';

function magazzinoFinto(contenuto: Record<string, string[]>, guasti: Record<string, string> = {}) {
  const file = new Map(Object.entries(contenuto).map(([s, l]) => [s, new Set(l)]));
  const admin = {
    storage: {
      from: (secchio: string) => ({
        list: async (prefisso: string, opzioni?: { limit?: number; offset?: number }) => {
          if (guasti[secchio]) return { data: null, error: { message: guasti[secchio] } };
          const p = `${prefisso.replace(/\/+$/, '')}/`;
          const figli = new Map<string, string | null>();
          for (const f of file.get(secchio) ?? []) {
            if (!f.startsWith(p)) continue;
            const [testa, ...resto] = f.slice(p.length).split('/');
            figli.set(testa, resto.length ? null : `id-${f}`);
          }
          const voci = [...figli].sort(([a], [b]) => a.localeCompare(b)).map(([name, id]) => ({ name, id }));
          const da = opzioni?.offset ?? 0;
          return { data: voci.slice(da, da + (opzioni?.limit ?? 100)), error: null };
        },
        remove: async (percorsi: string[]) => {
          for (const x of percorsi) file.get(secchio)?.delete(x);
          return { data: [], error: null };
        },
      }),
    },
  };
  const restano = (secchio: string) => [...(file.get(secchio) ?? [])].sort();
  return { admin: admin as never, restano };
}

const IL_FORNO = 'f0000000-0000-4000-8000-000000000001';
const UN_ALTRO = 'a0000000-0000-4000-8000-000000000002';

describe('onda3 R17-005 · la cancellazione svuota la cartella del negozio nei secchi pubblici', () => {
  it('logo, vetrina, sito, prodotti e storie del negozio cancellato spariscono; staff e altri negozi restano', async () => {
    const m = magazzinoFinto({
      products: [
        `${IL_FORNO}/logos/1700000000000-ab12cd.png`,
        `${IL_FORNO}/store-media/1700000000001-ef34gh.jpg`,
        `${IL_FORNO}/site/1700000000002-ij56kl.jpg`,
        `${IL_FORNO}/products/prodotto-9/1700000000003-mn78op.webp`,
        `${IL_FORNO}/returns/ordine-1/pacco.jpg`,
        'home/banner-natale.jpg',
        `${UN_ALTRO}/logos/logo.png`,
      ],
      stories: [`${IL_FORNO}/1700000000004.jpg`, `${IL_FORNO}/1700000000005.jpg`, `${UN_ALTRO}/1700000000006.jpg`],
    });

    const esito = await cancellaFilePersonali(m.admin, IL_FORNO);

    expect(esito.errori).toEqual([]);
    expect(m.restano('products'), 'il logo e le foto del banco restano all’indirizzo pubblico').toEqual([
      `${UN_ALTRO}/logos/logo.png`,
      'home/banner-natale.jpg',
    ].sort());
    expect(m.restano('stories'), 'le storie del negozio cancellato restano nel secchio pubblico').toEqual([
      `${UN_ALTRO}/1700000000006.jpg`,
    ]);
    expect(esito.rimossi).toBe(7);
  });

  it('un magazzino che nel progetto non c’è non ferma la cancellazione: non ha file da togliere', async () => {
    const m = magazzinoFinto(
      { products: [`${IL_FORNO}/logos/logo.png`] },
      { stories: 'Bucket not found' },
    );

    const esito = await cancellaFilePersonali(m.admin, IL_FORNO);

    expect(esito.errori).toEqual([]);
    expect(m.restano('products')).toEqual([]);
  });

  it('ogni altro errore dell’elenco resta un errore (e la cancellazione si ferma al ②bis)', async () => {
    const m = magazzinoFinto({ products: [`${IL_FORNO}/logos/logo.png`] }, { stories: 'permission denied' });

    const esito = await cancellaFilePersonali(m.admin, IL_FORNO);

    expect(esito.errori.some((e) => e.startsWith('stories:'))).toBe(true);
  });

  it('il guardiano: ogni magazzino con la cartella per persona viene svuotato per intero alla cancellazione', () => {
    const interi = new Set<string>([
      ...(SECCHI_CON_FILE_PERSONALI as readonly string[]),
      ...CARTELLE_PERSONALI_NEI_SECCHI_PUBBLICI.filter((c) => c.cartella === '').map((c) => c.secchio),
    ]);
    // Le regole dei magazzini (lib/storage/regole-secchi.ts): in tutti la prima cartella è chi carica.
    const fuori = secchiConRegola()
      .map((r) => r.nome)
      .filter((nome) => !interi.has(nome));
    expect(fuori, 'magazzini con la cartella per persona che la cancellazione non svuota').toEqual([]);
  });
});
