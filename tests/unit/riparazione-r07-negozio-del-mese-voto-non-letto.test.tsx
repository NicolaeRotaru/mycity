/**
 * @vitest-environment jsdom
 */
/**
 * R07: «Negozio del mese». Se la lettura del proprio voto cade, la pagina non fa finta che non si sia
 * votato: avviso d'errore (lo stesso riquadro degli altri errori della pagina) e «Vota» fermo.
 * Con la lettura che va (voto o niente voto) l'avviso non c'è.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { monta, testoVisibile } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';

vi.mock('sonner', () => ({ toast: { success: () => {}, error: () => {} } }));

const g = globalThis as Record<string, unknown>;
const CLASSIFICA = [{ seller_id: 'n-pane', store_name: 'Pane Quotidiano', store_logo: null, vote_count: 3 }];

function datiDellaQuery(o: { queryKey: unknown[] }) {
  if (o.queryKey.includes('leaderboard')) return CLASSIFICA;
  return null;
}

async function pagina(votiLetti: { data: unknown; error: unknown }) {
  g.__UTENTE__ = { id: 'u1' };
  g.__DATI_QUERY__ = datiDellaQuery;
  g.__RISPOSTA_SUPABASE__ = (r: { tavola: string }) => (r.tavola === 'shop_of_month_votes' ? votiLetti : { data: [], error: null });
  const mod = await monta('app/shop-of-month/page.tsx');
  const s = accendi(mod.default);
  await attendi();
  await attendi();
  return s;
}

const votaButtons = (radice: HTMLElement) =>
  [...radice.querySelectorAll('button')].filter((b) => /^Vota/.test(b.getAttribute('aria-label') ?? ''));

afterEach(() => {
  for (const k of ['__DATI_QUERY__', '__RISPOSTA_SUPABASE__', '__UTENTE__']) delete g[k];
  document.body.innerHTML = '';
});

describe('R07 · negozio del mese, lettura del proprio voto', () => {
  it('lettura caduta: avviso d’errore visibile, niente «Vota» libero', async () => {
    const s = await pagina({ data: null, error: { message: 'rete caduta' } });
    const avvisi = [...s.radice.querySelectorAll('[role="alert"]')].map((e) => testoVisibile(e));
    expect(avvisi.some((t) => /Non riesco a leggere il tuo voto/.test(t))).toBe(true);
    const bottoni = votaButtons(s.radice);
    expect(bottoni.length).toBeGreaterThan(0);
    expect(bottoni.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    s.smonta();
  });

  it('lettura riuscita senza voto: nessun avviso e «Vota» attivo', async () => {
    const s = await pagina({ data: null, error: null });
    expect(testoVisibile(s.radice)).not.toMatch(/Non riesco a leggere il tuo voto/);
    expect(votaButtons(s.radice).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
    s.smonta();
  });

  it('lettura riuscita con voto: «Hai già votato» e nessun avviso', async () => {
    const s = await pagina({ data: { seller_id: 'n-pane' }, error: null });
    const t = testoVisibile(s.radice);
    expect(t).toMatch(/Hai già votato/);
    expect(t).not.toMatch(/Non riesco a leggere il tuo voto/);
    s.smonta();
  });
});
