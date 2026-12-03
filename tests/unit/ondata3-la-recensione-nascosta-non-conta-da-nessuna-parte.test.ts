import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BIN_POSTGRES, avviaPostgres, type Postgres } from './postgres-usa-e-getta';

/**
 * Ondata 3 · collaudo del 03/12/2026 — una recensione nascosta non conta da NESSUNA parte.
 *
 * La regola di lettura «il pubblico vede solo le visibili» non ferma una funzione SECURITY
 * DEFINER: lei legge tutte le righe. Il collaudo l'ha visto su un Postgres 16 vero: con le
 * recensioni (A,2) (A,5 nascosta) (B,5 nascosta) il filtro per stelle del catalogo
 * `prodotti_con_voto_almeno(3)` restituiva A e B. Doveva restituire niente: A ha media 2, e B
 * non ha recensioni visibili. Lo stesso nel voto che il negoziante vede (`andamento_del_negozio`)
 * e nel traguardo «Top rated» (`check_achievements_on_review`).
 *
 * Qui si ricostruisce la storia: le tabelle come prima, l'ultima definizione di ogni funzione
 * dalle migrazioni che c'erano, poi la migrazione che porta la casella «nascosta» (riconosciuta
 * da quello che fa, non dal nome), applicata due volte perché deve potersi rifare.
 */

const MIGRAZIONI = join(process.cwd(), 'migrations');
const senzaCommenti = (sql: string) => sql.replace(/--[^\n]*/g, '');
const FILE_SQL = readdirSync(MIGRAZIONI).filter((f) => f.endsWith('.sql')).sort();
const GREZZO = new Map(FILE_SQL.map((f) => [f, readFileSync(join(MIGRAZIONI, f), 'utf8')]));
const PULITO = new Map(FILE_SQL.map((f) => [f, senzaCommenti(GREZZO.get(f) ?? '')]));

/** Le funzioni che leggono le recensioni coi permessi del proprietario. */
const FUNZIONI = ['prodotti_con_voto_almeno', 'andamento_del_negozio', 'check_achievements_on_review'];

const portaLaCasella = (f: string) =>
  /ALTER TABLE IF EXISTS public\.reviews ADD COLUMN IF NOT EXISTS nascosta_il\b/i.test(PULITO.get(f) ?? '');

/** L'ultima definizione della funzione nel testo, fino al ; dopo il corpo. */
function definizione(sql: string, nome: string): string | null {
  let inizio = -1;
  for (const m of sql.matchAll(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${nome}\\(`, 'gi'))) inizio = m.index ?? -1;
  if (inizio < 0) return null;
  const dopo = sql.slice(inizio);
  const tag = /\bAS\s+(\$[A-Za-z_]*\$)/i.exec(dopo)?.[1];
  if (!tag) return null;
  const apre = dopo.indexOf(tag);
  const chiude = dopo.indexOf(tag, apre + tag.length);
  return dopo.slice(0, dopo.indexOf(';', chiude) + 1);
}

const id = (n: string) => `00000000-0000-0000-0000-${n.padStart(12, '0')}`;
const [A, B, C, D, E] = ['a1', 'b1', 'c1', 'd1', 'e1'].map(id);
const [S1, S2, S3, S4] = ['51', '52', '53', '54'].map(id);
const [U1, U2, U3, U4] = ['f1', 'f2', 'f3', 'f4'].map(id);

describe.skipIf(!BIN_POSTGRES)('ondata 3 · una recensione nascosta non conta da nessuna parte (database vero)', () => {
  let pg: Postgres;
  const comeUtente = (claims: Record<string, string>, sql: string) =>
    pg.psql(`
      BEGIN;
      DO $x$ BEGIN PERFORM set_config('request.jwt.claims', '${JSON.stringify(claims)}', true); END $x$;
      SET LOCAL ROLE authenticated;
      ${sql};
      COMMIT;`);
  const comeAnon = (sql: string) => pg.psql(`BEGIN; SET LOCAL ROLE anon; ${sql}; COMMIT;`);

  beforeAll(() => {
    pg = avviaPostgres();
    pg.psql(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
        $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $f$ SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $f$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated;
      CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
        $f$ SELECT coalesce(auth.jwt() ->> 'ruolo', '') = 'admin' $f$;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text);
      CREATE TABLE public.products (id uuid PRIMARY KEY, seller_id uuid);
      CREATE TABLE public.product_views (product_id uuid, user_id uuid, viewed_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE public.reviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid, user_id uuid, rating int NOT NULL);
      CREATE TABLE public.store_reviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, user_id uuid, rating int NOT NULL);
      CREATE TABLE public.traguardi (user_id uuid, codice text);
      CREATE FUNCTION public.unlock_achievement(p_user uuid, p_codice text) RETURNS void LANGUAGE sql AS
        $f$ INSERT INTO public.traguardi VALUES (p_user, p_codice) $f$;`);
    // Le funzioni come erano prima della casella «nascosta».
    const prima = FILE_SQL.filter((f) => !portaLaCasella(f));
    for (const nome of FUNZIONI) {
      const f = prima.filter((x) => definizione(PULITO.get(x) ?? '', nome)).pop();
      if (!f) throw new Error(`nessuna migrazione definisce ${nome}`);
      pg.psql(definizione(PULITO.get(f) ?? '', nome) ?? '');
    }
    pg.psql(`
      CREATE TRIGGER trg_review_achievements AFTER INSERT ON public.reviews
        FOR EACH ROW EXECUTE FUNCTION public.check_achievements_on_review();
      CREATE TRIGGER trg_store_review_achievements AFTER INSERT ON public.store_reviews
        FOR EACH ROW EXECUTE FUNCTION public.check_achievements_on_review();`);
    // Poi la migrazione della casella, intera e due volte.
    for (const f of FILE_SQL.filter(portaLaCasella)) {
      pg.psql(GREZZO.get(f) ?? '');
      pg.psql(GREZZO.get(f) ?? '');
    }
  }, 60_000);

  afterAll(() => pg?.ferma());

  it('il filtro per stelle del catalogo non conta le nascoste; rimessa visibile, torna', () => {
    pg.psql(`
      INSERT INTO public.products VALUES ('${A}', '${S1}'), ('${B}', '${S1}');
      INSERT INTO public.reviews (product_id, user_id, rating, nascosta_il) VALUES
        ('${A}', '${U1}', 2, NULL), ('${A}', '${U1}', 5, now()), ('${B}', '${U1}', 5, now());`);
    const conVoto = (min: number) =>
      comeAnon(`SELECT product_id FROM public.prodotti_con_voto_almeno(${min}) WHERE product_id IN ('${A}', '${B}') ORDER BY 1`);
    expect(conVoto(3)).toBe('');
    expect(conVoto(0)).toBe(A);
    pg.psql(`UPDATE public.reviews SET nascosta_il = NULL WHERE product_id = '${B}'`);
    expect(conVoto(3)).toBe(B);
    expect(conVoto(0)).toBe(`${A}\n${B}`);
  });

  it('il voto e il numero di recensioni che vede il negoziante contano solo le visibili', () => {
    pg.psql(`
      INSERT INTO public.products VALUES ('${C}', '${S2}');
      INSERT INTO public.store_reviews (store_id, user_id, rating, nascosta_il) VALUES
        ('${S2}', '${U2}', 4, NULL), ('${S2}', '${U2}', 1, now());
      INSERT INTO public.reviews (product_id, user_id, rating, nascosta_il) VALUES
        ('${C}', '${U2}', 5, NULL), ('${C}', '${U2}', 1, now());`);
    expect(comeUtente({ sub: S2, role: 'authenticated' }, 'SELECT voto_medio, recensioni FROM public.andamento_del_negozio()')).toBe('4.50|2');
  });

  it('le recensioni nascoste non fanno vincere «Top rated» né «5 recensioni»', () => {
    const traguardi = (uid: string) =>
      pg.psql(`SELECT string_agg(DISTINCT codice, ',' ORDER BY codice) FROM public.traguardi WHERE user_id = '${uid}'`);
    pg.psql(`
      INSERT INTO public.products VALUES ('${D}', '${S3}'), ('${E}', '${S4}');
      INSERT INTO public.reviews (product_id, user_id, rating, nascosta_il) SELECT '${D}', '${U3}', 5, now() FROM generate_series(1, 9);
      INSERT INTO public.reviews (product_id, user_id, rating, nascosta_il) VALUES ('${D}', '${U3}', 5, NULL);
      INSERT INTO public.reviews (product_id, user_id, rating, nascosta_il) SELECT '${E}', '${U4}', 5, NULL FROM generate_series(1, 10);`);
    expect(traguardi(S3)).toBe('');
    expect(traguardi(U3)).toBe('');
    // Controllo: con dieci recensioni visibili i traguardi arrivano, quindi lo zero sopra non è vuoto per caso.
    expect(traguardi(S4)).toBe('seller_top_rated');
    expect(traguardi(U4)).toBe('reviewer_5');
  });

  it('chi legge da fuori vede solo le visibili, lo staff tutte; le medie contano solo le visibili', () => {
    pg.psql(`
      ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.store_reviews ENABLE ROW LEVEL SECURITY;
      CREATE POLICY tutti_leggono ON public.reviews FOR SELECT TO anon, authenticated USING (true);
      CREATE POLICY tutti_leggono ON public.store_reviews FOR SELECT TO anon, authenticated USING (true);
      GRANT SELECT ON public.reviews, public.store_reviews TO anon, authenticated;`);
    const admin = { sub: U4, role: 'authenticated', ruolo: 'admin' };
    expect(comeAnon(`SELECT count(*) FROM public.reviews WHERE product_id = '${C}'`)).toBe('1');
    expect(comeAnon(`SELECT count(*) FROM public.store_reviews WHERE store_id = '${S2}'`)).toBe('1');
    expect(comeUtente(admin, `SELECT count(*) FROM public.reviews WHERE product_id = '${C}'`)).toBe('2');
    for (const chi of [(s: string) => comeAnon(s), (s: string) => comeUtente(admin, s)]) {
      expect(chi(`SELECT round(avg, 2) || '|' || count FROM public.product_rating_stats(ARRAY['${C}']::uuid[])`)).toBe('5.00|1');
      expect(chi(`SELECT round(avg, 2) || '|' || count FROM public.store_review_stats(ARRAY['${S2}']::uuid[])`)).toBe('4.00|1');
    }
  });
});
