/**
 * onda3 R15-002 — NESSUNA PAGINA PUBBLICA DICHIARA UNA COPIA IN CACHE CHE IL SITO NON USA.
 *
 * `dynamic = 'force-dynamic'` in app/layout.tsx (la parola d'ordine degli script cambia a ogni visita)
 * costruisce ogni pagina a ogni richiesta: le righe `revalidate = 300/600` non fanno niente, ma chi legge
 * il codice crede a una cache di cinque o dieci minuti. L'onda 2 (R04-013) le ha tolte da prodotto,
 * categoria e pagine su misura; restava il profilo pubblico /u/[handle] con `revalidate = 300`: il giorno
 * in cui il force-dynamic venisse tolto, chi spegne il profilo pubblico resterebbe visibile cinque minuti.
 *
 * Si leggono i moduli veri: il valore che Next prende è il più basso fra i segmenti della rotta.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

vi.mock('@/lib/supabase/lettura-per-metadati', () => ({ leggiPerMetadati: async () => null }));
vi.mock('@/lib/queries/precarico', () => ({
  precaricaNegozio: async () => ({ mutations: [], queries: [] }),
  precaricaProdotto: async () => ({ mutations: [], queries: [] }),
}));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => { throw new Error('nessun database nella prova'); } }));

/** La radice si legge come testo: importarla tira dentro caratteri, stili e il precarico del sito. */
const radice = readFileSync(path.join(process.cwd(), 'app/layout.tsx'), 'utf8');
const profilo = await import('@/app/u/[handle]/page');
const prodotto = await import('@/app/product/[id]/layout');
const categoria = await import('@/app/category/[slug]/layout');
const vetrina = await import('@/app/store/[id]/layout');
const paginaSuMisura = await import('@/app/store/[id]/[slug]/layout');

const secondiDichiarati = (...segmenti: Array<{ revalidate?: unknown }>) =>
  Math.min(...segmenti.map((s) => (typeof s.revalidate === 'number' ? s.revalidate : Infinity)));

describe('onda3 R15-002 · le cache dichiarate dicono il vero', () => {
  it('la radice del sito costruisce ogni pagina a ogni visita (il motivo per cui una copia non c’è)', () => {
    expect(radice).toMatch(/^export const dynamic = 'force-dynamic';$/m);
  });

  it('IL CASO CHE ROMPEVA — il profilo pubblico /u/[handle] non dichiara cinque minuti di copia', () => {
    expect(secondiDichiarati(profilo), 'il profilo dichiara una copia che non esiste (e domani terrebbe visibile un profilo spento)').toBe(0);
  });

  it('nessuna delle pagine pubbliche della voce dichiara una copia', () => {
    for (const [nome, segmenti] of Object.entries({
      prodotto: [prodotto],
      categoria: [categoria],
      vetrina: [vetrina],
      'pagina su misura': [vetrina, paginaSuMisura],
      profilo: [profilo],
    })) {
      expect(secondiDichiarati(...segmenti), nome).toBe(0);
    }
  });
});
