/**
 * Un finto database per le prove dei rimborsi, che si comporta come quello vero nelle cose che
 * contano per i soldi:
 *
 *  ① le funzioni del database fanno quello che fanno le migrazioni: `accumula_rimborso` somma
 *    con il tetto del lordo dentro (124), `storna_rimborso` toglie (125), `wallet_credit` non
 *    accredita due volte la stessa chiave (098: risponde 23505; con `comeLa143` risponde senza
 *    errore e col saldo, come dopo la 143) e scrive la riga a diario in `wallet_ledger`;
 *  ② i filtri delle scritture si applicano DAVVERO (`eq`, `in`, `is`, `lt`, `like`, `ilike`): una
 *    scrittura che non trova righe non scrive niente, e chi la fa lo vede da `select('id')`;
 *  ③ i guasti si accendono a comando: l'accredito che cade, l'accredito che riesce ma perde la
 *    risposta, lo storno al negozio che cade, l'avviso agli amministratori che non si scrive, il
 *    segno del bonifico che non si scrive sull'ordine, l'email del cliente che non si legge, una
 *    colonna che il database non ha ancora (42703 in lettura, PGRST204 in scrittura, come PostgREST);
 *  ④ un id gia' usato si rifiuta con 23505, come la chiave primaria vera: e' cosi' che un avviso
 *    scritto con `unaVoltaPer` non arriva due volte.
 *
 * Chi legge riceve una COPIA della riga: come il database vero, le scritture fatte dopo non
 * cambiano quello che il codice aveva gia' letto.
 */

export type Riga = Record<string, unknown>;

export interface Guasti {
  /** `wallet_credit` risponde con questo errore e non accredita. */
  walletCredit?: { code?: string; message: string } | null;
  /** `wallet_credit` accredita davvero, ma la risposta si perde: arriva un errore di rete. */
  walletCreditaPoiCade?: boolean;
  /**
   * Le prossime N letture del diario del credito (`wallet_ledger`) cadono con un timeout. Serve
   * al guasto doppio: l'accredito perde la risposta E il diario non si legge.
   */
  diarioIlleggibile?: number;
  /** `storna_rimborso` risponde con questo errore. */
  stornaRimborso?: { code?: string; message: string } | null;
  /** Colonne che il database non ha (una migrazione non ancora applicata). */
  colonneMancanti?: string[];
  /** Tabelle che il database non ha: ogni lettura o scrittura risponde PGRST205, come PostgREST. */
  tabelleMancanti?: string[];
  /** Le scritture in `notifications` cadono con questo errore, e non scrivono niente. */
  notificheCadono?: { code?: string; message: string } | null;
  /**
   * L'insert in `notifications` scrive davvero, ma la risposta si perde: arriva un errore di rete.
   * Vale una volta.
   */
  notificheScrivonoPoiCadono?: boolean;
  /** La scrittura del segno del bonifico sull'ordine (`stripe_refund_id` che comincia con «bonifico:») cade. */
  segnoDelBonificoCade?: { code?: string; message: string } | null;
  /** La scrittura del segno del bonifico sull'ordine arriva, ma la risposta si perde. Vale una volta. */
  segnoDelBonificoScrittoPoiCade?: boolean;
  /** Le cancellazioni (`delete`) cadono con questo errore e non tolgono niente. */
  cancellazioniCadono?: { code?: string; message: string } | null;
  /** La lettura dell'utente (`auth.admin.getUserById`) risponde con questo errore. */
  utenteIlleggibile?: { status?: number; code?: string; message: string } | null;
}

export interface FintoDatabase {
  tabelle: Record<string, Riga[]>;
  /** Ogni RPC chiamata, in ordine. */
  rpc: Array<{ nome: string; args: Record<string, unknown> }>;
  /** Ogni scrittura riuscita, in ordine. */
  scritture: Array<{ tabella: string; tipo: 'update' | 'insert'; valori: Riga }>;
  /** Il diario del credito: una riga per accredito vero. */
  diarioCredito: Array<{ user: string; cents: number; reason: string; ref: string }>;
  guasti: Guasti;
  /** Comportamento di `wallet_credit` dopo la migrazione 143: doppione = nessun errore. */
  comeLa143: boolean;
  /**
   * Le email degli utenti, per `auth.admin.getUserById`. Chi non e' scritto qui ha `<id>@esempio.it`;
   * con `null` l'utente non esiste piu' (account cancellato) e la risposta e' «user not found», come Supabase.
   */
  email: Record<string, string | null>;
  client: {
    from: (tabella: string) => FintaQuery;
    rpc: (nome: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
    auth: {
      admin: {
        getUserById: (id: string) => Promise<{
          data: { user: { email: string } | null };
          error: { status?: number; code?: string; message: string } | null;
        }>;
      };
    };
  };
}

type Filtro = (r: Riga) => boolean;

function colonneDi(select: string): string[] {
  return select
    .split(',')
    .map((c) => c.trim().split(':').pop()!.split('(')[0].trim())
    .filter(Boolean);
}

class FintaQuery implements PromiseLike<{ data: unknown; error: unknown }> {
  private modo: 'select' | 'update' | 'insert' | 'delete' = 'select';
  private colonne = '*';
  private restituisce: string | null = null;
  private valori: Riga | Riga[] = {};
  private filtri: Filtro[] = [];
  private tetto: number | null = null;
  private salto = 0;
  private unaSola: 'single' | 'maybe' | null = null;

  constructor(private readonly tabella: string, private readonly db: FintoDatabase) {}

  select(colonne = '*') {
    if (this.modo === 'select') this.colonne = colonne;
    else this.restituisce = colonne;
    return this;
  }
  update(valori: Riga) {
    this.modo = 'update';
    this.valori = valori;
    return this;
  }
  insert(valori: Riga | Riga[]) {
    this.modo = 'insert';
    this.valori = valori;
    return this;
  }
  delete() {
    this.modo = 'delete';
    return this;
  }
  eq(colonna: string, valore: unknown) {
    this.filtri.push((r) => r[colonna] === valore);
    return this;
  }
  neq(colonna: string, valore: unknown) {
    this.filtri.push((r) => r[colonna] !== valore);
    return this;
  }
  in(colonna: string, valori: readonly unknown[]) {
    this.filtri.push((r) => valori.includes(r[colonna]));
    return this;
  }
  /** `lt` come SQL: un valore vuoto non e' minore di niente. Date ISO e numeri si confrontano come nel database. */
  lt(colonna: string, valore: string | number) {
    this.filtri.push((r) => r[colonna] != null && (r[colonna] as string | number) < valore);
    return this;
  }
  gt(colonna: string, valore: number) {
    this.filtri.push((r) => typeof r[colonna] === 'number' && (r[colonna] as number) > valore);
    return this;
  }
  is(colonna: string, valore: unknown) {
    this.filtri.push((r) => (r[colonna] ?? null) === valore);
    return this;
  }
  /** 16/10/2026 — `not(colonna, 'is', null)`: la lettura dei bonifici gia' fatti, come PostgREST. */
  not(colonna: string, operatore: string, valore: unknown) {
    // CUC-R17-003 — anche `not(colonna, 'eq', X)` (la potatura del registro lascia stare un'azione):
    // come in SQL, NOT (colonna = X) scarta anche le righe con la colonna vuota.
    if (operatore === 'eq') {
      this.filtri.push((r) => r[colonna] != null && r[colonna] !== valore);
      return this;
    }
    if (operatore !== 'is') throw new Error(`finto database: not(${operatore}) non lo so fare`);
    this.filtri.push((r) => (r[colonna] ?? null) !== valore);
    return this;
  }
  /** «oppure» alla PostgREST: «col.is.null», «col.eq.X», «col.neq.X» (neq scarta i vuoti, come SQL). */
  or(espressione: string) {
    const parti = espressione.split(',').map((parte) => {
      const [colonna, op, ...resto] = parte.split('.');
      const valore = resto.join('.');
      if (op === 'is' && valore === 'null') return (r: Riga) => (r[colonna] ?? null) === null;
      if (op === 'not' && valore === 'is.null') return (r: Riga) => (r[colonna] ?? null) !== null;
      if (op === 'eq') return (r: Riga) => String(r[colonna]) === valore;
      if (op === 'neq') return (r: Riga) => r[colonna] != null && String(r[colonna]) !== valore;
      throw new Error(`finto database: condizione .or() non capita: ${parte}`);
    });
    this.filtri.push((r) => parti.some((f) => f(r)));
    return this;
  }
  like(colonna: string, schema: string) {
    const re = new RegExp(`^${schema.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`);
    this.filtri.push((r) => typeof r[colonna] === 'string' && re.test(r[colonna] as string));
    return this;
  }
  /**
   * Collaudo del 17/10, primo giro — `ilike` come Postgres: `%` e `_` sono jolly, le maiuscole non
   * contano. Una prova lo sostituiva con `eq`, e cosi' una cancellazione «tutte le notifiche che
   * contengono l'email del cliente» non trovava niente nel finto e tutto nel database vero.
   */
  ilike(colonna: string, schema: string) {
    const re = new RegExp(
      `^${schema.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`,
      'is',
    );
    this.filtri.push((r) => typeof r[colonna] === 'string' && re.test(r[colonna] as string));
    return this;
  }
  order() {
    return this;
  }
  limit(n: number) {
    this.tetto = n;
    return this;
  }
  /** `range(da, a)` come PostgREST: dalla riga `da` alla riga `a` comprese (le pagine della lista dei bonifici). */
  range(da: number, a: number) {
    this.salto = da;
    this.tetto = a - da + 1;
    return this;
  }
  single() {
    this.unaSola = 'single';
    return this;
  }
  maybeSingle() {
    this.unaSola = 'maybe';
    return this;
  }

  private mancante(nomi: string[]): string | undefined {
    const mancanti = this.db.guasti.colonneMancanti ?? [];
    return nomi.find((n) => mancanti.includes(n));
  }

  private esegui(): { data: unknown; error: unknown } {
    if ((this.db.guasti.tabelleMancanti ?? []).includes(this.tabella)) {
      return {
        data: null,
        error: { code: 'PGRST205', message: `Could not find the table 'public.${this.tabella}' in the schema cache` },
      };
    }
    const righe = (this.db.tabelle[this.tabella] ??= []);
    if (this.modo === 'select' && this.tabella === 'wallet_ledger' && (this.db.guasti.diarioIlleggibile ?? 0) > 0) {
      this.db.guasti.diarioIlleggibile = (this.db.guasti.diarioIlleggibile ?? 0) - 1;
      return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    }
    if (this.modo === 'select') {
      const chiesta = this.mancante(this.colonne === '*' ? [] : colonneDi(this.colonne));
      if (chiesta) return { data: null, error: { code: '42703', message: `column ${this.tabella}.${chiesta} does not exist` } };
      // Come PostgREST: tornano SOLO le colonne chieste. Una colonna che il codice non chiede, il
      // codice non la vede — ed e' cosi' che una lettura dimenticata diventa un rosso qui.
      const chieste = this.colonne === '*' ? null : colonneDi(this.colonne);
      const proietta = (r: Riga): Riga => (chieste ? Object.fromEntries(chieste.map((c) => [c, r[c]])) : { ...r });
      let trovate = righe.filter((r) => this.filtri.every((f) => f(r))).map(proietta);
      if (this.salto > 0) trovate = trovate.slice(this.salto);
      if (this.tetto != null) trovate = trovate.slice(0, this.tetto);
      if (this.unaSola === 'single') {
        return trovate.length === 1
          ? { data: trovate[0], error: null }
          : { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
      }
      if (this.unaSola === 'maybe') return { data: trovate[0] ?? null, error: null };
      return { data: trovate, error: null };
    }

    if (this.modo === 'delete') {
      if (this.db.guasti.cancellazioniCadono) return { data: null, error: this.db.guasti.cancellazioniCadono };
      const restano = righe.filter((r) => !this.filtri.every((f) => f(r)));
      const tolte = righe.length - restano.length;
      righe.splice(0, righe.length, ...restano);
      return { data: null, error: null, count: tolte } as { data: unknown; error: unknown };
    }

    const nuove = Array.isArray(this.valori) ? this.valori : [this.valori];
    if (this.tabella === 'notifications' && this.db.guasti.notificheCadono) {
      return { data: null, error: this.db.guasti.notificheCadono };
    }
    if (
      this.tabella === 'orders' &&
      this.modo === 'update' &&
      this.db.guasti.segnoDelBonificoCade &&
      String((this.valori as Riga).stripe_refund_id ?? '').includes('bonifico:')
    ) {
      return { data: null, error: this.db.guasti.segnoDelBonificoCade };
    }
    if (this.modo === 'insert') {
      // Come la chiave primaria vera: un id gia' usato si rifiuta, e non si scrive niente.
      const usati = new Set(righe.map((r) => r.id).filter((id) => id != null));
      const doppione = nuove.some((v, i) => v.id != null && (usati.has(v.id) || nuove.findIndex((w) => w.id === v.id) !== i));
      if (doppione) {
        return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${this.tabella}_pkey"` } };
      }
    }
    const chiesta = this.mancante(nuove.flatMap((v) => Object.keys(v)));
    if (chiesta) {
      return { data: null, error: { code: 'PGRST204', message: `Could not find the '${chiesta}' column of '${this.tabella}' in the schema cache` } };
    }

    let toccate: Riga[];
    if (this.modo === 'update') {
      toccate = righe.filter((r) => this.filtri.every((f) => f(r)));
      for (const r of toccate) Object.assign(r, this.valori);
      if (toccate.length > 0) this.db.scritture.push({ tabella: this.tabella, tipo: 'update', valori: { ...(this.valori as Riga) } });
      if (
        this.tabella === 'orders' &&
        toccate.length > 0 &&
        this.db.guasti.segnoDelBonificoScrittoPoiCade &&
        String((this.valori as Riga).stripe_refund_id ?? '').includes('bonifico:')
      ) {
        this.db.guasti.segnoDelBonificoScrittoPoiCade = false;
        return { data: null, error: { message: 'FetchError: socket hang up' } };
      }
    } else {
      toccate = nuove.map((v) => ({ id: v.id ?? `${this.tabella}-${righe.length + 1}`, ...v }));
      righe.push(...toccate);
      for (const v of toccate) this.db.scritture.push({ tabella: this.tabella, tipo: 'insert', valori: { ...v } });
      if (this.tabella === 'notifications' && this.db.guasti.notificheScrivonoPoiCadono) {
        this.db.guasti.notificheScrivonoPoiCadono = false;
        return { data: null, error: { message: 'FetchError: socket hang up' } };
      }
    }
    if (this.restituisce == null) return { data: null, error: null };
    const restituite = this.restituisce === '*' ? null : colonneDi(this.restituisce);
    const copie = toccate.map((r) => (restituite ? Object.fromEntries(restituite.map((c) => [c, r[c]])) : { ...r }));
    if (this.unaSola === 'single') return { data: copie[0] ?? null, error: null };
    return { data: copie, error: null };
  }

  then<A = { data: unknown; error: unknown }, B = never>(
    ok?: ((v: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null,
    ko?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve(this.esegui()).then(ok, ko);
  }
}

export function creaFintoDatabase(tabelle: Record<string, Riga[]>, guasti: Guasti = {}): FintoDatabase {
  const db: FintoDatabase = {
    tabelle: Object.fromEntries(Object.entries(tabelle).map(([t, rr]) => [t, rr.map((r) => ({ ...r }))])),
    rpc: [],
    scritture: [],
    diarioCredito: [],
    guasti,
    comeLa143: false,
    email: {},
    client: undefined as unknown as FintoDatabase['client'],
  };

  const ordine = (id: unknown) => (db.tabelle.orders ?? []).find((o) => o.id === id);

  db.client = {
    from: (tabella: string) => new FintaQuery(tabella, db),
    rpc: async (nome: string, args: Record<string, unknown> = {}) => {
      db.rpc.push({ nome, args });
      // R08-006 (onda 2) — La funzione della cassa del fattorino (migrazione 999n) qui non c'è:
      // la guardia della cancellazione legge il registro, come prima della migrazione.
      if (nome === 'cassa_da_versare_del_fattorino') {
        return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nome}` } };
      }
      if (nome === 'accumula_rimborso') {
        const o = ordine(args.p_order_id);
        if (!o) return { data: null, error: { code: 'P0002', message: 'accumula_rimborso: ordine inesistente' } };
        const tetto = (o.gross_total_cents as number | null) ?? Math.round(Number(o.total_price ?? 0) * 100);
        const nuovo = Number(o.refunded_amount_cents ?? 0) + Number(args.p_delta);
        if (nuovo > tetto) return { data: [], error: null };
        o.refunded_amount_cents = nuovo;
        return { data: [{ totale_rimborsato: nuovo, totale_ordine: tetto }], error: null };
      }
      if (nome === 'storna_rimborso') {
        if (db.guasti.stornaRimborso) return { data: null, error: db.guasti.stornaRimborso };
        const o = ordine(args.p_order_id);
        if (!o) return { data: null, error: { code: 'P0002', message: 'storna_rimborso: ordine inesistente' } };
        o.refunded_amount_cents = Math.max(0, Number(o.refunded_amount_cents ?? 0) - Number(args.p_delta));
        return { data: o.refunded_amount_cents, error: null };
      }
      if (nome === 'wallet_credit') {
        if (db.guasti.walletCredit) return { data: null, error: db.guasti.walletCredit };
        const reason = String(args.p_reason);
        const ref = String(args.p_ref);
        const saldo = () => creditoDi(db, String(args.p_user));
        if (db.diarioCredito.some((m) => m.reason === reason && m.ref === ref)) {
          return db.comeLa143
            ? { data: saldo(), error: null }
            : { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        }
        db.diarioCredito.push({ user: String(args.p_user), cents: Number(args.p_cents), reason, ref });
        (db.tabelle.wallet_ledger ??= []).push({
          id: `wl-${db.diarioCredito.length}`, user_id: String(args.p_user), delta_cents: Number(args.p_cents), reason, ref,
        });
        if (db.guasti.walletCreditaPoiCade) {
          db.guasti.walletCreditaPoiCade = false;
          return { data: null, error: { message: 'FetchError: socket hang up' } };
        }
        return { data: saldo(), error: null };
      }
      return { data: null, error: null };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          if (db.guasti.utenteIlleggibile) return { data: { user: null }, error: db.guasti.utenteIlleggibile };
          const email = id in db.email ? db.email[id] : `${id}@esempio.it`;
          return email
            ? { data: { user: { email } }, error: null }
            : { data: { user: null }, error: { status: 404, code: 'user_not_found', message: 'User not found' } };
        },
      },
    },
  };
  return db;
}

/** Il credito accreditato a un cliente, sommando il diario. */
export function creditoDi(db: FintoDatabase, utente: string): number {
  return db.diarioCredito.filter((m) => m.user === utente).reduce((s, m) => s + m.cents, 0);
}

/** Le notifiche scritte, per titolo. */
export function notificheConTitolo(db: FintoDatabase, titolo: string): Riga[] {
  return (db.tabelle.notifications ?? []).filter((n) => String(n.title).includes(titolo));
}
