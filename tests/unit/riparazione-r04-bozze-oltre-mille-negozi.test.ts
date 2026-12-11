/**
 * R04-006 — Oltre mille negozi l'elenco delle bozze del sito non perde le bozze già fatte. Il finto supabase
 * fa come PostgREST: una lettura dà al massimo mille righe, e se la richiesta filtra con `.in()` dà solo
 * quelle dei negozi chiesti. Prima la lettura di `bozze_sito` era «le prime mille righe»: con 1500 bozze
 * quella di un negozio in coda non arrivava, e il negozio tornava fra quelli da fare.
 */
import { describe, it, expect, vi } from 'vitest';

type Riga = Record<string, unknown>;
const tabelle: Record<string, Riga[]> = {};

function query(tabella: string) {
  let filtro: { colonna: string; valori: unknown[] } | null = null;
  let tetto = 1000;
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.not = () => q;
  q.order = () => q;
  q.in = (colonna: string, valori: unknown[]) => { filtro = { colonna, valori }; return q; };
  q.limit = (n: number) => { tetto = Math.min(n, 1000); return q; };
  q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
    let righe = tabelle[tabella] ?? [];
    if (filtro) righe = righe.filter((r) => filtro!.valori.includes(r[filtro!.colonna]));
    return Promise.resolve({ data: righe.slice(0, tetto), error: null }).then(ok, ko);
  };
  return q;
}

vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({ from: (t: string) => query(t) }) }));

import { negoziCheAspettanoLaBozza } from '@/lib/agenzia/bozze-in-attesa';

describe('R04-006 le bozze già fatte non si perdono oltre le mille righe', () => {
  it('un negozio con la bozza ricevuta oltre la millesima riga non torna «da fare»', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    // 900 negozi (sotto il tetto dell'elenco), con altre 1200 bozze di negozi che non ci sono più davanti.
    tabelle.profiles = Array.from({ length: 900 }, (_, i) => ({ id: id(i), role: 'seller', store_name: `N${i}`, store_customization: { socials: {} } }));
    tabelle.bozze_sito = [
      ...Array.from({ length: 1200 }, (_, i) => ({ id_attivita: id(10_000 + i), ricevuta_il: '2026-12-01T10:00:00Z' })),
      { id_attivita: id(5), ricevuta_il: '2026-12-02T10:00:00Z' },
    ];
    tabelle.schede_clienti = [];
    tabelle.abbonamenti_servizi = [];
    tabelle.analisi_negozi = [];
    const per = new Map((await negoziCheAspettanoLaBozza()).map((n) => [n.id_attivita, n]));
    expect(per.has(id(5)), 'la bozza di N5 è già arrivata: non va richiesta all\'AD').toBe(false);
    expect(per.has(id(6)), 'chi non ha la bozza resta in elenco').toBe(true);
  });
});
