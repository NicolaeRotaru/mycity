import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AZIONI_AUDIT, ETICHETTE_AZIONI_AUDIT, etichettaAzioneAudit, opzioniFiltroAudit } from '@/lib/audit-azioni';

/**
 * R06 — DUE AZIONI SCRITTE NEL REGISTRO A MANO MANCAVANO DAL CATALOGO.
 *
 * La cancellazione dell'account scrive in `audit_logs` il conto Stripe collegato da chiudere a mano
 * (l'unico posto dove chi gestisce i pagamenti lo ritrova), e la comunicazione dell'esito di una
 * segnalazione lascia una riga per ogni canale arrivato. Tutte e due con un insert scritto a mano,
 * fuori da `writeAudit`, quindi il tipo delle azioni non le controllava. Senza un posto nel catalogo
 * la pagina «Audit log» le mostrava col codice grezzo, il filtro non le offriva, e oltre le 200 righe
 * più recenti sparivano dalla vista. Qui le azioni si leggono dai file che le scrivono.
 */

const leggi = (...pezzi: string[]) => readFileSync(join(process.cwd(), ...pezzi), 'utf-8');

const FILE_CHE_SCRIVONO = [
  ['lib', 'account', 'cancellazione.ts'],
  ['lib', 'privacy', 'potature-ritenzione.ts'],
  ['app', 'api', 'segnalazioni', 'esito', 'comunica.ts'],
];

/** Le azioni che questi file scrivono nel registro: letterali o costanti risolte nei file stessi. */
const SCRITTE = (() => {
  const testi = FILE_CHE_SCRIVONO.map((p) => leggi(...p));
  const costanti = new Map<string, string>();
  for (const t of testi) {
    for (const m of t.matchAll(/\b(AZIONE_[A-Z_]+)\s*=\s*'([^']+)'/g)) costanti.set(m[1], m[2]);
  }
  const azioni = new Set<string>();
  for (const t of testi) {
    for (const m of t.matchAll(/\baction:\s*(?:'([^']+)'|([A-Z_][A-Z0-9_]*))/g)) {
      const valore = m[1] ?? costanti.get(m[2]);
      if (!valore) throw new Error(`azione scritta con una costante che non trovo: ${m[2]}`);
      azioni.add(valore);
    }
  }
  return [...azioni].sort();
})();

describe('R06 — le azioni scritte a mano nel registro stanno nel catalogo', () => {
  it('i file scrivono proprio le due azioni attese', () => {
    expect(SCRITTE).toEqual(['account.cancellazione.conto_stripe_da_chiudere', 'segnalazione_esito_comunicato']);
  });

  it('ognuna è nel catalogo, con un nome italiano e non col codice grezzo', () => {
    const catalogo = AZIONI_AUDIT as readonly string[];
    const etichette = ETICHETTE_AZIONI_AUDIT as Record<string, string>;
    expect(SCRITTE.filter((a) => !catalogo.includes(a)), 'azioni scritte nel registro ma assenti dal catalogo').toEqual([]);
    for (const a of SCRITTE) {
      expect((etichette[a] ?? '').trim(), `etichetta vuota per ${a}`).not.toBe('');
      expect(etichettaAzioneAudit(a), `${a} compare col codice grezzo`).not.toBe(a);
    }
  });

  it('il filtro della pagina «Audit log» le offre, così il conto da chiudere si ritrova oltre le 200 righe', () => {
    const offerte = new Set(opzioniFiltroAudit().map((o) => o.valore as string));
    expect(SCRITTE.filter((a) => !offerte.has(a))).toEqual([]);
  });
});
