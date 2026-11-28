/**
 * @vitest-environment jsdom
 */
/**
 * Onda 3, R03-001 — SE LA LETTURA DELLE EMAIL CADE, LA RICERCA NON DICE «HO CERCATO SU TUTTI».
 *
 * Mario Rossi scrive per farsi cancellare i dati. Nicola cerca «mario.rossi@gmail.com» nel pannello
 * utenti: il nome di Mario non contiene quel testo (l'email sta solo in auth.users), e la funzione
 * delle email va in timeout. Prima la ricerca tornava un elenco vuoto come se fosse riuscita, e la
 * pagina scriveva «Nessun utente corrisponde… Ho cercato su tutti i N utenti registrati»: Nicola
 * avrebbe risposto «non risulta iscritto». La riga «Le email degli utenti non sono arrivate» c'era
 * solo quando qualche profilo combaciava per nome (R04-016).
 *
 * Qui gira la pagina vera: la lettura della ricerca si esegue davvero, e il suo esito (dato o
 * errore) torna alla pagina come lo darebbe react-query.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { ComponentType } from 'react';
import { act } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

const globale = globalThis as Record<string, unknown>;
type Riga = Record<string, unknown>;
type Opzioni = { queryKey?: unknown[]; queryFn?: () => Promise<unknown> };

const PROFILI: Riga[] = [1, 2].map((n) => ({
  id: `utente-${n}`, role: 'buyer', is_approved: true, approval_status: null, approval_requested_at: null,
  approved_at: null, rejection_reason: null, store_name: null, full_name: `Cliente ${n}`, phone: null,
  store_address: null, legal_first_name: null, legal_last_name: null, business_legal_name: null,
  business_form: null, business_address: null, business_city: null, business_pec: null,
  created_at: '2026-11-01T09:00:00Z',
}));

/** I profili si leggono; la ricerca per testo (`.or(...)`) non trova nessun nome; le email cadono o arrivano. */
function databaseFinto(o: { emailArrivano: boolean }) {
  return {
    from: () => {
      let cerca = false;
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: () => q, order: () => q, limit: () => q, in: () => q, eq: () => q, range: () => q,
        or: () => { cerca = true; return q; },
        then: (ok: (x: unknown) => unknown) =>
          Promise.resolve({ data: cerca ? [] : PROFILI.map((p) => ({ ...p })), error: null }).then(ok),
      });
      return q;
    },
    rpc: async (nome: string) => {
      if (nome !== 'admin_list_user_emails') return { data: null, error: { message: `rpc ${nome} non prevista` } };
      return o.emailArrivano
        ? { data: [], error: null }
        : { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    },
  };
}

const chiave = (q: Opzioni) => ((q.queryKey ?? [])[2] ?? {}) as Riga;
const eLElenco = (k: unknown[] | undefined) =>
  Array.isArray(k) && k.length === 3 && k[1] === 'users' && Object.keys((k[2] ?? {}) as Riga).length === 0;

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  delete globale.__DATI_QUERY__;
  delete globale.__OPZIONI_QUERY__;
  delete globale.__ESITO_QUERY__;
  delete globale.__CLIENT_SUPABASE__;
  document.body.innerHTML = '';
});

async function scriviNellaRicerca(testo: string) {
  const casella = schermo!.radice.querySelector('input[placeholder^="Cerca nome"]') as HTMLInputElement;
  expect(casella, 'la casella di ricerca non c’è').toBeTruthy();
  const imposta = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    imposta.call(casella, testo);
    casella.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 380)); });
  await attendi();
}

/**
 * Cerca `termine`, esegue la lettura vera della ricerca e rimette alla pagina il suo esito: il dato
 * se è riuscita, `isError` se ha lanciato (come fa react-query). Restituisce il testo a schermo.
 */
async function cercaEGuarda(emailArrivano: boolean, termine: string): Promise<{ testo: string; caduta: boolean }> {
  globale.__CLIENT_SUPABASE__ = databaseFinto({ emailArrivano });
  globale.__OPZIONI_QUERY__ = [];
  let risultato: unknown;
  let caduta = false;
  globale.__DATI_QUERY__ = (q: Opzioni) => {
    const f = chiave(q);
    if (f.conteggio === 'totale') return 1200;
    if (typeof f.cerca === 'string') return caduta ? undefined : risultato;
    return eLElenco(q.queryKey) ? PROFILI.map((p) => ({ ...p, ...(emailArrivano ? {} : { email_non_letta: true }) })) : undefined;
  };
  const esitoDellaRicerca = (q: Opzioni): Riga | undefined =>
    typeof chiave(q).cerca === 'string' && caduta ? { isError: true, isSuccess: false, data: undefined } : undefined;
  globale.__ESITO_QUERY__ = esitoDellaRicerca;

  const mod = await monta('app/admin/users/page.tsx');
  schermo = accendi(mod.default as ComponentType);
  await scriviNellaRicerca(termine);
  const lettura = [...(globale.__OPZIONI_QUERY__ as Opzioni[])].reverse().find((q) => chiave(q).cerca === termine);
  expect(lettura?.queryFn, 'la lettura della ricerca non si trova').toBeTypeOf('function');
  try {
    risultato = await lettura!.queryFn!();
  } catch {
    caduta = true;
  }
  // Un secondo giro di disegno con l'esito della lettura (la chiave cambia, il dato è quello).
  await scriviNellaRicerca(`${termine} `);
  return { testo: schermo.radice.textContent ?? '', caduta };
}

describe('onda 3 · R03-001 — email non lette e nessun risultato', () => {
  it('IL CASO CHE ROMPEVA — la pagina non dice «ho cercato su tutti» e dice di non rispondere «non iscritto»', async () => {
    const { testo, caduta } = await cercaEGuarda(false, 'mario.rossi@gmail.com');
    expect(caduta, 'la ricerca senza email e senza risultati è passata per riuscita').toBe(true);
    expect(testo, 'con le email cadute la pagina dice di aver cercato su tutti').not.toContain('Ho cercato su tutti');
    expect(testo).toContain('NON vuol dire che quella persona non esista');
  });

  it('controprova: con le email arrivate e nessuna corrispondenza, «ho cercato su tutti» è vero e resta', async () => {
    const { testo, caduta } = await cercaEGuarda(true, 'mario.rossi@gmail.com');
    expect(caduta).toBe(false);
    expect(testo).toContain('Ho cercato su tutti');
  });
});
