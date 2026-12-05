import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AZIONI_AUDIT, ETICHETTE_AZIONI_AUDIT, etichettaAzioneAudit, opzioniFiltroAudit } from '@/lib/audit-azioni';

/**
 * 5/12/2026 — LE EMAIL A CHI ASPETTA LA CANCELLAZIONE SI LEGGONO NEL REGISTRO.
 *
 * Il giro della notte (lib/privacy/avvisi-a-chi-aspetta.ts) segna ogni invio nel registro delle
 * azioni con tre codici: tentata, partita, fallita. Non stavano nel catalogo: nella pagina «Audit
 * log» comparivano col codice grezzo e il filtro non le offriva. Qui si leggono i codici proprio
 * dal file che li scrive, così un nome cambiato là si vede subito.
 */

const SCRITTE = (() => {
  const testo = readFileSync(join(process.cwd(), 'lib', 'privacy', 'avvisi-a-chi-aspetta.ts'), 'utf-8');
  return [...new Set([...testo.matchAll(/'(privacy\.avviso_cancellazione\.[a-z_]+)'/g)].map((m) => m[1]))].sort();
})();

describe('le azioni delle email sulla cancellazione stanno nel catalogo', () => {
  it('il giro della notte scrive proprio le tre azioni attese', () => {
    expect(SCRITTE).toEqual([
      'privacy.avviso_cancellazione.email_fallita',
      'privacy.avviso_cancellazione.email_partita',
      'privacy.avviso_cancellazione.email_tentata',
    ]);
  });

  it('ognuna è nel catalogo, con un nome italiano e non col codice grezzo', () => {
    const catalogo = AZIONI_AUDIT as readonly string[];
    const etichette = ETICHETTE_AZIONI_AUDIT as Record<string, string>;
    const fuori = SCRITTE.filter((a) => !catalogo.includes(a));
    expect(fuori, 'azioni scritte nel registro ma assenti dal catalogo').toEqual([]);
    for (const a of SCRITTE) {
      expect((etichette[a] ?? '').trim(), `etichetta vuota per ${a}`).not.toBe('');
      expect(etichettaAzioneAudit(a)).not.toBe(a);
    }
  });

  it('il filtro della pagina le offre tutte e tre', () => {
    const offerte = new Set(opzioniFiltroAudit().map((o) => o.valore as string));
    expect(SCRITTE.filter((a) => !offerte.has(a))).toEqual([]);
  });
});
