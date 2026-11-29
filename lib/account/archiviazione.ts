import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { fermaInContanti } from '@/lib/agenzia/abbonamento-contanti';
import { avvisaArchivioN8n } from '@/lib/agenzia/archivio-n8n';
import type { EsitoFlusso } from '@/lib/agenzia/flusso-n8n';
import { NOTA_MASSIMA, type MotivoArchivio } from './archiviazione-motivi';
import { CAMPI_KYC_DA_AZZERARE, cancellaFilePersonali, togliDallaNewsletter } from './cancellazione';

/**
 * ARCHIVIARE UN'ATTIVITÀ, INVECE DI CANCELLARLA — 29/11/2026.
 *
 * Nicola, 29/11 verso le 15:35: «un'attività che non diventa cliente, o che smette, si archivia, non si
 * cancella. Il lavoro fatto si tiene per riusarlo e per imparare. Dopo 6 mesi di archivio si tolgono da
 * soli i dati personali del titolare: il lavoro resta, senza la persona.»
 *
 * Il difetto che chiude: «Elimina» chiamava `cancellaAccount`, che chiude l'account (deleteUser) e con lui,
 * in cascata, la bozza del sito, la scheda, l'analisi, l'ordine di SDG, il preventivo. Archiviare non
 * tocca nessuna di quelle righe. Archiviare vuol dire:
 *   · una riga in `attivita_archiviate` (migrazione 999zh) col motivo — e `negozio_in_vetrina` risponde
 *     falso: la vetrina sparisce dal marketplace; il sito `/sito/<indirizzo>` smette di essere servito;
 *   · l'accesso chiuso, in modo reversibile (lo stesso blocco dell'attività appena iscritta);
 *   · l'abbonamento in contanti fermato (`fermaInContanti`), ricordando com'era;
 *   · un avviso a n8n (spento se manca l'indirizzo: non blocca mai).
 * Riaprire rimette tutto com'era: accesso (aperto o chiuso, come prima), contanti, vetrina.
 *
 * Dopo 6 mesi di archivio senza riapertura, `togliLaPersona` toglie i dati del titolare e tiene il lavoro.
 * NON chiama deleteUser: la cascata si porterebbe via proprio il lavoro.
 */

type Admin = ReturnType<typeof getAdminSupabase>;

export { MOTIVI_ARCHIVIO, ETICHETTE_MOTIVO, NOTA_MASSIMA, eMotivoArchivio, type MotivoArchivio } from './archiviazione-motivi';

/** Cento anni: lo stesso blocco dell'attività appena iscritta (lib/agenzia/nuova-attivita.ts). */
export const BLOCCO_ACCESSO = '876000h';

/** Il dominio delle email messe al posto di quella del titolare dopo 6 mesi: non riceve niente. */
export const DOMINIO_EMAIL_TOLTA = 'archivio.mycity.invalid';

export function emailAlPostoDelTitolare(idAttivita: string): string {
  return `archiviata-${idAttivita}@${DOMINIO_EMAIL_TOLTA}`;
}

type ContantiFermati = Array<{ id: string; stato: string }>;

export type EsitoArchiviazione =
  | { ok: true; giaArchiviata?: false; n8n: EsitoFlusso; contantiFermati: number }
  | { ok: true; giaArchiviata: true }
  | { ok: false; errore: string };

/** L'accesso è chiuso adesso? (banned_until nel futuro) */
function accessoChiuso(bannedUntil: string | null | undefined, ora = Date.now()): boolean {
  if (!bannedUntil) return false;
  const t = Date.parse(bannedUntil);
  return Number.isFinite(t) && t > ora;
}

export async function archiviaAttivita(
  admin: Admin,
  p: { idAttivita: string; da: string; motivo: MotivoArchivio; nota?: string | null; nomeAttivita?: string | null },
  fetchFn: typeof fetch = fetch,
): Promise<EsitoArchiviazione> {
  const nota = p.nota?.trim() ? p.nota.trim().slice(0, NOTA_MASSIMA) : null;

  // L'accesso com'era prima: riaprendo si rimette così (chiuso, se il titolare non aveva ancora accettato).
  const { data: utente, error: errUtente } = await admin.auth.admin.getUserById(p.idAttivita);
  if (errUtente || !utente?.user) {
    return { ok: false, errore: `Non riesco a leggere l'accesso dell'attività: ${errUtente?.message ?? 'utente non trovato'}` };
  }
  const bloccatoPrima = accessoChiuso((utente.user as { banned_until?: string | null }).banned_until);

  // Gli abbonamenti in contanti in corso, col loro stato: si fermano, e si ricorda com'erano.
  const { data: inCorso, error: errContanti } = await admin
    .from('abbonamenti_servizi')
    .select('id, stato')
    .eq('seller_id', p.idAttivita)
    .eq('origine', 'contanti')
    .in('stato', ['active', 'past_due']);
  if (errContanti) return { ok: false, errore: `Non riesco a leggere l'abbonamento in contanti: ${errContanti.message}` };
  const contanti: ContantiFermati = ((inCorso ?? []) as ContantiFermati).map((r) => ({ id: r.id, stato: r.stato }));

  // ① La riga dell'archivio. Due clic insieme: la seconda trova l'indice unico e si ferma lì.
  const { data: riga, error: errRiga } = await admin
    .from('attivita_archiviate')
    .insert({
      id_attivita: p.idAttivita,
      archiviata_da: p.da,
      motivo: p.motivo,
      nota,
      accesso_bloccato_prima: bloccatoPrima,
      contanti_fermati: contanti,
    })
    .select('id')
    .single();
  if (errRiga) {
    if ((errRiga as { code?: string }).code === '23505') return { ok: true, giaArchiviata: true };
    return { ok: false, errore: `L'archiviazione non è stata scritta: ${errRiga.message}` };
  }

  // ② L'accesso, chiuso in modo reversibile. Se non si chiude, si torna indietro: un'attività «archiviata»
  // che entra ancora sarebbe una mezza verità. Si toglie solo la riga appena scritta da questa chiamata
  // (un passo a metà nostro, non un dato di qualcuno).
  if (!bloccatoPrima) {
    const { error: errBlocco } = await admin.auth.admin.updateUserById(p.idAttivita, { ban_duration: BLOCCO_ACCESSO });
    if (errBlocco) {
      await admin.from('attivita_archiviate').delete().eq('id', (riga as { id: string }).id);
      return { ok: false, errore: `L'accesso non si è chiuso, l'archiviazione è annullata: ${errBlocco.message}` };
    }
  }

  // ③ L'abbonamento in contanti. Un guasto qui non ferma: la vetrina è già spenta dall'archivio.
  let fermati = 0;
  if (contanti.length > 0) {
    try {
      const n = await fermaInContanti(admin, p.idAttivita);
      if (n === null) logger.warn('[archivio] abbonamento in contanti non fermato', { idAttivita: p.idAttivita });
      else fermati = n;
    } catch (e) {
      logger.warn('[archivio] abbonamento in contanti non fermato', { idAttivita: p.idAttivita, err: String(e) });
    }
  }

  // ④ n8n. Mai bloccante.
  const n8n = await avvisaArchivioN8n(
    { tipo: 'archivia', idAttivita: p.idAttivita, nomeAttivita: p.nomeAttivita ?? null, motivo: p.motivo, nota },
    fetchFn,
  );

  return { ok: true, n8n, contantiFermati: fermati };
}

export type EsitoRiapertura =
  | { ok: true; n8n: EsitoFlusso }
  | { ok: false; motivo: 'non_archiviata' | 'persona_tolta' | 'guasto'; errore: string };

export async function riapriAttivita(
  admin: Admin,
  p: { idAttivita: string; da: string; nomeAttivita?: string | null },
  fetchFn: typeof fetch = fetch,
): Promise<EsitoRiapertura> {
  const { data: aperta, error } = await admin
    .from('attivita_archiviate')
    .select('id, accesso_bloccato_prima, contanti_fermati, persona_tolta_il')
    .eq('id_attivita', p.idAttivita)
    .is('riaperta_il', null)
    .maybeSingle();
  if (error) return { ok: false, motivo: 'guasto', errore: `Non riesco a leggere l'archivio: ${error.message}` };
  if (!aperta) return { ok: false, motivo: 'non_archiviata', errore: 'Questa attività non è archiviata.' };
  const r = aperta as { id: string; accesso_bloccato_prima: boolean; contanti_fermati: ContantiFermati | null; persona_tolta_il: string | null };
  if (r.persona_tolta_il) {
    return {
      ok: false,
      motivo: 'persona_tolta',
      errore: 'I dati del titolare sono già stati tolti dopo 6 mesi di archivio: non c\'è più nessuno a cui ridare l\'accesso. Il lavoro resta nell\'Archivio.',
    };
  }

  // L'accesso torna com'era: aperto solo se era aperto.
  if (!r.accesso_bloccato_prima) {
    const { error: errAccesso } = await admin.auth.admin.updateUserById(p.idAttivita, { ban_duration: 'none' });
    if (errAccesso) return { ok: false, motivo: 'guasto', errore: `L'accesso non si è riaperto: ${errAccesso.message}` };
  }

  // Gli abbonamenti in contanti fermati archiviando tornano allo stato di prima (solo se sono ancora fermi).
  for (const c of r.contanti_fermati ?? []) {
    const { error: errC } = await admin
      .from('abbonamenti_servizi')
      .update({ stato: c.stato, aggiornato_il: new Date().toISOString() })
      .eq('id', c.id)
      .eq('stato', 'canceled');
    if (errC) logger.warn('[archivio] abbonamento in contanti non rimesso', { idAttivita: p.idAttivita, id: c.id, err: errC.message });
  }

  // Ultima: la riga si chiude (la storia resta). Da qui la vetrina torna com'era.
  const { error: errChiudi } = await admin
    .from('attivita_archiviate')
    .update({ riaperta_il: new Date().toISOString(), riaperta_da: p.da })
    .eq('id', r.id)
    .is('riaperta_il', null);
  if (errChiudi) return { ok: false, motivo: 'guasto', errore: `La riapertura non è stata scritta: ${errChiudi.message}` };

  const n8n = await avvisaArchivioN8n({ tipo: 'riapri', idAttivita: p.idAttivita, nomeAttivita: p.nomeAttivita ?? null }, fetchFn);
  return { ok: true, n8n };
}

/* ------------------------------------------------------------------------------------------------------
 * IL GIRO DEI 6 MESI
 * ---------------------------------------------------------------------------------------------------- */

/**
 * Il confine fra LA PERSONA e IL LAVORO.
 *
 * Si tolgono (la persona): nome e telefono del titolare, il suo indirizzo, i dati di verifica d'identità e
 * di pagamento (CAMPI_KYC_DA_AZZERARE: codice fiscale, IBAN, ragione sociale, partita IVA, PEC…), il
 * telefono del negozio (in una bottega è quasi sempre il cellulare del titolare), il profilo pubblico.
 * Nell'accesso: l'email (sostituita), il telefono, i dati salvati alla registrazione. I file dei documenti
 * d'identità. L'iscrizione alla newsletter.
 *
 * Restano (il lavoro): nome del negozio, indirizzo della bottega, logo, foto, descrizione, orari, colori;
 * analisi, bozza del sito, piano, scheda, ordine di SDG, preventivo.
 */
export const CAMPI_DELLA_PERSONA = {
  ...CAMPI_KYC_DA_AZZERARE,
  full_name: null,
  phone: null,
  address: null,
  city: null,
  zip: null,
  store_phone: null,
  public_avatar_url: null,
  public_bio: null,
  public_handle: null,
  public_profile_enabled: false,
  // `approval_status: 'rejected'` (dai campi KYC) e `is_approved` devono restare coerenti
  // (chk_approvazione_coerente): un'attività senza titolare non è più approvata.
  is_approved: false,
} as const;

/** La data prima della quale un'archiviazione ha «più di 6 mesi» (mesi di calendario). */
export function limiteDeiSeiMesi(ora: Date): Date {
  const d = new Date(ora.getTime());
  d.setUTCMonth(d.getUTCMonth() - 6);
  return d;
}

export type EsitoPersonaTolta = { ok: boolean; errori: string[] };

export async function togliLaPersona(admin: Admin, idAttivita: string): Promise<EsitoPersonaTolta> {
  const errori: string[] = [];

  // L'iscrizione alla newsletter si trova dall'email: va tolta PRIMA di sostituirla.
  const newsletter = await togliDallaNewsletter(admin, idAttivita);
  if (newsletter) errori.push(`newsletter: ${newsletter.errore}`);

  const { error: errEmail } = await admin.auth.admin.updateUserById(idAttivita, {
    email: emailAlPostoDelTitolare(idAttivita),
    email_confirm: true,
    user_metadata: {},
    ban_duration: BLOCCO_ACCESSO,
  });
  if (errEmail) errori.push(`accesso: ${errEmail.message}`);

  const { error: errAccesso } = await admin.rpc('togli_la_persona_dall_accesso', { p_id: idAttivita });
  if (errAccesso) errori.push(`telefono di accesso: ${errAccesso.message}`);

  const { error: errProfilo } = await admin.from('profiles').update(CAMPI_DELLA_PERSONA).eq('id', idAttivita);
  if (errProfilo) errori.push(`profilo: ${errProfilo.message}`);

  // Solo i documenti d'identità: logo e foto della vetrina (`products`) sono il lavoro e restano.
  const file = await cancellaFilePersonali(admin, idAttivita, { soloSecchi: ['kyc-docs'] });
  errori.push(...file.errori.map((e) => `file: ${e}`));

  return { ok: errori.length === 0, errori };
}

export type EsitoGiroSeiMesi = { esaminate: number; ripulite: number; guasti: Array<{ idAttivita: string; errori: string[] }> };

/**
 * Le attività archiviate da più di 6 mesi, mai riaperte e non ancora ripulite: si toglie la persona e si
 * segna `persona_tolta_il`. Una riga con un guasto NON si segna: la notte dopo si riprova.
 */
export async function giroDeiSeiMesi(admin: Admin, ora: Date = new Date(), tetto = 50): Promise<EsitoGiroSeiMesi> {
  const { data, error } = await admin
    .from('attivita_archiviate')
    .select('id, id_attivita')
    .is('riaperta_il', null)
    .is('persona_tolta_il', null)
    .lt('archiviata_il', limiteDeiSeiMesi(ora).toISOString())
    .order('archiviata_il', { ascending: true })
    .limit(tetto);
  if (error) throw new Error(`Lettura dell'archivio non riuscita: ${error.message}`);

  const righe = (data ?? []) as Array<{ id: string; id_attivita: string }>;
  const esito: EsitoGiroSeiMesi = { esaminate: righe.length, ripulite: 0, guasti: [] };
  for (const r of righe) {
    const tolta = await togliLaPersona(admin, r.id_attivita);
    if (!tolta.ok) {
      esito.guasti.push({ idAttivita: r.id_attivita, errori: tolta.errori });
      continue;
    }
    const { error: errSegno } = await admin
      .from('attivita_archiviate')
      .update({ persona_tolta_il: ora.toISOString() })
      .eq('id', r.id)
      .is('riaperta_il', null);
    if (errSegno) {
      esito.guasti.push({ idAttivita: r.id_attivita, errori: [`segno: ${errSegno.message}`] });
      continue;
    }
    esito.ripulite += 1;
  }
  return esito;
}
