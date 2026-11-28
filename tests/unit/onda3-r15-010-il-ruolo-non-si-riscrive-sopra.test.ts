/**
 * @vitest-environment jsdom
 */
/**
 * onda3 R15-010 — CON DUE AMMINISTRATORI SULLO STESSO UTENTE, IL SECONDO NON RISCRIVE IL RUOLO SOPRA IL PRIMO.
 *
 * «Modifica utente» manda sempre anche il ruolo, e la scrittura guardava solo l'id. Nicola apre la
 * scheda del Forno (Venditore) per correggere il telefono; intanto l'altro amministratore promuove il
 * Forno ad amministratore. Nicola salva: la sua scrittura rimetteva «seller» sopra la promozione, senza
 * avviso. Ora la scrittura vale solo se il ruolo è ancora quello che Nicola aveva davanti.
 *
 * La riga nel registro delle azioni la scrive il database (migrazione onda3_R15_1): la sua prova è
 * tests/sql/rls/onda3-r15-il-cambio-di-ruolo-nel-registro.test.sql.
 *
 * Gira la pagina vera; la scrittura (`mutationFn`) gira davvero contro un database finto.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, type ComponentType } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi, clicca } from './aiuti/schermo';

const globale = globalThis as Record<string, unknown>;
type Riga = Record<string, unknown>;

const FORNO = 'negozio-forno';

/** Il Forno come lo vede la pagina: Venditore. */
const comeLoVedeLaPagina: Riga = {
  id: FORNO, role: 'seller', is_approved: true, approval_status: 'approved', approval_requested_at: null,
  approved_at: null, rejection_reason: null, store_name: 'Forno Rossi', full_name: 'Maria Rossi', phone: '3331112222',
  store_address: 'Via Roma 1', legal_first_name: null, legal_last_name: null, business_legal_name: null,
  business_form: null, business_address: null, business_city: null, business_pec: null,
  created_at: '2026-11-01T09:00:00Z', email: 'maria@esempio.it', auth_phone: null, last_sign_in_at: null, email_confirmed_at: null,
};

/** Il database: una riga di `profiles`, e le scritture con i loro filtri. */
function database(ruoloNelDatabase: string) {
  const riga: Riga = { ...comeLoVedeLaPagina, role: ruoloNelDatabase };
  const scritture: Array<{ patch: Riga; filtri: Array<[string, unknown]> }> = [];
  return {
    riga,
    scritture,
    client: {
      from: (tabella: string) => {
        let patch: Riga | null = null;
        let conRighe = false;
        const filtri: Array<[string, unknown]> = [];
        const q: Record<string, unknown> = {};
        Object.assign(q, {
          select: () => { conRighe = true; return q; },
          update: (p: Riga) => { patch = p; return q; },
          eq: (k: string, v: unknown) => { filtri.push([k, v]); return q; },
          in: () => q, order: () => q, limit: () => q, range: () => q, or: () => q,
          then: (ok: (x: unknown) => unknown) => {
            if (tabella !== 'profiles' || !patch) return Promise.resolve({ data: [], error: null }).then(ok);
            scritture.push({ patch, filtri: [...filtri] });
            const combacia = filtri.every(([k, v]) => riga[k] === v);
            if (combacia) Object.assign(riga, patch);
            return Promise.resolve({ data: conRighe ? (combacia ? [{ id: riga.id }] : []) : null, error: null }).then(ok);
          },
        });
        return q;
      },
    },
  };
}

let schermo: ReturnType<typeof accendi> | null = null;
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  for (const k of ['__DATI_QUERY__', '__MUTAZIONI__', '__MUTAZIONI_VERE__', '__MUTAZIONI_IN_VOLO__', '__CLIENT_SUPABASE__']) delete globale[k];
  document.body.style.overflow = '';
  document.body.replaceChildren();
});

/** Nicola apre «Modifica» sul Forno, corregge il telefono e salva. */
async function correggiIlTelefono(db: ReturnType<typeof database>) {
  globale.__CLIENT_SUPABASE__ = db.client;
  globale.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) => {
    const filtri = ((o.queryKey ?? [])[2] ?? {}) as Riga;
    if (filtri.conteggio === 'totale') return 1;
    return [{ ...comeLoVedeLaPagina }];
  };
  globale.__MUTAZIONI__ = [];
  globale.__MUTAZIONI_VERE__ = true;
  globale.__MUTAZIONI_IN_VOLO__ = [];
  const mod = await monta('app/admin/users/page.tsx');
  schermo = accendi(mod.default as ComponentType);
  const modifica = [...schermo.radice.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Modifica');
  expect(modifica, 'manca «Modifica»').toBeTruthy();
  await act(async () => { clicca(modifica!); });
  const etichetta = [...document.querySelectorAll('label')].find((l) => (l.textContent ?? '').trim() === 'Telefono');
  const campo = etichetta?.parentElement?.querySelector('input') as HTMLInputElement | null;
  expect(campo, 'il campo «Telefono» non c’è').toBeTruthy();
  const imposta = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    imposta.call(campo!, '3339998888');
    campo!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { (document.getElementById('edit-user-form') as HTMLFormElement).requestSubmit(); });
  await act(async () => { await Promise.all(globale.__MUTAZIONI_IN_VOLO__ as Promise<unknown>[]); });
  await attendi();
}

describe('onda3 R15-010 · il ruolo cambiato nel frattempo', () => {
  it('IL CASO CHE ROMPEVA — l altro amministratore ha promosso il Forno: il telefono corretto non lo rimette «Venditore»', async () => {
    const db = database('admin');
    await correggiIlTelefono(db);
    expect(db.scritture, 'la pagina non ha provato a salvare').toHaveLength(1);
    expect(db.riga.role, 'la promozione ad amministratore è stata riscritta da chi aveva davanti «Venditore»').toBe('admin');
    expect(db.riga.phone).toBe('3331112222');
  }, 60000);

  it('la scrittura porta il ruolo di partenza nel filtro (si decide nel database, non letto prima)', async () => {
    const db = database('admin');
    await correggiIlTelefono(db);
    expect(db.scritture[0].filtri).toContainEqual(['role', 'seller']);
    expect(db.scritture[0].filtri).toContainEqual(['id', FORNO]);
  }, 60000);

  it('controprova: col ruolo ancora quello di partenza il telefono si salva e il ruolo resta', async () => {
    const db = database('seller');
    await correggiIlTelefono(db);
    expect(db.riga.phone).toBe('3339998888');
    expect(db.riga.role).toBe('seller');
  }, 60000);
});
