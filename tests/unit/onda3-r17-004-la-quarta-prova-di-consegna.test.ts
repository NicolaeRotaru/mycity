/**
 * onda3 R17-004 — LA CANCELLAZIONE DELL'ACCOUNT E LA SCADENZA DEI 90 GIORNI GUARDANO TUTTE LE COLONNE
 * DELLE PROVE DI CONSEGNA.
 *
 * `cancellaProveDiConsegna` (lib/account/cancellazione.ts) e la scadenza dei 90 giorni
 * (`foto_consegna_da_cancellare`) leggevano tre colonne di orders su quattro: `delivery_signature_url`
 * (migrations/024) oggi non la scrive nessuno, ma un file scritto lì restava in cod-proof dopo la
 * cancellazione dell'account e oltre i 90 giorni. Il passo degli orfani (lib/privacy/potature-
 * ritenzione.ts, COLONNE_PROVE) la guardava già: qui si prova che i tre elenchi dicono la stessa cosa.
 * La scadenza dei 90 giorni gira anche sul database vero ricostruito:
 * tests/sql/rls/onda3-r17-la-quarta-prova-scade.test.sql.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cancellaProveDiConsegna, COLONNE_DELLE_PROVE_DI_CONSEGNA } from '@/lib/account/cancellazione';

function fintoMondo(ordini: Array<Record<string, unknown>>) {
  const rimossi: Array<{ secchio: string; percorsi: string[] }> = [];
  const aggiornati: Array<{ valori: Record<string, unknown>; id: unknown }> = [];
  const colonneLette: string[] = [];
  const admin = {
    from(tabella: string) {
      if (tabella !== 'orders') throw new Error(`tabella inattesa: ${tabella}`);
      return {
        select: (colonne: string) => {
          colonneLette.push(...colonne.split(',').map((c) => c.trim()));
          return { eq: async () => ({ data: ordini, error: null }) };
        },
        update: (valori: Record<string, unknown>) => ({
          eq: async (_c: string, id: unknown) => {
            aggiornati.push({ valori, id });
            return { error: null };
          },
        }),
      };
    },
    storage: {
      from(secchio: string) {
        return {
          async remove(percorsi: string[]) {
            rimossi.push({ secchio, percorsi });
            return { error: null };
          },
        };
      },
    },
  };
  return { admin, rimossi, aggiornati, colonneLette };
}

const RADICE = process.cwd();

/** COLONNE_PROVE del passo degli orfani, letto dal sorgente (la costante non è esportata). */
function colonneDegliOrfani(): string[] {
  const sorgente = readFileSync(join(RADICE, 'lib', 'privacy', 'potature-ritenzione.ts'), 'utf8');
  const elenco = sorgente.match(/const COLONNE_PROVE = \[([^\]]+)\]/)?.[1] ?? '';
  return [...elenco.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

/** Le colonne che legge l'ultima definizione di foto_consegna_da_cancellare, nell'ordine in cui girano le migrazioni. */
function colonneDellaScadenza(): string[] {
  const cartella = join(RADICE, 'migrations');
  const file = readdirSync(cartella)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => (Buffer.from(a) < Buffer.from(b) ? -1 : Buffer.from(a) > Buffer.from(b) ? 1 : 0))
    .map((f) => readFileSync(join(cartella, f), 'utf8'))
    .filter((testo) => /CREATE OR REPLACE FUNCTION public\.foto_consegna_da_cancellare/.test(testo));
  const ultima = file.at(-1) ?? '';
  const corpo = ultima.slice(ultima.lastIndexOf('CREATE OR REPLACE FUNCTION public.foto_consegna_da_cancellare'));
  const elenco = corpo.match(/array_remove\(ARRAY\[([^\]]+)\]/)?.[1] ?? '';
  return [...elenco.matchAll(/o\.([a-z_]+)/g)].map((m) => m[1]);
}

describe('onda3 R17-004 · la quarta colonna delle prove di consegna', () => {
  it('cancellando l’account si toglie anche il file della firma della consegna, e la sua colonna', async () => {
    const { admin, rimossi, aggiornati, colonneLette } = fintoMondo([
      {
        id: 'ordine-1',
        cash_photo_url: null,
        delivery_photo_url: null,
        cash_signature_url: null,
        delivery_signature_url: 'fattorino-9/ordine-1/firma.png',
      },
    ]);

    const esito = await cancellaProveDiConsegna(admin as never, 'cliente-1');

    expect(colonneLette).toContain('delivery_signature_url');
    expect(rimossi, 'la firma resta in cod-proof dopo la cancellazione').toEqual([
      { secchio: 'cod-proof', percorsi: ['fattorino-9/ordine-1/firma.png'] },
    ]);
    expect(esito.rimossi).toBe(1);
    expect(aggiornati).toEqual([
      {
        id: 'ordine-1',
        valori: { cash_photo_url: null, delivery_photo_url: null, cash_signature_url: null, delivery_signature_url: null },
      },
    ]);
  });

  it('la cancellazione, il passo degli orfani e la scadenza dei 90 giorni guardano le stesse colonne', () => {
    const cancellazione = [...COLONNE_DELLE_PROVE_DI_CONSEGNA].sort();
    expect(colonneDegliOrfani().sort(), 'il passo degli orfani').toEqual(cancellazione);
    expect(colonneDellaScadenza().sort(), 'la scadenza dei 90 giorni (ultima foto_consegna_da_cancellare)').toEqual(cancellazione);
  });
});
