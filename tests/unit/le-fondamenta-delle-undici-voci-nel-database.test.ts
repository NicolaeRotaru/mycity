import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BIN_POSTGRES, avviaPostgres, type Postgres } from './postgres-usa-e-getta';

/**
 * 4/12/2026 — LE FONDAMENTA DELLE UNDICI VOCI, SU UN POSTGRES VERO.
 *
 * Nicola: «di tutte e undici (le basi)… le fondamenta in verità». La migrazione 999zq apre cinque
 * posti dove scrivere: le note sui clienti, i numeri che il negozio dichiara, i collaboratori, le
 * vendite al banco, gli strumenti usati. Ognuno ha una regola su chi legge e chi scrive, e una regola
 * scritta in SQL si prova solo eseguendola: qui la migrazione gira davvero, due volte di fila, e poi
 * il negozio, un altro negozio, un cliente e il server provano a fare quello che possono e quello
 * che non devono.
 */

const MIGRAZIONE = readFileSync(join(process.cwd(), 'migrations', '999zq_le_fondamenta_delle_undici_voci.sql'), 'utf8');

const NEGOZIO = '00000000-0000-0000-0000-0000000000a1';
const ALTRO_NEGOZIO = '00000000-0000-0000-0000-0000000000a2';
const CLIENTE = '00000000-0000-0000-0000-0000000000c1';
const SCONOSCIUTO = '00000000-0000-0000-0000-0000000000c2';
const COLLABORATORE = '00000000-0000-0000-0000-0000000000d1';

describe.skipIf(!BIN_POSTGRES)('le fondamenta delle undici voci (database vero)', () => {
  let pg: Postgres;

  const come = (chi: string, sql: string) =>
    pg.psql(`
      BEGIN;
      DO $x$ BEGIN PERFORM set_config('request.jwt.claims', '{"sub":"${chi}","role":"authenticated"}', true); END $x$;
      SET LOCAL ROLE authenticated;
      ${sql};
      COMMIT;`);
  const comeServer = (sql: string) => pg.psql(`BEGIN; SET LOCAL ROLE service_role; ${sql}; COMMIT;`);
  /** «ok» se passa, altrimenti il messaggio del database. */
  const esito = (f: () => string): string => {
    try {
      f();
      return 'ok';
    } catch (e) {
      return (e as Error).message;
    }
  };

  beforeAll(() => {
    pg = avviaPostgres();
    pg.psql(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
        $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $f$ SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $f$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

      CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text);
      GRANT SELECT ON public.profiles TO authenticated, service_role;
      CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid, user_id uuid);
      ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
      CREATE POLICY orders_negozio_legge ON public.orders FOR SELECT TO authenticated USING (seller_id = auth.uid());
      GRANT SELECT ON public.orders TO authenticated, service_role;

      INSERT INTO auth.users VALUES ('${NEGOZIO}'), ('${ALTRO_NEGOZIO}'), ('${CLIENTE}'), ('${SCONOSCIUTO}'), ('${COLLABORATORE}');
      INSERT INTO public.profiles VALUES ('${NEGOZIO}', 'seller'), ('${ALTRO_NEGOZIO}', 'seller'), ('${CLIENTE}', 'buyer'), ('${SCONOSCIUTO}', 'buyer'), ('${COLLABORATORE}', 'buyer');
      INSERT INTO public.orders (seller_id, user_id) VALUES ('${NEGOZIO}', '${CLIENTE}');
    `);
    pg.psql(MIGRAZIONE);
  }, 60000);

  afterAll(() => pg?.ferma());

  it('si può rieseguire: la seconda volta non si ferma e non raddoppia niente', () => {
    expect(esito(() => pg.psql(MIGRAZIONE))).toBe('ok');
    expect(pg.psql(`SELECT count(*) FROM pg_policies WHERE tablename = 'collaboratori_del_negozio';`)).toBe('3');
  });

  describe('le note sui clienti', () => {
    it('il negozio scrive una nota su chi ha comprato da lui, e la rilegge', () => {
      come(NEGOZIO, `INSERT INTO public.note_sui_clienti (seller_id, cliente_id, nota) VALUES ('${NEGOZIO}', '${CLIENTE}', 'pane ben cotto')`);
      expect(come(NEGOZIO, `SELECT nota FROM public.note_sui_clienti WHERE cliente_id = '${CLIENTE}'`)).toBe('pane ben cotto');
    });

    it('non su una persona che da lui non ha mai comprato', () => {
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.note_sui_clienti (seller_id, cliente_id, nota) VALUES ('${NEGOZIO}', '${SCONOSCIUTO}', 'x')`))).toMatch(/row-level security/);
    });

    it('un altro negozio non la vede e non ci scrive a nome del primo', () => {
      expect(come(ALTRO_NEGOZIO, `SELECT count(*) FROM public.note_sui_clienti`)).toBe('0');
      expect(esito(() => come(ALTRO_NEGOZIO, `INSERT INTO public.note_sui_clienti (seller_id, cliente_id, nota) VALUES ('${NEGOZIO}', '${CLIENTE}', 'x')`))).toMatch(/row-level security|duplicate key/);
    });

    it('nessuno la cancella dal browser: si svuota, non si butta', () => {
      expect(esito(() => come(NEGOZIO, `DELETE FROM public.note_sui_clienti`))).toMatch(/permission denied/);
      come(NEGOZIO, `UPDATE public.note_sui_clienti SET nota = '' WHERE cliente_id = '${CLIENTE}'`);
      expect(come(NEGOZIO, `SELECT count(*) FROM public.note_sui_clienti`)).toBe('1');
    });

    it('oltre 500 caratteri non entra', () => {
      expect(esito(() => come(NEGOZIO, `UPDATE public.note_sui_clienti SET nota = repeat('a', 501)`))).toMatch(/check constraint/);
    });
  });

  describe('i numeri che dichiara il negozio', () => {
    it('il negozio scrive incasso, linea e persone, e li legge solo lui', () => {
      come(NEGOZIO, `INSERT INTO public.numeri_del_negozio_dichiarati (seller_id, incasso_annuo_euro, linea_mbps, persone_che_lavorano) VALUES ('${NEGOZIO}', 150000, 100, 3)`);
      expect(come(NEGOZIO, `SELECT incasso_annuo_euro || '/' || linea_mbps || '/' || persone_che_lavorano FROM public.numeri_del_negozio_dichiarati`)).toBe('150000/100/3');
      expect(come(ALTRO_NEGOZIO, `SELECT count(*) FROM public.numeri_del_negozio_dichiarati`)).toBe('0');
    });

    it('un cliente non ha niente da dichiarare', () => {
      expect(esito(() => come(CLIENTE, `INSERT INTO public.numeri_del_negozio_dichiarati (seller_id, incasso_annuo_euro) VALUES ('${CLIENTE}', 1000)`))).toMatch(/row-level security/);
    });

    it('zero persone o un incasso negativo non entrano', () => {
      expect(esito(() => come(NEGOZIO, `UPDATE public.numeri_del_negozio_dichiarati SET persone_che_lavorano = 0`))).toMatch(/check constraint/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.numeri_del_negozio_dichiarati SET incasso_annuo_euro = -5`))).toMatch(/check constraint/);
    });
  });

  describe('i collaboratori', () => {
    it('il negozio invita una persona con la sua email, e l’invito nasce senza persona collegata', () => {
      come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'marta@forno.it')`);
      expect(come(NEGOZIO, `SELECT stato || '/' || coalesce(collaboratore_id::text, 'nessuno') FROM public.collaboratori_del_negozio`)).toBe('invitato/nessuno');
    });

    it('il browser non collega una persona da solo, né all’invito né dopo', () => {
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email, collaboratore_id, stato) VALUES ('${NEGOZIO}', 'x@y.it', '${COLLABORATORE}', 'attivo')`))).toMatch(/permission denied/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.collaboratori_del_negozio SET collaboratore_id = '${COLLABORATORE}'`))).toMatch(/permission denied/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.collaboratori_del_negozio SET stato = 'attivo'`))).toMatch(/row-level security|check constraint/);
    });

    it('la persona non si aggancia da sola al pannello di un negozio', () => {
      expect(esito(() => come(COLLABORATORE, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'io@me.it')`))).toMatch(/row-level security/);
      expect(come(COLLABORATORE, `UPDATE public.collaboratori_del_negozio SET stato = 'archiviato' RETURNING 1`)).toBe('');
    });

    it('collegata dal server, la persona vede la sua riga; un altro negozio non vede niente', () => {
      comeServer(`UPDATE public.collaboratori_del_negozio SET collaboratore_id = '${COLLABORATORE}', stato = 'attivo', accettato_il = now() WHERE email = 'marta@forno.it'`);
      expect(come(COLLABORATORE, `SELECT email FROM public.collaboratori_del_negozio`)).toBe('marta@forno.it');
      expect(come(ALTRO_NEGOZIO, `SELECT count(*) FROM public.collaboratori_del_negozio`)).toBe('0');
    });

    it('il negozio archivia, non cancella; e un archiviato con persona non torna «invitato»', () => {
      expect(esito(() => come(NEGOZIO, `DELETE FROM public.collaboratori_del_negozio`))).toMatch(/permission denied/);
      come(NEGOZIO, `UPDATE public.collaboratori_del_negozio SET stato = 'archiviato' WHERE email = 'marta@forno.it'`);
      expect(esito(() => come(NEGOZIO, `UPDATE public.collaboratori_del_negozio SET stato = 'invitato' WHERE email = 'marta@forno.it'`))).toMatch(/check constraint/);
    });

    it('un’email scritta male o maiuscola non entra; la stessa email due volte nemmeno', () => {
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'Marta@Forno.it')`))).toMatch(/check constraint/);
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'senzachiocciola')`))).toMatch(/check constraint/);
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'marta@forno.it')`))).toMatch(/duplicate key/);
    });

    it('fino a venti inviti, archiviati compresi; il ventunesimo no', () => {
      for (let i = 2; i <= 20; i++) come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'p${i}@forno.it')`);
      expect(come(NEGOZIO, `SELECT public.quanti_collaboratori_miei()`)).toBe('20');
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'p21@forno.it')`))).toMatch(/row-level security/);
      expect(come(ALTRO_NEGOZIO, `SELECT public.quanti_collaboratori_miei()`), 'il conteggio non dice niente degli altri negozi').toBe('0');
    });
  });

  describe('le vendite al banco', () => {
    it('il negozio scrive a mano l’incasso di oggi', () => {
      come(NEGOZIO, `INSERT INTO public.vendite_al_banco (seller_id, giorno, totale_cents) VALUES ('${NEGOZIO}', (now() AT TIME ZONE 'Europe/Rome')::date, 45000)`);
      expect(come(NEGOZIO, `SELECT totale_cents || '/' || origine FROM public.vendite_al_banco`)).toBe('45000/a_mano');
    });

    it('non per domani, e non a nome della cassa', () => {
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.vendite_al_banco (seller_id, giorno, totale_cents) VALUES ('${NEGOZIO}', (now() AT TIME ZONE 'Europe/Rome')::date + 1, 1)`))).toMatch(/row-level security/);
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.vendite_al_banco (seller_id, giorno, origine, totale_cents) VALUES ('${NEGOZIO}', DATE '2026-12-01', 'cassa', 1)`))).toMatch(/row-level security/);
    });

    it('la riga della cassa la scrive il server, e il negozio non la ritocca', () => {
      comeServer(`INSERT INTO public.vendite_al_banco (seller_id, giorno, origine, totale_cents) VALUES ('${NEGOZIO}', DATE '2026-12-01', 'cassa', 9000)`);
      expect(come(NEGOZIO, `UPDATE public.vendite_al_banco SET totale_cents = 1 WHERE origine = 'cassa' RETURNING 1`)).toBe('');
      expect(come(NEGOZIO, `SELECT totale_cents FROM public.vendite_al_banco WHERE origine = 'cassa'`)).toBe('9000');
    });

    it('nessuno le cancella dal browser, e un altro negozio non le vede', () => {
      expect(esito(() => come(NEGOZIO, `DELETE FROM public.vendite_al_banco`))).toMatch(/permission denied/);
      expect(come(ALTRO_NEGOZIO, `SELECT count(*) FROM public.vendite_al_banco`)).toBe('0');
    });
  });

  describe('gli strumenti usati', () => {
    it('solo il server segna un uso; ogni chiamata ne aggiunge uno', () => {
      expect(esito(() => come(NEGOZIO, `SELECT public.segna_strumento_usato('${NEGOZIO}', 'scheda_dalla_foto')`))).toMatch(/permission denied/);
      comeServer(`SELECT public.segna_strumento_usato('${NEGOZIO}', 'scheda_dalla_foto')`);
      comeServer(`SELECT public.segna_strumento_usato('${NEGOZIO}', 'scheda_dalla_foto')`);
      expect(come(NEGOZIO, `SELECT usi FROM public.strumenti_usati_dal_negozio`)).toBe('2');
    });

    it('il negozio la legge ma non la scrive, e un altro negozio non la vede', () => {
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.strumenti_usati_dal_negozio (seller_id, strumento) VALUES ('${NEGOZIO}', 'scheda_dalla_foto')`))).toMatch(/permission denied/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.strumenti_usati_dal_negozio SET usi = 99`))).toMatch(/permission denied/);
      expect(come(ALTRO_NEGOZIO, `SELECT count(*) FROM public.strumenti_usati_dal_negozio`)).toBe('0');
    });

    it('uno strumento che non esiste non si segna', () => {
      expect(esito(() => comeServer(`SELECT public.segna_strumento_usato('${NEGOZIO}', 'qualcosa')`))).toMatch(/check constraint/);
    });
  });

  it('chi non è entrato non legge niente di tutto questo', () => {
    for (const t of ['note_sui_clienti', 'numeri_del_negozio_dichiarati', 'collaboratori_del_negozio', 'vendite_al_banco', 'strumenti_usati_dal_negozio']) {
      expect(esito(() => pg.psql(`BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.${t}; COMMIT;`)), t).toMatch(/permission denied/);
    }
  });

  it('quando una persona se ne va, le sue righe se ne vanno con lei', () => {
    pg.psql(`DELETE FROM auth.users WHERE id IN ('${CLIENTE}', '${COLLABORATORE}');`);
    expect(pg.psql(`SELECT count(*) FROM public.note_sui_clienti;`)).toBe('0');
    expect(pg.psql(`SELECT count(*) FROM public.collaboratori_del_negozio WHERE email = 'marta@forno.it';`)).toBe('0');
    pg.psql(`DELETE FROM auth.users WHERE id = '${NEGOZIO}';`);
    for (const t of ['numeri_del_negozio_dichiarati', 'collaboratori_del_negozio', 'vendite_al_banco', 'strumenti_usati_dal_negozio']) {
      expect(pg.psql(`SELECT count(*) FROM public.${t};`), t).toBe('0');
    }
  });
});
