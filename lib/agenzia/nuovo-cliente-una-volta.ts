import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { descriviAttivita, TIPI_ATTIVITA, type TipoAttivita } from '@/lib/agenzia/tipi-attivita';
import { cittaDallIndirizzo, inviaNuovaAttivitaAlFlusso, type EsitoFlusso, type NuovaAttivitaPerIlFlusso } from './nuovo-cliente-n8n';

/**
 * 07/12/2026 — LA SCHEDA NEL FOGLIO CLIENTI PARTE UNA VOLTA SOLA: LA PRIMA VOLTA CHE IL NEGOZIO HA UN NOME.
 *
 * Dal 7/12 un negozio si iscrive con le sole spunte, senza nome. Il flusso n8n 16 («Nuovo cliente da MyCity»)
 * partiva solo da /sell e solo se il nome arrivava lì: il collaudo del 7/12 ha trovato due strade da cui non
 * partiva mai. ① Il nome lo scrive Nicola da Admin → Utenti, e da lì non partiva niente. ② Un negozio
 * rifiutato rimanda la richiesta con le sole spunte: il nome c'era già, ma nel corpo non arrivava.
 *
 * Adesso ogni strada chiama questa funzione, e la memoria di «è già partito» sta nel registro delle azioni
 * (audit_logs, come per gli esiti delle segnalazioni): parte una volta, qualunque sia la strada.
 *  · Si ricorda SOLO un invio riuscito. Spento (Nicola non l'ha ancora collegato) o fallito non si segna, così
 *    la prossima strada ci riprova.
 *  · Se la memoria non si legge, non si manda: meglio aspettare la prossima strada che una scheda doppia.
 */
export const AZIONE_FLUSSO_16 = 'flusso_16_nuovo_cliente_partito';

export type EsitoUnaVolta = EsitoFlusso | 'gia-partito' | 'memoria-non-letta' | 'senza-nome';

async function giaPartito(admin: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await admin
    .from('audit_logs')
    .select('id')
    .eq('action', AZIONE_FLUSSO_16)
    .eq('target_table', 'profiles')
    .eq('target_id', id);
  if (error) throw new Error(error.message);
  return Array.isArray(data) && data.length > 0;
}

/** Segna che la scheda è partita. La usa anche chi manda il flusso da solo (lib/agenzia/dopo-iscrizione.ts). */
export async function ricordaCheEPartito(admin: SupabaseClient, id: string): Promise<void> {
  try {
    const { error } = await admin.from('audit_logs').insert({
      action: AZIONE_FLUSSO_16,
      target_table: 'profiles',
      target_id: id,
      metadata: { flusso: 'n8n-16' },
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    logger.error(new Error(`[nuovo-cliente] scheda partita ma non ricordata: ${e instanceof Error ? e.message : 'errore'}`), { idAttivita: id });
  }
}

export async function mandaAlFlussoUnaVolta(admin: SupabaseClient, a: NuovaAttivitaPerIlFlusso): Promise<EsitoUnaVolta> {
  if (!a.nome?.trim()) return 'senza-nome';
  try {
    if (await giaPartito(admin, a.idAttivita)) return 'gia-partito';
  } catch (e) {
    logger.warn('[nuovo-cliente] non so se la scheda è già partita: non la mando adesso', { idAttivita: a.idAttivita, errore: String(e) });
    return 'memoria-non-letta';
  }
  const esito = await inviaNuovaAttivitaAlFlusso({ ...a, nome: a.nome.trim() });
  if (esito === 'inviato') await ricordaCheEPartito(admin, a.idAttivita);
  return esito;
}

/** Il negozio letto dal database, per le strade che non hanno in mano i dati (Admin → Utenti). */
export async function mandaAlFlussoSeHaIlNome(admin: SupabaseClient, id: string): Promise<EsitoUnaVolta> {
  const { data: p, error } = await admin
    .from('profiles')
    .select('role, store_name, store_address, store_description, business_type, business_type_detail, business_city')
    .eq('id', id)
    .maybeSingle();
  if (error || !p) {
    logger.warn('[nuovo-cliente] negozio non letto: la scheda non parte adesso', { idAttivita: id, errore: error?.message });
    return 'memoria-non-letta';
  }
  const r = p as Record<string, string | null>;
  if (r.role !== 'seller' || !r.store_name?.trim()) return 'senza-nome';
  const tipo = (TIPI_ATTIVITA as readonly string[]).includes(r.business_type ?? '') ? (r.business_type as TipoAttivita) : null;
  return mandaAlFlussoUnaVolta(admin, {
    idAttivita: id,
    nome: r.store_name,
    tipo,
    tipoDescritto: tipo ? descriviAttivita(tipo, r.business_type_detail) : null,
    indirizzo: r.store_address ?? null,
    citta: r.business_city ?? cittaDallIndirizzo(r.store_address),
    descrizione: r.store_description ?? null,
  });
}
