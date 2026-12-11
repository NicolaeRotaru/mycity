/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

// R08-003 — se le note sui clienti non si leggono, il file per Excel esce con la colonna Note vuota: il negoziante deve saperlo.
const g = globalThis as Record<string, unknown>;

afterEach(() => {
  for (const k of ['__CLIENT_SUPABASE__', '__UTENTE__', '__DATI_QUERY__', '__ESITO_QUERY__']) delete g[k];
  document.body.innerHTML = '';
});

async function pagina(noteCadute: boolean) {
  const mod = await monta('app/seller/customers/page.tsx');
  g.__CLIENT_SUPABASE__ = {};
  g.__UTENTE__ = { id: 'n1' };
  g.__ESITO_QUERY__ = (o: { queryKey?: unknown[] }) =>
    noteCadute && o?.queryKey?.[1] === 'note-sui-clienti' ? { isError: true, data: undefined, error: new Error('giù') } : undefined;
  g.__DATI_QUERY__ = (o: { queryKey?: unknown[] }) =>
    o?.queryKey?.[1] === 'note-sui-clienti'
      ? { disponibili: true, note: {} }
      : {
          ordiniLetti: 1,
          clienti: [{ userId: 'u1', fullName: 'Cliente Uno', totalSpent: 10, ordersCount: 1, lastOrderAt: '2026-11-10T10:00:00Z', lastOrderId: 'a', firstOrderAt: '2026-11-10T10:00:00Z' }],
        };
  const s = accendi(mod.default, {});
  await attendi();
  return s;
}

describe('R08-003 — avviso se le note non si leggono', () => {
  it('lettura delle note caduta: vicino al bottone del file c\'è l\'avviso', async () => {
    const s = await pagina(true);
    const avviso = s.radice.querySelector('[data-testid="note-non-lette"]');
    expect(avviso, 'manca l\'avviso sulle note non lette').toBeTruthy();
    expect(avviso!.textContent).toMatch(/note/i);
    s.smonta();
  }, 30000);

  it('note lette bene: nessun avviso', async () => {
    const s = await pagina(false);
    expect(s.radice.querySelector('[data-testid="note-non-lette"]')).toBeNull();
    expect(s.radice.querySelector('[data-testid="scarica-clienti"]')).toBeTruthy();
    s.smonta();
  }, 30000);
});
