import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * CUC-R04-003 — LA PROVA DEL DATABASE CANCELLAVA L'ACCOUNT CON UN PERMESSO CHE IN PRODUZIONE NON C'E'.
 *
 * tests/sql/rls/31-la-cancellazione-non-lascia-l-indirizzo-di-casa.test.sql guarda che, cancellato
 * l'account, la riga dell'ordine resti senza l'indirizzo di casa. Ma la DELETE da auth.users girava
 * ancora col token service_role messo a mano dal blocco ①-② (un set_config locale resta fino a fine
 * transazione), e il guardiano degli ordini lo prendeva per la chiave di servizio: la prova era verde
 * anche senza onda3_R04_1, mentre in produzione la cancellazione di chiunque avesse un ordine tornava
 * indietro («orders: modifica di un campo protetto non consentita»). In produzione la riga la cancella
 * il servizio di accesso di Supabase, come `supabase_auth_admin` e senza token.
 *
 * Provato sul Postgres locale: col file nuovo, database senza onda3_R04_1 → ERROR del guardiano;
 * con tutte le migrazioni → 6 controlli verdi. Il file vecchio era verde in tutti e due i casi.
 * Qui si guarda che la DELETE resti fatta come in produzione.
 */

const SQL = readFileSync(join(process.cwd(), 'tests/sql/rls/31-la-cancellazione-non-lascia-l-indirizzo-di-casa.test.sql'), 'utf8');
/** Le istruzioni, senza i commenti `-- …`. */
const codice = SQL.split('\n').map((r) => r.replace(/--.*$/, '')).join('\n');

describe('CUC-R04-003 — la prova 31 cancella l’account come lo cancella Supabase', () => {
  const cancella = codice.indexOf("DELETE FROM auth.users WHERE id = 'eeeeeeee-0000-0000-0000-00000000000e';");
  const prima = codice.slice(0, cancella);

  it('la DELETE da auth.users c’è ancora (una prova che non cancella non prova niente)', () => {
    expect(cancella).toBeGreaterThan(-1);
  });

  it('prima della DELETE il token service_role del blocco ①-② è tolto', () => {
    const messo = prima.lastIndexOf(`set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
    const tolto = prima.lastIndexOf(`set_config('request.jwt.claims', '', true)`);
    expect(messo, 'il blocco ①-② usa la chiave di servizio per la pulizia').toBeGreaterThan(-1);
    expect(tolto, 'la DELETE gira ancora col token service_role: il guardiano la lascia passare per quello').toBeGreaterThan(messo);
  });

  it('la DELETE gira come supabase_auth_admin, col permesso solo su auth.users, e poi si torna indietro', () => {
    const ruolo = prima.lastIndexOf('SET LOCAL ROLE supabase_auth_admin;');
    expect(ruolo, 'la DELETE non gira come il servizio di accesso di Supabase').toBeGreaterThan(prima.lastIndexOf("set_config('request.jwt.claims', '', true)"));
    expect(prima.slice(0, ruolo)).toMatch(/GRANT SELECT, DELETE ON auth\.users TO supabase_auth_admin;/);
    expect(prima.slice(0, ruolo)).toMatch(/GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;/);
    // Nessun altro cambio di ruolo o di token fra il ruolo e la DELETE.
    expect(prima.slice(ruolo + 'SET LOCAL ROLE supabase_auth_admin;'.length)).not.toMatch(/SET LOCAL ROLE|RESET ROLE|request\.jwt\.claims/);
    expect(codice.slice(cancella)).toMatch(/^DELETE FROM auth\.users[^\n]*\nRESET ROLE;/);
  });
});
