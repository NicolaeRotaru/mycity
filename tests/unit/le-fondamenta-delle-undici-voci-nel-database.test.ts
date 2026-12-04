import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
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
 *
 * 4/12/2026, sera (collaudo dei permessi) — La prima versione girava la migrazione da superutente,
 * dove i permessi di default non esistono. Supabase invece dà da solo TUTTI i permessi su ogni tabella
 * e funzione nuova ad anon, authenticated e service_role: una migrazione che si dimentica un REVOKE lì
 * lascia aperto, e qui sembrava chiusa. Su 9 errori messi apposta nella migrazione la prova ne vedeva
 * 1. Adesso la migrazione gira come un proprietario NON superutente con gli stessi permessi di default
 * di Supabase, i permessi si leggono uno per uno, e il tetto dei 20 inviti si prova anche con un
 * inserimento in blocco e con due richieste in contemporanea.
 */

const MIGRAZIONE = readFileSync(join(process.cwd(), 'migrations', '999zq_le_fondamenta_delle_undici_voci.sql'), 'utf8');

const NEGOZIO = '00000000-0000-0000-0000-0000000000a1';
const ALTRO_NEGOZIO = '00000000-0000-0000-0000-0000000000a2';
const CLIENTE = '00000000-0000-0000-0000-0000000000c1';
const SCONOSCIUTO = '00000000-0000-0000-0000-0000000000c2';
const COLLABORATORE = '00000000-0000-0000-0000-0000000000d1';
const TERZO_NEGOZIO = '00000000-0000-0000-0000-0000000000a3';
const QUARTO_NEGOZIO = '00000000-0000-0000-0000-0000000000a4';

const claims = (chi: string) =>
  `DO $x$ BEGIN PERFORM set_config('request.jwt.claims', '{"sub":"${chi}","role":"authenticated"}', true); END $x$;`;

describe.skipIf(!BIN_POSTGRES)('le fondamenta delle undici voci (database vero)', () => {
  let pg: Postgres;

  const come = (chi: string, sql: string) =>
    pg.psql(`
      BEGIN;
      ${claims(chi)}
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
      -- Il proprietario delle tabelle, come «postgres» su Supabase: non superutente.
      CREATE ROLE proprietario NOLOGIN NOSUPERUSER BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      GRANT REFERENCES, SELECT ON auth.users TO proprietario;
      GRANT USAGE, CREATE ON SCHEMA public TO proprietario;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
        $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
        $f$ SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $f$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role, proprietario;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

      CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text);
      ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
      CREATE POLICY profili_propri ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid());
      GRANT SELECT ON public.profiles TO authenticated, service_role, proprietario;
      -- Le colonne degli ordini che servono al conto delle vendite (migrations/126 e seguenti).
      CREATE TABLE public.orders (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid, user_id uuid,
        total_price numeric NOT NULL DEFAULT 0, refunded_amount_cents integer NOT NULL DEFAULT 0,
        shipping_cost numeric NOT NULL DEFAULT 0, delivery_fee_cents integer NOT NULL DEFAULT 0,
        payment_status text, delivery_status text, dispute_status text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
      CREATE POLICY orders_negozio_legge ON public.orders FOR SELECT TO authenticated USING (seller_id = auth.uid());
      CREATE POLICY orders_cliente_legge ON public.orders FOR SELECT TO authenticated USING (user_id = auth.uid());
      GRANT SELECT ON public.orders TO authenticated, service_role, proprietario;

      -- I permessi di default di Supabase: tutto, su ogni oggetto nuovo, ai tre ruoli.
      ALTER DEFAULT PRIVILEGES FOR ROLE proprietario IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE proprietario IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE proprietario IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

      INSERT INTO auth.users VALUES ('${NEGOZIO}'), ('${ALTRO_NEGOZIO}'), ('${CLIENTE}'), ('${SCONOSCIUTO}'), ('${COLLABORATORE}'), ('${TERZO_NEGOZIO}'), ('${QUARTO_NEGOZIO}');
      INSERT INTO public.profiles VALUES ('${NEGOZIO}', 'seller'), ('${ALTRO_NEGOZIO}', 'seller'), ('${CLIENTE}', 'buyer'), ('${SCONOSCIUTO}', 'buyer'), ('${COLLABORATORE}', 'buyer'), ('${TERZO_NEGOZIO}', 'seller'), ('${QUARTO_NEGOZIO}', 'seller');
      INSERT INTO public.orders (seller_id, user_id) VALUES ('${NEGOZIO}', '${CLIENTE}');
    `);
    pg.psql(`SET ROLE proprietario;\n${MIGRAZIONE}`);
  }, 60000);

  afterAll(() => pg?.ferma());

  it('si può rieseguire: la seconda volta non si ferma e non raddoppia niente', () => {
    expect(esito(() => pg.psql(`SET ROLE proprietario;\n${MIGRAZIONE}`))).toBe('ok');
    expect(pg.psql(`SELECT count(*) FROM pg_policies WHERE tablename = 'collaboratori_del_negozio';`)).toBe('3');
    expect(pg.psql(`SELECT count(*) FROM pg_trigger WHERE tgname = 'collaboratori_tetto';`)).toBe('1');
  });

  describe('i permessi, uno per uno (Supabase li dà tutti da solo)', () => {
    const tabella = (ruolo: string, t: string, cosa: string) => pg.psql(`SELECT has_table_privilege('${ruolo}', 'public.${t}', '${cosa}')`);
    const funzione = (ruolo: string, f: string) => pg.psql(`SELECT has_function_privilege('${ruolo}', 'public.${f}', 'EXECUTE')`);
    const TABELLE = ['note_sui_clienti', 'numeri_del_negozio_dichiarati', 'collaboratori_del_negozio', 'vendite_al_banco', 'strumenti_usati_dal_negozio'];

    it('chi non è entrato non ha nessun permesso su nessuna tabella', () => {
      for (const t of TABELLE) for (const cosa of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        expect(tabella('anon', t, cosa), `anon ${cosa} ${t}`).toBe('f');
      }
    });

    it('chi è entrato non può cancellare, svuotare, agganciare chiavi o grilletti', () => {
      for (const t of TABELLE) for (const cosa of ['DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        expect(tabella('authenticated', t, cosa), `authenticated ${cosa} ${t}`).toBe('f');
      }
    });

    it('sugli strumenti usati legge e basta; sugli inviti scrive solo email e stato', () => {
      expect(tabella('authenticated', 'strumenti_usati_dal_negozio', 'SELECT')).toBe('t');
      expect(tabella('authenticated', 'strumenti_usati_dal_negozio', 'INSERT')).toBe('f');
      expect(tabella('authenticated', 'strumenti_usati_dal_negozio', 'UPDATE')).toBe('f');
      const colonna = (c: string, cosa: string) => pg.psql(`SELECT has_column_privilege('authenticated', 'public.collaboratori_del_negozio', '${c}', '${cosa}')`);
      expect(colonna('email', 'INSERT')).toBe('t');
      expect(colonna('stato', 'INSERT')).toBe('f');
      expect(colonna('collaboratore_id', 'INSERT')).toBe('f');
      expect(colonna('stato', 'UPDATE')).toBe('t');
      for (const c of ['collaboratore_id', 'email', 'seller_id', 'accettato_il']) expect(colonna(c, 'UPDATE'), c).toBe('f');
    });

    it('le funzioni di servizio non le chiama il browser; il conto delle vendite sì, ma solo chi è entrato', () => {
      for (const f of ['segna_strumento_usato(uuid, text)', 'collaboratori_tetto_degli_inviti()', 'fondamenta_aggiornato_adesso()']) {
        expect(funzione('anon', f), `anon ${f}`).toBe('f');
        expect(funzione('authenticated', f), `authenticated ${f}`).toBe('f');
      }
      expect(funzione('service_role', 'segna_strumento_usato(uuid, text)')).toBe('t');
      expect(funzione('authenticated', 'vendite_online_dell_anno()')).toBe('t');
      expect(funzione('anon', 'vendite_online_dell_anno()')).toBe('f');
    });

    it('nessuna funzione scavalca il percorso di ricerca', () => {
      expect(pg.psql(`
        SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname IN ('segna_strumento_usato', 'collaboratori_tetto_degli_inviti', 'fondamenta_aggiornato_adesso', 'vendite_online_dell_anno')
           AND NOT coalesce(p.proconfig @> ARRAY['search_path=""'], false)`)).toBe('');
    });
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

    it('la nota non si sposta su un’altra persona né su un altro negozio', () => {
      expect(esito(() => come(NEGOZIO, `UPDATE public.note_sui_clienti SET cliente_id = '${SCONOSCIUTO}' WHERE cliente_id = '${CLIENTE}'`))).toMatch(/row-level security/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.note_sui_clienti SET seller_id = '${ALTRO_NEGOZIO}' WHERE cliente_id = '${CLIENTE}'`))).toMatch(/row-level security/);
    });

    it('la data di aggiornamento la mette il database, non il browser', () => {
      come(NEGOZIO, `UPDATE public.note_sui_clienti SET nota = 'ben cotto', aggiornato_il = '2000-01-01' WHERE cliente_id = '${CLIENTE}'`);
      expect(come(NEGOZIO, `SELECT aggiornato_il > now() - interval '1 minute' FROM public.note_sui_clienti`)).toBe('t');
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

    it('i numeri non si regalano a un altro negozio, e la data la mette il database', () => {
      expect(esito(() => come(NEGOZIO, `UPDATE public.numeri_del_negozio_dichiarati SET seller_id = '${ALTRO_NEGOZIO}'`))).toMatch(/row-level security/);
      come(ALTRO_NEGOZIO, `INSERT INTO public.numeri_del_negozio_dichiarati (seller_id, linea_mbps, aggiornato_il) VALUES ('${ALTRO_NEGOZIO}', 20, '2000-01-01')`);
      expect(come(ALTRO_NEGOZIO, `SELECT aggiornato_il > now() - interval '1 minute' FROM public.numeri_del_negozio_dichiarati`)).toBe('t');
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
      // Nemmeno nascosto dietro un archiviare, che lo stato lo permetterebbe.
      expect(esito(() => come(NEGOZIO, `UPDATE public.collaboratori_del_negozio SET collaboratore_id = '${COLLABORATORE}', stato = 'archiviato'`))).toMatch(/permission denied/);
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
      expect(come(NEGOZIO, `SELECT count(*) FROM public.collaboratori_del_negozio WHERE seller_id = '${NEGOZIO}'`)).toBe('20');
      expect(esito(() => come(NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${NEGOZIO}', 'p21@forno.it')`))).toMatch(/al massimo 20 inviti/);
      // Il tetto è per negozio: un altro ne ha venti suoi.
      come(ALTRO_NEGOZIO, `INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${ALTRO_NEGOZIO}', 'a@b.it')`);
    });

    it('venticinque inviti in un colpo solo non scavalcano il tetto: non ne entra nessuno', () => {
      expect(esito(() => come(TERZO_NEGOZIO, `
        INSERT INTO public.collaboratori_del_negozio (seller_id, email)
        SELECT '${TERZO_NEGOZIO}', 'blocco' || g || '@forno.it' FROM generate_series(1, 25) g`))).toMatch(/al massimo 20 inviti/);
      expect(pg.psql(`SELECT count(*) FROM public.collaboratori_del_negozio WHERE seller_id = '${TERZO_NEGOZIO}'`)).toBe('0');
    });

    it('due richieste in contemporanea sul diciannovesimo invito: ne entra una sola', async () => {
      comeServer(`INSERT INTO public.collaboratori_del_negozio (seller_id, email) SELECT '${QUARTO_NEGOZIO}', 'gara' || g || '@forno.it' FROM generate_series(1, 19) g`);
      const sessione = () => {
        const p = spawn(join(pg.bin, 'psql'), ['-X', '-q', '-At', '-h', pg.cartella, '-U', 'postgres', '-d', 'postgres']);
        let uscita = '';
        let errori = '';
        p.stdout.on('data', (d) => (uscita += String(d)));
        p.stderr.on('data', (d) => (errori += String(d)));
        return {
          scrivi: (sql: string) => p.stdin.write(`${sql}\n`),
          uscita: () => uscita,
          errori: () => errori,
          chiudi: () => new Promise<void>((fatto) => { p.on('close', () => fatto()); p.stdin.end('\\q\n'); }),
        };
      };
      const finché = async (condizione: () => boolean, ms = 10_000) => {
        const inizio = Date.now();
        while (!condizione()) {
          if (Date.now() - inizio > ms) throw new Error('tempo scaduto');
          await new Promise((r) => setTimeout(r, 20));
        }
      };
      const invito = (email: string) =>
        `BEGIN; ${claims(QUARTO_NEGOZIO)} SET LOCAL ROLE authenticated; INSERT INTO public.collaboratori_del_negozio (seller_id, email) VALUES ('${QUARTO_NEGOZIO}', '${email}'); \\echo INSERITO`;
      const a = sessione();
      const b = sessione();
      a.scrivi(invito('primo@forno.it'));
      await finché(() => a.uscita().includes('INSERITO'));
      b.scrivi(invito('secondo@forno.it'));
      // La seconda aspetta il lucchetto del negozio: senza, entrerebbe subito anche lei.
      await new Promise((r) => setTimeout(r, 400));
      expect(b.uscita()).not.toContain('INSERITO');
      a.scrivi('COMMIT;');
      await finché(() => b.errori().includes('al massimo 20 inviti') || b.uscita().includes('INSERITO'));
      b.scrivi('COMMIT;');
      await Promise.all([a.chiudi(), b.chiudi()]);
      expect(b.errori()).toContain('al massimo 20 inviti');
      expect(pg.psql(`SELECT count(*) FROM public.collaboratori_del_negozio WHERE seller_id = '${QUARTO_NEGOZIO}'`)).toBe('20');
    }, 30_000);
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

    it('una riga scritta a mano non diventa della cassa, non va nel futuro e non cambia negozio', () => {
      const oggi = `(now() AT TIME ZONE 'Europe/Rome')::date`;
      expect(esito(() => come(NEGOZIO, `UPDATE public.vendite_al_banco SET origine = 'cassa' WHERE origine = 'a_mano'`))).toMatch(/row-level security|duplicate key/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.vendite_al_banco SET giorno = ${oggi} + 1 WHERE origine = 'a_mano'`))).toMatch(/row-level security/);
      expect(esito(() => come(NEGOZIO, `UPDATE public.vendite_al_banco SET seller_id = '${ALTRO_NEGOZIO}' WHERE origine = 'a_mano'`))).toMatch(/row-level security/);
      expect(come(NEGOZIO, `SELECT origine || '/' || (giorno = ${oggi}) FROM public.vendite_al_banco WHERE totale_cents = 45000`)).toBe('a_mano/true');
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

  describe('le vendite online dell’anno', () => {
    it('contano solo gli ordini pagati per intero, senza contestazioni, meno rimborsi e spedizione', () => {
      pg.psql(`
        INSERT INTO public.orders (seller_id, user_id, total_price, shipping_cost, delivery_fee_cents, refunded_amount_cents, payment_status, delivery_status, dispute_status, created_at) VALUES
          -- conta: 100 euro, meno 5 di spedizione e 2 di quota di consegna
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 100, 5, 200, 0, 'PAID', 'DELIVERED', NULL, now() - interval '10 days'),
          -- conta: ritiro in negozio da 50 euro, con 10 tornati al cliente
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 50, 0, 0, 1000, 'PAID', NULL, NULL, now() - interval '20 days'),
          -- non conta: rimborsato in parte (1.000 euro, 900 tornati)
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 1000, 0, 0, 90000, 'PARTIALLY_REFUNDED', 'DELIVERED', NULL, now()),
          -- non conta: contestazione persa
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 800, 0, 0, 0, 'PARTIALLY_REFUNDED', 'DELIVERED', 'LOST', now()),
          -- non conta: contestazione aperta su un ordine pagato
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 300, 0, 0, 0, 'PAID', 'DELIVERED', 'needs_response', now()),
          -- non conta: annullato
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 200, 0, 0, 0, 'PAID', 'CANCELED', NULL, now()),
          -- non conta: più di un anno fa
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 400, 0, 0, 0, 'PAID', 'DELIVERED', NULL, now() - interval '400 days'),
          -- non conta: non pagato
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 70, 0, 0, 0, 'PENDING', NULL, NULL, now()),
          -- non va sotto zero: rimborsato più del totale
          ('${TERZO_NEGOZIO}', '${CLIENTE}', 10, 0, 0, 5000, 'PAID', 'DELIVERED', NULL, now());`);
      expect(come(TERZO_NEGOZIO, `SELECT public.vendite_online_dell_anno()`)).toBe(String(9300 + 4000));
    });

    it('ognuno conta i suoi: un altro negozio e un cliente leggono zero', () => {
      expect(come(ALTRO_NEGOZIO, `SELECT public.vendite_online_dell_anno()`)).toBe('0');
      expect(come(CLIENTE, `SELECT public.vendite_online_dell_anno()`)).toBe('0');
      expect(esito(() => pg.psql(`BEGIN; SET LOCAL ROLE anon; SELECT public.vendite_online_dell_anno(); COMMIT;`))).toMatch(/permission denied/);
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
      expect(pg.psql(`SELECT count(*) FROM public.${t} WHERE seller_id = '${NEGOZIO}';`), t).toBe('0');
    }
    expect(pg.psql(`SELECT count(*) FROM public.numeri_del_negozio_dichiarati;`), 'quelle degli altri negozi restano').toBe('1');
  });
});
