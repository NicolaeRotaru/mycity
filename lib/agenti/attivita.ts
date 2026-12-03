import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { FASCE as LISTINO, type Abbonamento, type ServizioAgenzia } from '@/lib/agenzia/preventivo';
import { fraseVisita } from '@/lib/agenzia/visita';
import { leggiServiziScelti } from '@/lib/agenzia/servizi-scelti';
import { leggiSceltaMyCity } from '@/lib/agenzia/solo-mycity';
import { passiDiSdg, type Passo } from '@/lib/agenti/passi-di-sdg';

export { passiDiSdg, type Passo };

/**
 * L'ATTIVITÀ DI UN AGENTE, DOPO IL «SÌ» — 27/11/2026.
 *
 * Nicola, 27/11 17:25: quando il titolare conferma dal link, la pagina dell'agente «deve aggiornarsi e portarlo alla
 * pagina con su scritto tutte le cose che deve fare adesso SDG». Qui il server legge, per una scheda (`lavoro`), il
 * preventivo che ne è nato (migrazione 999c) e, se c'è, l'ordine di servizio di SDG; e compone i passi di SDG per
 * QUEL cliente nella fascia scelta. Un agente vede solo le attività che ha portato lui; l'admin tutte (come
 * app/api/agente/stato). Il link col codice torna solo finché il preventivo è aperto: dopo non serve più.
 *
 * 3/12/2026 — Nicola: «una volta che il cliente si è iscritto tramite il link, il venditore vede il resoconto:
 * iscritto, i servizi selezionati ed il giorno e ora dell'appuntamento». Per il resoconto
 * (components/agenti/Resoconto.tsx) tornano anche `servizi` (quelli confermati dal titolare: prima l'ordine di
 * SDG, poi il preventivo, migrazione 999h) e `gratis` («Solo MyCity»: niente abbonamento, niente servizi, niente
 * ordine di SDG, ma l'appuntamento sì). Con «Solo MyCity» l'ordine di SDG non c'è: giorno e ora si leggono solo
 * dal preventivo.
 */

export type StatoAttivita = 'aperto' | 'accettato' | 'chiuso';

export type AttivitaDopoIlSi = {
  stato: StatoAttivita;
  nome: string;
  fascia: Abbonamento | null;
  accettatoIl: string | null;
  visitaIl: string | null;
  visita: string;
  /** 3/12 — I servizi del titolare; `null` = nessuna scelta salvata (valgono tutti e quattro); `[]` con «Solo MyCity». */
  servizi: ServizioAgenzia[] | null;
  /** 3/12 — Entrato con «Solo MyCity», gratis: niente abbonamento né servizi, a SDG non tocca niente. */
  gratis: boolean;
  link: string | null;
  ordine: { pianoOrigine: 'sito' | 'ad'; pianoStato: string; contenuti: number; periodo: string | null } | null;
  passi: Passo[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fasciaValida = (f: unknown): f is Abbonamento => typeof f === 'string' && f in LISTINO;

/** L'attività nata da una scheda, se l'agente può vederla; `null` se non c'è o non è sua. Lancia solo per un guasto. */
export async function attivitaDelLavoro(admin: SupabaseClient, lavoro: string, chi: { email: string; admin: boolean }): Promise<AttivitaDopoIlSi | null> {
  if (!UUID.test(lavoro)) return null;
  const letto = await admin
    .from('preventivi_con_codice')
    .select('seller_id, codice, stato, fascia_scelta, accettato_il, agente_email, profiles!inner(store_name)')
    .eq('lavoro', lavoro.toLowerCase())
    .order('creato_il', { ascending: false })
    .limit(1);
  if (letto.error) throw new Error(`attività non letta: ${letto.error.message}`);
  const riga = (letto.data ?? [])[0] as unknown as {
    seller_id: string; codice: string; stato: StatoAttivita; fascia_scelta: string | null; accettato_il: string | null; agente_email: string | null;
    profiles: { store_name: string | null } | { store_name: string | null }[];
  } | undefined;
  if (!riga) return null;
  if (!chi.admin && (riga.agente_email ?? '') !== chi.email.trim().toLowerCase()) return null;

  const profilo = Array.isArray(riga.profiles) ? riga.profiles[0] : riga.profiles;
  const nome = String(profilo?.store_name ?? '').trim() || 'L’attività';
  const [ordineLetto, visitaLetta, serviziLetti] = await Promise.all([
    admin.from('ordini_sdg').select('fascia, canone_centesimi, primo_mese_centesimi, visita_il, piano, piano_origine, piano_completo_stato, dati_attivita').eq('seller_id', riga.seller_id).maybeSingle(),
    // La data della visita la scrive la conferma del titolare (migrazione 999b): se la colonna non c'è, niente data.
    // 3/12 — Per codice, la chiave del link (unica, migrazione 708), come i servizi qui sotto.
    admin.from('preventivi_con_codice').select('visita_il').eq('codice', riga.codice).maybeSingle(),
    // 3/12 — I servizi a parte: prima della 999h la colonna non c'è, e il resto deve leggersi lo stesso.
    admin.from('preventivi_con_codice').select('servizi_scelti').eq('codice', riga.codice).maybeSingle(),
  ]);
  const o = (ordineLetto.error ? null : ordineLetto.data) as {
    fascia: string; canone_centesimi: number | null; primo_mese_centesimi: number | null; visita_il: string | null;
    piano: { contenuti?: unknown[]; periodo?: { titolo?: string } } | null; piano_origine: 'sito' | 'ad'; piano_completo_stato: string;
    dati_attivita: { dallaScheda?: { servizi?: Partial<Record<ServizioAgenzia, string>> } | null; servizi?: unknown } | null;
  } | null;
  const visitaIl = o?.visita_il ?? (visitaLetta.error ? null : ((visitaLetta.data as { visita_il?: string | null } | null)?.visita_il ?? null));
  const fascia = fasciaValida(o?.fascia) ? o.fascia : fasciaValida(riga.fascia_scelta) ? riga.fascia_scelta : null;
  const accettato = riga.stato === 'accettato';
  // «Solo MyCity»: nessuna fascia sul preventivo (la conferma la scrive null), nessun ordine di SDG, e il segno sul
  // profilo (lib/agenzia/solo-mycity.ts). Senza il segno non si dice «gratis»: meglio un abbonamento da leggere.
  // 3/12 — Dalla mycity#410 il segno è «su MyCity sì» (`su_mycity`, o `visibile_senza_abbonamento` se è vuoto), letto
  // da `leggiSceltaMyCity`: senza abbonamento e senza ordine di SDG, «sì» vuol dire «Solo MyCity».
  const gratis = !o && fascia === null && (await leggiSceltaMyCity(admin, riga.seller_id)).suMyCity === true;
  // Prima l'ordine di SDG (ha i servizi confermati dal titolare anche se la scrittura sul preventivo è caduta).
  const servizi = gratis
    ? []
    : leggiServiziScelti(o?.dati_attivita?.servizi, null).servizi
      ?? (serviziLetti.error ? null : leggiServiziScelti((serviziLetti.data as { servizi_scelti?: unknown } | null)?.servizi_scelti, null).servizi);

  return {
    stato: riga.stato,
    nome,
    fascia,
    accettatoIl: riga.accettato_il,
    visitaIl,
    visita: fraseVisita(visitaIl),
    servizi,
    gratis,
    link: riga.stato === 'aperto' && /^[0-9a-f]{64}$/.test(riga.codice) ? `${env.appUrl()}/preventivo/${riga.codice}` : null,
    ordine: o
      ? { pianoOrigine: o.piano_origine, pianoStato: o.piano_completo_stato, contenuti: Array.isArray(o.piano?.contenuti) ? o.piano.contenuti.length : 0, periodo: o.piano?.periodo?.titolo ?? null }
      : null,
    passi: accettato && fascia
      ? passiDiSdg({
          nome, fascia, visitaIl,
          canoneCentesimi: o?.canone_centesimi ?? null,
          primoMeseCentesimi: o?.primo_mese_centesimi ?? null,
          pianoNellOrdine: o ? { origine: o.piano_origine, stato: o.piano_completo_stato } : null,
          suMisura: o?.dati_attivita?.dallaScheda?.servizi ?? null,
        })
      : [],
  };
}

/** Le attività che il titolare ha già confermato, portate da questo agente (le ultime 20), per riaprirne la pagina. */
export async function attivitaConfermate(admin: SupabaseClient, email: string): Promise<{ lavoro: string; nome: string }[]> {
  const { data, error } = await admin
    .from('preventivi_con_codice')
    .select('lavoro, accettato_il, profiles!inner(store_name)')
    .eq('agente_email', email.trim().toLowerCase())
    .eq('stato', 'accettato')
    .not('lavoro', 'is', null)
    .order('accettato_il', { ascending: false })
    .limit(20);
  if (error || !data) return [];
  return (data as unknown as { lavoro: string; profiles: { store_name: string | null } | { store_name: string | null }[] }[])
    .filter((r) => UUID.test(String(r.lavoro)))
    .map((r) => {
      const p = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
      return { lavoro: r.lavoro, nome: String(p?.store_name ?? '').trim() || 'Attività' };
    });
}
