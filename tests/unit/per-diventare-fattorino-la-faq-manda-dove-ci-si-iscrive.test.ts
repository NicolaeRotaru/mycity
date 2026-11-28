import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 3/9/2026 — LA FAQ MANDAVA A UNA CASELLA DI POSTA MENTRE L'ISCRIZIONE C'ERA GIÀ.
 *
 * Alla domanda «Come faccio a consegnare per MyCity?» la risposta era: «scrivi
 * a info@mycity.it con oggetto Candidatura Rider, ti contatteremo entro 48h».
 *
 * Due cose non andavano.
 *
 * ① Quell'indirizzo sta su `mycity.it`, che NON è il dominio dove vive il sito
 *    (`mycity-marketplace.com`): sono due caselle di posta diverse, su due
 *    servizi diversi. Il codice stesso tratta quel dominio come ripiego —
 *    `lib/legal/titolare.ts` chiama «ripiego» privacy@mycity.it, e un commento
 *    del giro degli allarmi tratta admin@mycity.it come indirizzo inventato.
 *    Chi scrive non sa se qualcuno legge.
 *
 * ② Più serio: l'iscrizione dei fattorini ESISTE ed è automatica. La pagina
 *    «Lavora con noi» manda già a `/sign-up?role=rider`, e da lì si caricano
 *    documento, patente e polizza. La FAQ mandava invece ad aspettare una
 *    risposta che nessuno si era impegnato a dare: le «48h» non le garantiva
 *    nessun processo.
 *
 * ── Cosa prova questo file ──────────────────────────────────────────────────
 * Non è la prova che chiude tutto il difetto: gli indirizzi su quel dominio nel
 * sito sono diciotto, sparsi in file che questa squadra non tocca, e quale sia
 * il dominio vero lo deve dire Nicola. Questa rete tiene fermo il pezzo che si
 * poteva chiudere: la FAQ non manda più nessuno a una casella di posta, e la
 * strada che indica al suo posto ESISTE DAVVERO — la pagina di iscrizione c'è e
 * accetta il ruolo «rider». Una promessa e chi la mantiene, controllati insieme.
 *
 * ⚪ Da qui non ho potuto verificare chi possiede mycity.it: il filtro di rete
 * blocca quel dominio. Non dico quindi se quelle caselle siano nostre.
 */

const RADICE = process.cwd();
const FAQ = readFileSync(join(RADICE, 'app/faq/page.tsx'), 'utf8');

/** Il testo che l'utente legge davvero: senza i commenti, che restano al programmatore. */
function senzaCommenti(sorgente: string): string {
  return sorgente
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .filter((r) => !r.trim().startsWith('//'))
    .join('\n');
}

describe('la FAQ non manda più nessuno a una casella di posta', () => {
  it('nel testo della pagina non c’è nessun indirizzo email', () => {
    const visibile = senzaCommenti(FAQ);
    const indirizzi = [...visibile.matchAll(/[A-Za-z0-9._%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]);
    expect(
      indirizzi,
      `la FAQ manda a ${indirizzi.join(', ')}: se quella casella non è nostra, chi scrive non riceve risposta e non lo sa`,
    ).toEqual([]);
    expect(visibile, 'nessun collegamento «scrivi a…» nella FAQ').not.toMatch(/mailto:/);
  });

  it('non promette più un tempo di risposta che nessuno garantisce', () => {
    expect(senzaCommenti(FAQ), 'le «48h» non le garantiva nessun processo').not.toMatch(/48\s*h/i);
  });
});

/**
 * 28/11/2026 (onda3 R07-008, R07-009) — LA STRADA DELL'ISCRIZIONE NON ARRIVAVA IN FONDO.
 *
 * Questa prova teneva ferma la FAQ su `/sign-up?role=rider`. Ma con la decisione 1 del 26/10 il
 * reclutamento pubblico è chiuso: il portiere tiene fuori il fattorino non approvato e la pagina dei
 * documenti è chiusa, quindi chi si iscriveva tornava alla home senza una parola. La strada che la
 * FAQ indica adesso è la pagina dei fattorini (lib/fattorini-di-persona.ts, app/fattorini): esiste,
 * dice «di persona», e è la stessa di «Lavora con noi». L'iscrizione non offre più il ruolo «rider».
 */
describe('la strada che la FAQ indica al fattorino esiste davvero', () => {
  const sezione = FAQ.slice(FAQ.indexOf("title: 'Diventare rider'"));

  it('la risposta manda alla pagina dei fattorini, non a un’iscrizione che non arriva in fondo', () => {
    expect(sezione, 'la FAQ non dice più dove guardare per consegnare').toMatch(/href=\{PAGINA_FATTORINI\}/);
    expect(senzaCommenti(sezione), 'la FAQ manda ancora a iscriversi come fattorino').not.toMatch(/sign-up\?role=rider/);
    expect(FAQ).toMatch(/import \{[^}]*PAGINA_FATTORINI[^}]*\} from '@\/lib\/fattorini-di-persona'/);
  });

  it('quella pagina c’è, e dice che i fattorini li cerchiamo di persona', () => {
    const regola = readFileSync(join(RADICE, 'lib/fattorini-di-persona.ts'), 'utf8');
    expect(regola).toMatch(/PAGINA_FATTORINI = '\/fattorini'/);
    const percorso = join(RADICE, 'app/fattorini/page.tsx');
    expect(existsSync(percorso), 'la FAQ manda a una pagina che non esiste').toBe(true);
    expect(readFileSync(percorso, 'utf8')).toMatch(/FRASE_FATTORINI_DI_PERSONA/);
  });

  it('l’iscrizione non offre più il ruolo «rider»', () => {
    const iscrizione = senzaCommenti(readFileSync(join(RADICE, 'app/sign-up/page.tsx'), 'utf8'));
    expect(iscrizione, 'la mattonella «Rider» è tornata').not.toMatch(/value: 'rider'/);
    expect(iscrizione).toMatch(/type Role = 'buyer' \| 'seller';/);
  });

  it('è la stessa strada che indica «Lavora con noi»: una sola, non due', () => {
    const lavora = readFileSync(join(RADICE, 'app/lavora-con-noi/page.tsx'), 'utf8');
    expect(lavora, 'le due pagine mandano il fattorino in due posti diversi').toMatch(/href: PAGINA_FATTORINI/);
    expect(senzaCommenti(lavora)).not.toContain('/sign-up?role=rider');
  });
});
