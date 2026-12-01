/**
 * Un finto database per l'archivio delle attività (29/11/2026).
 *
 * Tiene le righe vere in memoria e applica i filtri che le rotte usano (eq, in, is, lt, order, limit),
 * l'indice unico «una archiviazione aperta per attività» (23505) e il servizio di accesso con
 * `banned_until`. Così la prova guarda lo STATO dopo la chiamata — chi è ancora in tabella, chi entra,
 * cosa ha ricevuto n8n — e non una lista di chiamate.
 */

type Riga = Record<string, unknown>;
type Utente = { id: string; email: string; phone?: string | null; banned_until: string | null; user_metadata?: Riga };

const durataInMs = (d: string) => (d === 'none' ? 0 : Number.parseInt(d, 10) * 3_600_000);

export function fintoArchivio(semina: { tabelle: Record<string, Riga[]>; utenti: Utente[] }) {
  const tabelle: Record<string, Riga[]> = {};
  for (const [nome, righe] of Object.entries(semina.tabelle)) tabelle[nome] = righe.map((r) => ({ ...r }));
  const utenti = new Map(semina.utenti.map((u) => [u.id, { ...u }]));
  const conti = { deleteUser: 0 };
  let progressivo = 0;

  const tabella = (nome: string) => (tabelle[nome] ??= []);

  function from(nome: string) {
    const filtri: Array<(r: Riga) => boolean> = [];
    let operazione: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let valori: Riga | null = null;
    let restituisci = false;
    let limite = Infinity;
    let ordine: { col: string; asc: boolean } | null = null;

    const esegui = (): { data: unknown; error: unknown } => {
      const righe = tabella(nome);
      if (operazione === 'insert') {
        const nuova: Riga = { id: `riga-${++progressivo}`, archiviata_il: new Date().toISOString(), riaperta_il: null, persona_tolta_il: null, ...valori };
        if (nome === 'attivita_archiviate' && righe.some((r) => r.id_attivita === nuova.id_attivita && r.riaperta_il == null)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "attivita_archiviate_una_aperta"' } };
        }
        righe.push(nuova);
        return { data: restituisci ? [nuova] : null, error: null };
      }
      const colpite = righe.filter((r) => filtri.every((f) => f(r)));
      if (operazione === 'update') {
        for (const r of colpite) Object.assign(r, valori);
        return { data: restituisci ? colpite.map((r) => ({ ...r })) : null, error: null };
      }
      if (operazione === 'delete') {
        tabelle[nome] = righe.filter((r) => !colpite.includes(r));
        return { data: null, error: null };
      }
      let out = colpite.map((r) => ({ ...r }));
      if (ordine) {
        const { col, asc } = ordine;
        out = out.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (asc ? 1 : -1));
      }
      return { data: out.slice(0, limite), error: null };
    };

    const q: Record<string, unknown> = {
      select: () => { restituisci = true; return q; },
      insert: (v: Riga) => { operazione = 'insert'; valori = v; return q; },
      update: (v: Riga) => { operazione = 'update'; valori = v; return q; },
      delete: () => { operazione = 'delete'; return q; },
      eq: (c: string, v: unknown) => { filtri.push((r) => r[c] === v); return q; },
      in: (c: string, v: unknown[]) => { filtri.push((r) => v.includes(r[c])); return q; },
      is: (c: string, v: unknown) => { filtri.push((r) => (v === null ? r[c] == null : r[c] === v)); return q; },
      lt: (c: string, v: string) => { filtri.push((r) => String(r[c]) < v); return q; },
      ilike: (c: string, v: string) => { filtri.push((r) => String(r[c]).toLowerCase() === v.toLowerCase()); return q; },
      order: (col: string, o?: { ascending?: boolean }) => { ordine = { col, asc: o?.ascending !== false }; return q; },
      limit: (n: number) => { limite = n; return q; },
      single: async () => {
        const r = esegui();
        if (r.error) return r;
        const d = r.data as Riga[] | null;
        if (!d || d.length === 0) return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
        return { data: d[0], error: null };
      },
      maybeSingle: async () => {
        const r = esegui();
        if (r.error) return r;
        const d = r.data as Riga[] | null;
        return { data: d?.[0] ?? null, error: null };
      },
      then: (ok: (x: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(esegui()).then(ok, ko),
    };
    return q;
  }

  const admin = {
    from,
    async rpc(nome: string, args: Riga) {
      if (nome === 'togli_la_persona_dall_accesso') {
        const id = String(args.p_id);
        const seiMesiFa = new Date();
        seiMesiFa.setUTCMonth(seiMesiFa.getUTCMonth() - 6);
        const ok = tabella('attivita_archiviate').some(
          (r) => r.id_attivita === id && r.riaperta_il == null && String(r.archiviata_il) < seiMesiFa.toISOString(),
        );
        if (!ok) return { data: null, error: { code: '23514', message: 'attività non archiviata da più di 6 mesi: non si tocca' } };
        const u = utenti.get(id);
        if (u) { u.phone = null; u.user_metadata = {}; }
        return { data: null, error: null };
      }
      if (nome === 'attivita_archiviata') {
        return { data: tabella('attivita_archiviate').some((r) => r.id_attivita === args.p_id && r.riaperta_il == null), error: null };
      }
      return { data: null, error: { code: 'PGRST202', message: `funzione ${nome} non prevista` } };
    },
    auth: {
      admin: {
        async getUserById(id: string) {
          const u = utenti.get(id);
          return u ? { data: { user: { ...u } }, error: null } : { data: { user: null }, error: { code: 'user_not_found', status: 404, message: 'User not found' } };
        },
        async updateUserById(id: string, attr: { ban_duration?: string; email?: string; user_metadata?: Riga }) {
          const u = utenti.get(id);
          if (!u) return { data: null, error: { message: 'User not found' } };
          if (attr.ban_duration !== undefined) {
            u.banned_until = attr.ban_duration === 'none' ? null : new Date(Date.now() + durataInMs(attr.ban_duration)).toISOString();
          }
          if (attr.email) u.email = attr.email;
          if (attr.user_metadata) u.user_metadata = attr.user_metadata;
          return { data: { user: u }, error: null };
        },
        async deleteUser() { conti.deleteUser += 1; return { error: null }; },
      },
    },
    storage: {
      from: () => ({
        list: async () => ({ data: [], error: null }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
  };

  return { admin, tabelle: () => tabelle, utente: (id: string) => utenti.get(id), conti };
}
