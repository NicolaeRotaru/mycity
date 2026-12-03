import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ondata 3 (03/12/2026) — La parte del database (migrazione 999zo) e il «Segnala» su ogni recensione.
 *
 * Una migrazione non gira dentro una prova unitaria: qui si controlla che il file faccia le tre
 * cose promesse (colonne su tutte e due le tabelle; il pubblico legge solo le non nascoste e lo
 * staff tutte; le medie contano solo le non nascoste) e che non cancelli niente. Il comportamento
 * del codice sopra queste colonne è provato in ondata3-le-recensioni-si-nascondono.test.ts.
 */

const radice = join(__dirname, '..', '..');
const leggi = (f: string) => readFileSync(join(radice, f), 'utf8');
const senzaCommenti = (sql: string) => sql.replace(/--[^\n]*/g, '');

describe('ondata 3 · migrazione 999zo: le recensioni si nascondono', () => {
  const sql = senzaCommenti(leggi('migrations/999zo_le_recensioni_si_nascondono.sql'));

  it('aggiunge nascosta_il, nascosta_da e motivo_nascosta a reviews e store_reviews', () => {
    for (const t of ['reviews', 'store_reviews']) {
      for (const [c, tipo] of [['nascosta_il', 'timestamptz'], ['nascosta_da', 'uuid'], ['motivo_nascosta', 'text']]) {
        expect(sql).toMatch(new RegExp(`ALTER TABLE IF EXISTS public\\.${t} ADD COLUMN IF NOT EXISTS ${c} ${tipo};`));
      }
    }
  });

  it('anon e authenticated leggono solo le non nascoste; l amministratore tutte', () => {
    for (const t of ['reviews', 'store_reviews']) {
      const regola = new RegExp(
        `CREATE POLICY \\w+ ON public\\.${t}\\s+AS RESTRICTIVE FOR SELECT TO anon, authenticated\\s+USING \\(nascosta_il IS NULL OR public\\.is_admin\\(\\)\\)`,
      );
      expect(sql).toMatch(regola);
    }
  });

  it('le medie e i conteggi (prodotto e negozio) contano solo le non nascoste', () => {
    const corpo = (nome: string) => sql.slice(sql.indexOf(`function public.${nome}`)).split('$$')[1] ?? '';
    expect(corpo('product_rating_stats')).toMatch(/from public\.reviews r[\s\S]*and r\.nascosta_il is null/);
    expect(corpo('store_review_stats')).toMatch(/from public\.store_reviews sr[\s\S]*and sr\.nascosta_il is null/);
  });

  it('non cancella niente', () => {
    expect(sql).not.toMatch(/\bDELETE\b|\bDROP\s+(TABLE|COLUMN)\b|\bTRUNCATE\b/i);
  });
});

describe('ondata 3 · ogni recensione ha il suo «Segnala» col tipo recensione', () => {
  const casi: Array<[string, string, RegExp]> = [
    ['pagina del prodotto', 'app/product/[id]/page.tsx', /visibleReviews[\s\S]*?\.map\(\(r[\s\S]*?<Segnala tipo="recensione" oggettoId=\{r\.id\} \/>/],
    ['vetrina del negozio', 'components/store-sections/ReviewsSection.tsx', /function ReviewItem\(\{ r[\s\S]*?<Segnala tipo="recensione" oggettoId=\{r\.id\} \/>[\s\S]*?\n}\n/],
  ];
  for (const [dove, file, forma] of casi) {
    it(dove, () => {
      expect(leggi(file)).toMatch(forma);
    });
  }
});
