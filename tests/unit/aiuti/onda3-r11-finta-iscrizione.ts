import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Un finto Supabase per `iscriviAttivita` e `attivitaGiaIscritta` (lib/agenzia/nuova-attivita.ts), onda 3 · R11.
 *
 * Tiene in memoria gli utenti di Supabase Auth (email, segno in app_metadata, blocco), i profili e i
 * preventivi col link (stato, data di nascita). Capisce solo le forme di richiesta che quel file usa:
 * `select` con eq/lt/limit/maybeSingle o attesa diretta (con `profiles!inner(...)` unito), `upsert` con
 * o senza `.select()`, `rpc`. Ogni lettura degli utenti a pagine si conta in `pagineLette`.
 */

export type UtenteFinto = { id: string; email: string; banned_until?: string; app_metadata?: Record<string, unknown> };
export type LinkFinto = { seller_id: string; codice: string; stato: string; creato_il: string };

export type DatabaseFinto = {
  utenti: UtenteFinto[];
  profili: Map<string, Record<string, unknown>>;
  link: LinkFinto[];
  creati: Array<Record<string, unknown>>;
  pagineLette: number;
  /** Le chiamate a funzioni del database: nome e argomenti. */
  rpc: Array<{ nome: string; argomenti: Record<string, unknown> }>;
  /** Come risponde una funzione del database: `null` = «non c'è» (PGRST202), come prima della migrazione. */
  rispostaRpc: null | ((nome: string, argomenti: Record<string, unknown>) => { data: unknown; error: unknown });
};

export function nuovoDatabase(): DatabaseFinto {
  return { utenti: [], profili: new Map(), link: [], creati: [], pagineLette: 0, rpc: [], rispostaRpc: null };
}

const FRA_CENTO_ANNI = () => new Date(Date.now() + 100 * 365 * 86_400_000).toISOString();

export function fintoAdmin(db: DatabaseFinto): SupabaseClient {
  let ultimo = 0;
  const auth = {
    admin: {
      createUser: async (o: { email: string; app_metadata?: Record<string, unknown>; ban_duration?: string }) => {
        db.creati.push(o);
        if (db.utenti.some((u) => u.email.toLowerCase() === o.email.toLowerCase())) {
          return { data: { user: null }, error: { message: 'A user with this email address has already been registered' } };
        }
        ultimo += 1;
        const id = `00000000-0000-4000-8000-${String(1000 + ultimo).padStart(12, '0')}`;
        db.utenti.push({ id, email: o.email, ...(o.app_metadata ? { app_metadata: o.app_metadata } : {}), ...(o.ban_duration ? { banned_until: FRA_CENTO_ANNI() } : {}) });
        // Il grilletto handle_new_user: il profilo nasce «in attesa».
        db.profili.set(id, { id, role: 'seller', is_approved: false, approval_status: 'pending' });
        return { data: { user: { id } }, error: null };
      },
      getUserById: async (id: string) => ({ data: { user: db.utenti.find((u) => u.id === id) ?? null }, error: null }),
      listUsers: async ({ page = 1, perPage = 50 }: { page?: number; perPage?: number } = {}) => {
        db.pagineLette += 1;
        return { data: { users: db.utenti.slice((page - 1) * perPage, page * perPage) }, error: null };
      },
    },
  };

  const from = (tabella: string) => {
    const eq: Record<string, unknown> = {};
    const lt: Record<string, string> = {};
    let colonne = '*';
    const righe = (): Record<string, unknown>[] => {
      if (tabella === 'profiles') {
        const p = db.profili.get(String(eq.id));
        return p ? [p] : [];
      }
      if (tabella === 'preventivi_con_codice') {
        return db.link
          .filter((l) => (eq.seller_id === undefined || l.seller_id === eq.seller_id) && (lt.creato_il === undefined || l.creato_il < lt.creato_il))
          .map((l) => (colonne.includes('profiles!inner') ? { ...l, profiles: db.profili.get(l.seller_id) ?? null } : { ...l }))
          .filter((l) => !colonne.includes('profiles!inner') || (l as { profiles: unknown }).profiles !== null)
          .filter((l) => eq['profiles.store_name'] === undefined || (l as { profiles?: { store_name?: unknown } }).profiles?.store_name === eq['profiles.store_name']);
      }
      return [];
    };
    const q = {
      select: (c?: string) => { colonne = c ?? '*'; return q; },
      eq: (c: string, v: unknown) => { eq[c] = v; return q; },
      lt: (c: string, v: string) => { lt[c] = v; return q; },
      limit: () => q,
      maybeSingle: async () => ({ data: righe()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: righe(), error: null }).then(ok, ko),
      upsert: (riga: Record<string, unknown>, o?: { ignoreDuplicates?: boolean }) => {
        let esito: { data: unknown[]; error: null };
        if (tabella === 'profiles') {
          db.profili.set(String(riga.id), { ...db.profili.get(String(riga.id)), ...riga });
          esito = { data: [riga], error: null };
        } else if (tabella === 'preventivi_con_codice') {
          const c = db.link.find((l) => l.seller_id === riga.seller_id);
          if (c && o?.ignoreDuplicates) esito = { data: [], error: null };
          else {
            db.link.push({ seller_id: String(riga.seller_id), codice: String(riga.codice), stato: 'aperto', creato_il: new Date().toISOString() });
            esito = { data: [{ seller_id: riga.seller_id }], error: null };
          }
        } else esito = { data: [], error: null };
        const p = Promise.resolve(esito);
        return Object.assign(p, { select: () => p });
      },
    };
    return q;
  };

  const rpc = async (nome: string, argomenti: Record<string, unknown>) => {
    db.rpc.push({ nome, argomenti });
    if (!db.rispostaRpc) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nome} in the schema cache` } };
    return db.rispostaRpc(nome, argomenti);
  };

  return { auth, from, rpc } as unknown as SupabaseClient;
}
