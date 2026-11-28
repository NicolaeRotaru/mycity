import { describe, it, expect, vi } from 'vitest';

/**
 * Onda 3 · R06-012 — DUE RIFIUTI NELLO STESSO ISTANTE IN UN CARRELLO DI TRE NEGOZI.
 *
 * Pane (15 €), frutta (12 €) e carne (10 €), pagati insieme. Pane e frutta se ne vanno a pochi
 * millisecondi: tutti e due prendono il turno (CANCELED) prima che uno dei due rifaccia la consegna del
 * carrello. Ognuno leggeva l'altro «annullato» ma con la consegna e il fattorino ancora da negozio
 * vivo: il conto scritto non era più quello della regola, nessuno spostava niente, tutti e due
 * rendevano pieno, e la carne restava con 1 € di consegna e 1 € al fattorino per un giro intero (da
 * sola deve pagare la consegna di un carrello di un negozio, e il fattorino deve prendere il compenso
 * pieno).
 *
 * Il buco stava nel «segno» (il fattorino a 0 scritto per primo) su un ordine ancora vivo: l'altro
 * annullo lo leggeva come un negozio vivo fuori regola e non toccava niente. Oggi ogni strada prende il
 * turno PRIMA del giro (lib/ordini/annulla.ts:387-417 sulla carta, R06-011 dell'onda 2; :498-558 sui
 * contanti, R131; app/api/cron/expire-stale-orders/route.ts:278-290): chi rifà il giro trova l'altro già
 * annullato, e il conto dopo un annullo si riconosce anche con la consegna sotto la regola
 * (lib/ordini/prezzi.ts:480). Mancava la prova a tre negozi: eccola, con e senza la transazione della
 * 620 (finta in ./riparazione-r05-giro-in-transazione.ts) e con la carne in ogni posto del carrello.
 * Se un giorno il turno tornasse DOPO il giro (gli ordini ancora NEW mentre si rifà la consegna), la
 * carne resterebbe a 1 € e 1 € e questa prova diventa rossa. Dati finti.
 */

vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { ricalcolaLaConsegnaDelGiro } from '@/lib/ordini/annulla';
import { prezziDelCarrello } from '@/lib/ordini/prezzi';
import { finto, carrello, ingressi } from './carrello-finto';
import { conLaFunzioneDelGiro } from './riparazione-r05-giro-in-transazione';

type Riga = Record<string, unknown>;
const cent = (r: Riga) => Math.round(Number(r.total_price) * 100);

function treNegozi(ordine: string[] = ['pane', 'frutta', 'carne'], merci = [1500, 1200, 1000], applicata = true) {
  const db = conLaFunzioneDelGiro(finto({ orders: carrello(ordine, merci, 'card') }), { applicata });
  const riga = (id: string) => db.tabelle.orders.find((r) => r.id === id)!;
  const totalePrima = db.tabelle.orders.reduce((s, r) => s + cent(r), 0);
  return { db, riga, totalePrima };
}

/** La carne, rimasta sola: la consegna e il compenso di un carrello di un negozio solo. */
const carneDaSola = prezziDelCarrello(ingressi([1000])).gruppi[0];

describe('Onda 3 · R06-012 — due rifiuti insieme in un carrello di tre negozi', () => {
  it.each([
    ['pane prima', ['pane', 'frutta'], ['pane', 'frutta', 'carne'], true],
    ['frutta prima', ['frutta', 'pane'], ['pane', 'frutta', 'carne'], true],
    ['carne in testa', ['pane', 'frutta'], ['carne', 'pane', 'frutta'], true],
    ['carne in mezzo', ['frutta', 'pane'], ['pane', 'carne', 'frutta'], true],
    ['senza la 620, pane prima', ['pane', 'frutta'], ['pane', 'frutta', 'carne'], false],
    ['senza la 620, carne in testa', ['pane', 'frutta'], ['carne', 'pane', 'frutta'], false],
  ] as const)(
    '%s: la carne resta col conto di un negozio solo, e i soldi tornano giusti',
    async (_nome, [primo, secondo], ordine, applicata) => {
      const merci = ordine.map((n) => ({ pane: 1500, frutta: 1200, carne: 1000 })[n]!);
      const { db, riga, totalePrima } = treNegozi([...ordine], merci, applicata);
      const adesso = new Date().toISOString();
      // Tutti e due hanno già preso il turno (lib/ordini/annulla.ts, R06-011): CANCELED, giro non ancora rifatto.
      Object.assign(riga('pane'), { delivery_status: 'CANCELED', canceled_at: adesso });
      Object.assign(riga('frutta'), { delivery_status: 'CANCELED', canceled_at: adesso });

      const [g1, g2] = await Promise.all([
        ricalcolaLaConsegnaDelGiro(db as never, primo),
        ricalcolaLaConsegnaDelGiro(db as never, secondo),
      ]);

      const carne = riga('carne');
      expect(
        [carne.delivery_fee_cents, carne.rider_fee_cents],
        'la carne è rimasta con la consegna e il fattorino di un negozio in più',
      ).toEqual([carneDaSola.deliveryFeeCents, carneDaSola.riderFeeCents]);
      expect(cent(carne)).toBe(carneDaSola.totalCents);
      // Quello che torna sulla carta (il totale dei due che se ne vanno, come lo legge il rimborso) più
      // quello che resta alla carne fa l'addebito: niente sparisce e niente si rende due volte.
      expect((g1?.totaleCents ?? 0) + (g2?.totaleCents ?? 0) + cent(carne)).toBe(totalePrima);
      expect(riga('pane').rider_fee_cents).toBe(0);
      expect(riga('frutta').rider_fee_cents).toBe(0);
    },
  );
});
