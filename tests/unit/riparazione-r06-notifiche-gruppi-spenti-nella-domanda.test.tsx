/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { monta } from './aiuti/monta-componente';
import { accendi } from './aiuti/schermo';

/**
 * Le notifiche dei gruppi spenti si tolgono nella domanda al database, prima del limite.
 * Casi (dato → atteso):
 *  · 50 notifiche recenti di un gruppo spento e 3 ordini più vecchi → la domanda porta il filtro sulle categorie
 *    spente e la pagina mostra gli ordini (prima restava vuota: le prime 50 erano tutte da togliere);
 *  · gruppi accesi → nessuna categoria dei gruppi tolta dalla domanda e il gruppo si vede;
 *  · preferenze diverse da quelle di serie (gruppi spenti, promozioni accese) → già la prima domanda dell'elenco
 *    porta le categorie spente lette: nessuna domanda parte con quelle di serie.
 * Il finto database applica il filtro `or` e poi il limite, come PostgREST.
 */
const globali = globalThis as Record<string, unknown>;
const ora = Date.parse('2026-12-10T10:00:00Z');
const mondo = { notif_groups: false, notif_promos: false, filtri: [] as string[] };

const riga = (id: string, category: string, title: string, minutiFa: number) => ({
  id, category, title, user_id: 'u1', body: null, link: null, is_read: false, created_at: new Date(ora - minutiFa * 60_000).toISOString(),
});
const tutte = [
  ...Array.from({ length: 50 }, (_, i) => riga(`g${i}`, 'group', `Gruppo numero ${i}`, i + 1)),
  riga('o1', 'order', 'Ordine spedito uno', 100),
  riga('o2', 'order', 'Ordine spedito due', 101),
  riga('o3', 'order', 'Ordine spedito tre', 102),
];

function database() {
  return {
    from: (tavola: string) => {
      const filtri: Array<(r: (typeof tutte)[number]) => boolean> = [];
      let limite = Infinity;
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.order = () => c;
      c.limit = (n: number) => { limite = n; return c; };
      c.or = (testo: string) => {
        mondo.filtri.push(testo);
        const m = /category\.not\.in\.\(([^)]*)\)/.exec(testo);
        const spente = m ? m[1].split(',') : [];
        filtri.push((r) => !spente.includes(r.category));
        return c;
      };
      c.then = (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => {
        const esito = tavola === 'profiles'
          ? { data: [{ notif_promos: mondo.notif_promos, notif_newsletter: false, notif_groups: mondo.notif_groups }], error: null }
          : { data: tutte.filter((r) => filtri.every((f) => f(r))).slice(0, limite).map((r) => ({ ...r })), error: null, count: 0 };
        return Promise.resolve(esito).then(ok, ko);
      };
      return c;
    },
  };
}

async function lascia(volte = 20) {
  for (let i = 0; i < volte; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function apri() {
  const pagina = await monta('app/notifications/page.tsx', { veri: ['@tanstack/react-query'] });
  const Pagina = pagina.default as () => unknown;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  const s = accendi(() => createElement(QueryClientProvider, { client: qc }, createElement(Pagina as never)));
  await lascia();
  return s;
}

beforeEach(() => {
  mondo.notif_groups = false;
  mondo.notif_promos = false;
  mondo.filtri = [];
  globali.__UTENTE__ = { id: 'u1' };
  globali.__CLIENT_SUPABASE__ = database();
  globali.__ASCOLTI_AUTH__ = [];
  globali.__PERCORSO_FINTO__ = '/notifications';
});
afterEach(() => {
  document.body.innerHTML = '';
  for (const k of ['__UTENTE__', '__CLIENT_SUPABASE__', '__ASCOLTI_AUTH__', '__PERCORSO_FINTO__']) delete globali[k];
});

describe('le notifiche dei gruppi spenti si tolgono prima del limite', () => {
  it('con 50 notifiche di un gruppo spento la pagina non resta vuota e la domanda porta il filtro', async () => {
    const s = await apri();
    const testo = s.radice.textContent ?? '';
    expect(mondo.filtri.some((f) => f.includes('group')), 'la domanda non toglie i gruppi spenti').toBe(true);
    expect(testo).toContain('Ordine spedito uno');
    expect(testo).toContain('Ordine spedito tre');
    expect(testo).not.toContain('Gruppo numero 0');
    s.smonta();
  }, 60000);

  it('con le preferenze lette, già la prima domanda dell\'elenco porta le categorie spente lette, non quelle di serie', async () => {
    mondo.notif_promos = true;
    const s = await apri();
    // Le domande dell'elenco (quella del campanello non tiene le righe senza categoria).
    const elenco = mondo.filtri.filter((f) => f.startsWith('category.is.null,'));
    expect(elenco.length, 'la domanda dell\'elenco non è partita').toBeGreaterThan(0);
    expect(elenco[0], 'la prima domanda dell\'elenco non toglie i gruppi spenti').toContain('group');
    expect(elenco.every((f) => f.includes('group') && !f.includes('promo')), `è partita una domanda con le categorie di serie: ${elenco.join(' | ')}`).toBe(true);
    expect(elenco, 'l\'elenco si è letto due volte: la prima con le categorie sbagliate').toHaveLength(1);
    s.smonta();
  }, 60000);

  it('con i gruppi accesi non li toglie dalla domanda e si vedono', async () => {
    mondo.notif_groups = true;
    const s = await apri();
    expect(mondo.filtri.every((f) => !f.includes('group'))).toBe(true);
    expect(s.radice.textContent).toContain('Gruppo numero 0');
    s.smonta();
  }, 60000);
});
