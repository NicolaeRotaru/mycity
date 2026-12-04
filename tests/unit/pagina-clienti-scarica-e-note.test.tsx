/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

/**
 * 4/12/2026 — LA PAGINA «CLIENTI»: IL BOTTONE PER SCARICARLI E LE NOTE.
 *
 * Il file e le note si provano in clienti-da-scaricare-e-note.test.ts; qui si guarda quello che il
 * negoziante vede: il bottone c'è sempre, le note solo quando la loro tabella c'è.
 */

const globale = globalThis as Record<string, unknown>;
afterEach(() => {
  for (const k of ['__CLIENT_SUPABASE__', '__UTENTE__', '__DATI_QUERY__', '__ESITO_QUERY__']) delete globale[k];
  document.body.innerHTML = '';
});

const CLIENTI = {
  ordiniLetti: 2,
  clienti: [
    { userId: 'u1', fullName: 'Maria Rossi', totalSpent: 30, ordersCount: 2, lastOrderAt: '2026-12-01T10:00:00Z', lastOrderId: 'a', firstOrderAt: '2026-11-01T10:00:00Z' },
  ],
};
const chiave = (o: { queryKey?: readonly unknown[] }) => (o.queryKey ?? []).join('/');

async function pagina(note: unknown) {
  const P = (await monta('app/seller/customers/page.tsx')).default;
  globale.__CLIENT_SUPABASE__ = {};
  globale.__UTENTE__ = { id: 'n1' };
  globale.__ESITO_QUERY__ = () => undefined;
  globale.__DATI_QUERY__ = (o: { queryKey?: readonly unknown[] }) => (chiave(o).includes('note-sui-clienti') ? note : CLIENTI);
  const s = accendi(P, {});
  await attendi();
  return s;
}

describe('la pagina dei clienti', () => {
  it('ha il bottone per scaricare la lista che si vede, col numero dei clienti', async () => {
    const s = await pagina({ disponibili: false, note: {} });
    const bottone = s.radice.querySelector('[data-testid="scarica-clienti"]');
    const t = s.radice.textContent ?? '';
    s.smonta();
    expect(bottone?.textContent).toMatch(/Scarica per Excel \(1\)/);
    expect(t).toMatch(/Vale anche per la lista che scarichi/);
  }, 30000);

  it('senza la tabella delle note, le note non compaiono', async () => {
    const s = await pagina({ disponibili: false, note: {} });
    const n = s.radice.querySelectorAll('[data-testid="nota-cliente"]').length;
    const t = s.radice.textContent ?? '';
    s.smonta();
    expect(n).toBe(0);
    expect(t).not.toMatch(/Aggiungi una nota/);
  }, 30000);

  it('con la tabella, ogni cliente ha la sua nota (scheda sul telefono e colonna da md in su)', async () => {
    const s = await pagina({ disponibili: true, note: { u1: 'vuole il pane ben cotto' } });
    const n = s.radice.querySelectorAll('[data-testid="nota-cliente"]').length;
    const t = s.radice.textContent ?? '';
    s.smonta();
    expect(n).toBe(2);
    expect(t).toMatch(/vuole il pane ben cotto/);
    expect(t).toMatch(/Cambia la nota/);
  }, 30000);
});
