import { getAdminSupabase } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { fermaInContanti } from '@/lib/agenzia/abbonamento-contanti';
import { avvisaArchivioN8n } from '@/lib/agenzia/archivio-n8n';
import type { EsitoFlusso } from '@/lib/agenzia/flusso-n8n';
import { NOTA_MASSIMA, type MotivoArchivio } from './archiviazione-motivi';
import {
  CAMPI_KYC_DA_AZZERARE, cancellaFilePersonali, togliDallaNewsletter, togliLaSchedaDalFornitoreKyc, propagaLaCancellazioneAStripe,
} from './cancellazione';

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
 *   · una riga in `attivita_archiviate` (migrazione 999zi) col motivo — e `negozio_in_vetrina` risponde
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
  | { ok: false; errore: string; motivo?: 'abbonamento_con_carta' }
  | { ok: false; errore: string; motivo: 'ordini_aperti'; ordiniAperti: number };

/**
 * R04-001 — GLI ORDINI CHE FERMANO L'ARCHIVIAZIONE: la stessa regola della cancellazione
 * (`process_expired_deletions`, migrazione 572). Archiviare chiude l'accesso del titolare: con un ordine
 * pagato ancora aperto nessuno lo accetterebbe, lo preparerebbe o lo rifiuterebbe più.
 *  · un ordine aperto: non consegnato e non annullato (uno senza stato conta come nuovo), pagato con la
 *    carta (anche rimborsato in parte) o in contanti, che si pagano alla consegna;
 *  · soldi del negozio ancora da incassare su un ordine non annullato: bonifico trattenuto, in attesa del
 *    conto Stripe, in corso, fallito, o contanti non ancora versati dal fattorino.
 */
const STATI_DELLA_CONSEGNA_APERTI = ['NEW', 'ACCEPTED', 'READY', 'ASSIGNED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] as const;
const BONIFICI_DA_INCASSARE = ['HELD', 'PENDING_SELLER_ONBOARDING', 'PROCESSING', 'FAILED', 'AWAITING_REMITTANCE'] as const;
type OrdineDelNegozio = { id: string; delivery_status?: string | null; payment_method?: string | null; payment_status?: string | null; payout_status?: string | null };

export function ordineFermaLArchivio(o: OrdineDelNegozio): boolean {
  const consegna = o.delivery_status ?? 'NEW';
  const aperto = consegna !== 'DELIVERED' && consegna !== 'CANCELED'
    && (o.payment_method === 'cod' || o.payment_status === 'PAID' || o.payment_status === 'PARTIALLY_REFUNDED');
  const soldiDaIncassare = consegna !== 'CANCELED' && (BONIFICI_DA_INCASSARE as readonly string[]).includes(String(o.payout_status));
  return aperto || soldiDaIncassare;
}

/** Quanti ordini del negozio fermano l'archiviazione, o l'errore se non si riescono a leggere. */
async function ordiniCheFermanoLArchivio(admin: Admin, idAttivita: string): Promise<{ quanti: number } | { errore: string }> {
  const COLONNE = 'id, delivery_status, payment_method, payment_status, payout_status';
  const letture = await Promise.all([
    admin.from('orders').select(COLONNE).eq('seller_id', idAttivita).in('delivery_status', [...STATI_DELLA_CONSEGNA_APERTI]).limit(500),
    admin.from('orders').select(COLONNE).eq('seller_id', idAttivita).is('delivery_status', null).limit(500),
    admin.from('orders').select(COLONNE).eq('seller_id', idAttivita).in('payout_status', [...BONIFICI_DA_INCASSARE]).limit(500),
  ]);
  const caduta = letture.find((l) => l.error);
  if (caduta?.error) return { errore: caduta.error.message };
  const fermi = new Set<string>();
  for (const l of letture) {
    for (const o of (l.data ?? []) as OrdineDelNegozio[]) if (ordineFermaLArchivio(o)) fermi.add(o.id);
  }
  return { quanti: fermi.size };
}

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

  // Collaudo del 29/11 — UN ABBONAMENTO PAGATO CON LA CARTA NON SI LASCIA CORRERE. Archiviare ferma solo quello in
  // contanti; quello con la carta lo fermava «Elimina» cancellando il cliente su Stripe. Lasciato attivo, Stripe
  // continuerebbe ad addebitare un negozio che non si vede più. Non lo si chiude da qui (sono soldi veri): si chiede
  // di chiuderlo prima.
  const { data: carta, error: errCarta } = await admin
    .from('abbonamenti_servizi')
    .select('id')
    .eq('seller_id', p.idAttivita)
    .eq('origine', 'stripe')
    .in('stato', ['active', 'past_due']);
  if (errCarta) return { ok: false, errore: `Non riesco a leggere l'abbonamento con la carta: ${errCarta.message}` };
  if ((carta ?? []).length > 0) {
    return { ok: false, motivo: 'abbonamento_con_carta', errore: 'Questa attività ha un abbonamento pagato con la carta ancora attivo: prima chiudilo, poi archivia. Così Stripe non continua a farla pagare.' };
  }

  // Gli abbonamenti in contanti in corso, col loro stato: si fermano, e si ricorda com'erano.
  const { data: inCorso, error: errContanti } = await admin
    .from('abbonamenti_servizi')
    .select('id, stato')
    .eq('seller_id', p.idAttivita)
    .eq('origine', 'contanti')
    .in('stato', ['active', 'past_due']);
  if (errContanti) return { ok: false, errore: `Non riesco a leggere l'abbonamento in contanti: ${errContanti.message}` };
  const contanti: ContantiFermati = ((inCorso ?? []) as ContantiFermati).map((r) => ({ id: r.id, stato: r.stato }));

  // R04-001 — Prima della riga d'archivio, gli ordini: con un ordine pagato ancora aperto, o soldi del negozio
  // ancora da incassare, non si archivia (la regola della cancellazione, migrazione 572). Si risponde quanti sono.
  const ordini = await ordiniCheFermanoLArchivio(admin, p.idAttivita);
  if ('errore' in ordini) return { ok: false, errore: `Non riesco a leggere gli ordini dell'attività: ${ordini.errore}` };
  if (ordini.quanti > 0) {
    return {
      ok: false,
      motivo: 'ordini_aperti',
      ordiniAperti: ordini.quanti,
      errore: `Questa attività ha ${ordini.quanti === 1 ? 'un ordine ancora aperto' : `${ordini.quanti} ordini ancora aperti`} (o soldi del negozio da incassare): chiudili o annullali, poi archivia.`,
    };
  }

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
    if ((errRiga as { code?: string }).code === '23505') {
      // Collaudo del 29/11 — un'archiviazione rimasta a metà (la riga c'è, l'accesso no) si completa al secondo clic:
      // chiudere l'accesso si può ripetere senza danni.
      const { error: errBlocco } = await admin.auth.admin.updateUserById(p.idAttivita, { ban_duration: BLOCCO_ACCESSO });
      if (errBlocco) return { ok: false, errore: `L'attività è archiviata ma l'accesso non si è chiuso: ${errBlocco.message}` };
      return { ok: true, giaArchiviata: true };
    }
    return { ok: false, errore: `L'archiviazione non è stata scritta: ${errRiga.message}` };
  }

  // ② L'accesso, chiuso in modo reversibile. Se non si chiude, si torna indietro: un'attività «archiviata»
  // che entra ancora sarebbe una mezza verità. Si toglie solo la riga appena scritta da questa chiamata
  // (un passo a metà nostro, non un dato di qualcuno).
  if (!bloccatoPrima) {
    const { error: errBlocco } = await admin.auth.admin.updateUserById(p.idAttivita, { ban_duration: BLOCCO_ACCESSO });
    if (errBlocco) {
      const { error: errAnnulla } = await admin.from('attivita_archiviate').delete().eq('id', (riga as { id: string }).id);
      if (errAnnulla) return { ok: false, errore: `L'accesso non si è chiuso e l'archiviazione è rimasta a metà: riprova «Archivia», la completa. (${errBlocco.message})` };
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
  // Collaudo del 29/11 — il database conta «6 mesi» fermandosi all'ultimo giorno del mese (31/8 → 28/2), JavaScript
  // scavalla (31/8 → 3/3). Qui si conta come il database e si tolgono 3 ore di margine (il fuso di Roma sposta al massimo di 2): il codice
  // non sceglie mai un'attività che il database rifiuterebbe.
  const giorno = ora.getUTCDate();
  const d = new Date(ora.getTime());
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 6);
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(giorno, ultimo));
  return new Date(d.getTime() - 3 * 3_600_000);
}

export type EsitoPersonaTolta = { ok: boolean; errori: string[] };

/** Il segnaposto che prende il posto del nome, del telefono e dell'email del titolare nei testi del lavoro. */
export const SEGNAPOSTO_TITOLARE = '[titolare]';

const conRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * I pezzi da togliere dai testi del lavoro, in quest'ordine: email, telefoni, poi nome intero, nome e cognome (da 4 lettere, parola intera), email,
 * e i telefoni scritti in qualunque modo (le stesse cifre, con o senza +39 e separatori).
 */
export function cercaDelTitolare(v: { nomi: Array<string | null | undefined>; email: Array<string | null | undefined>; telefoni: Array<string | null | undefined> }): RegExp[] {
  const out: RegExp[] = [];
  const nomi = new Set<string>();
  for (const n of v.nomi) {
    const t = String(n ?? '').trim().replace(/\s+/g, ' ');
    if (t.length < 3) continue;
    nomi.add(t);
    for (const pezzo of t.split(' ')) if (pezzo.length >= 4) nomi.add(pezzo);
  }
  for (const e of v.email) { const t = String(e ?? '').trim(); if (t.includes('@')) out.push(new RegExp(`()${conRegex(t)}`, 'gi')); }
  for (const tel of v.telefoni) {
    const cifre = String(tel ?? '').replace(/\D/g, '').replace(/^0039|^39(?=\d{9,10}$)/, '');
    if (cifre.length < 6) continue;
    out.push(new RegExp(`()(?:\\+?39[\\s.-]?)?${cifre.split('').join('[\\s./-]?')}`, 'g'));
  }
  // I nomi per ultimi: «gina» dentro gina@… deve sparire con l'email intera, non a metà. Dal più lungo al più
  // corto: «Gina Rossi» prima di «Rossi».
  for (const n of [...nomi].sort((a, b) => b.length - a.length)) out.push(new RegExp(`(^|[^\\p{L}])${conRegex(n)}(?![\\p{L}])`, 'giu'));
  return out;
}

/** Un valore (testo o JSON) senza i pezzi del titolare. Le chiavi del JSON non si toccano, solo i testi. */
export function senzaIlTitolare<T>(valore: T, cerca: RegExp[]): T {
  // Ogni ricerca ha un primo gruppo (quello che c'è prima del nome, o niente) che si rimette al suo posto.
  if (typeof valore === 'string') return cerca.reduce((t, r) => t.replace(r, `$1${SEGNAPOSTO_TITOLARE}`), valore as string) as T;
  if (Array.isArray(valore)) return valore.map((x) => senzaIlTitolare(x, cerca)) as T;
  if (valore && typeof valore === 'object') {
    return Object.fromEntries(Object.entries(valore as Record<string, unknown>).map(([k, x]) => [k, senzaIlTitolare(x, cerca)])) as T;
  }
  return valore;
}

/** Dove sta il lavoro, e in quali colonne si cercano i pezzi del titolare. */
const TESTI_DEL_LAVORO: ReadonlyArray<{ tabella: string; chiave: string; colonne: string[] }> = [
  { tabella: 'schede_clienti', chiave: 'id_attivita', colonne: ['scheda'] },
  { tabella: 'bozze_sito', chiave: 'id_attivita', colonne: ['bozza'] },
  { tabella: 'analisi_negozi', chiave: 'id_attivita', colonne: ['sito', 'canali'] },
  { tabella: 'ordini_sdg', chiave: 'seller_id', colonne: ['dati_attivita', 'sito', 'piano', 'analisi'] },
  { tabella: 'preventivi_con_codice', chiave: 'seller_id', colonne: ['nota_agente'] },
];

/**
 * 29/11/2026 (parere legale-privacy, prima di unire) — L'ORDINE CONTA, COME NELLA CANCELLAZIONE.
 * ① Si leggono i dati del titolare, finché ci sono: servono per toglierli dai testi del lavoro.
 * ② La scheda presso il fornitore della verifica d'identità e il cliente su Stripe si tolgono PRIMA di azzerare
 *    il profilo: dopo, i codici per ritrovarli non ci sono più. Se uno dei due non riesce ci si ferma qui, la
 *    riga non si segna e la notte dopo si riprova.
 * ③ La newsletter (si trova dall'email), poi i testi del lavoro, poi accesso, profilo e documenti.
 */
export async function togliLaPersona(admin: Admin, idAttivita: string): Promise<EsitoPersonaTolta> {
  const errori: string[] = [];

  // ① Chi è, finché lo sappiamo.
  const { data: prof, error: errLettura } = await admin
    .from('profiles')
    .select('full_name, phone, store_phone, legal_first_name, legal_last_name')
    .eq('id', idAttivita)
    .maybeSingle();
  if (errLettura) return { ok: false, errori: [`profilo non letto: ${errLettura.message}`] };
  const p = (prof ?? {}) as Record<string, string | null>;
  const { data: utente } = await admin.auth.admin.getUserById(idAttivita);
  const u = (utente?.user ?? {}) as { email?: string | null; phone?: string | null };
  const legale = [p.legal_first_name, p.legal_last_name].filter(Boolean).join(' ');
  const cerca = cercaDelTitolare({
    nomi: [p.full_name, legale],
    email: [u.email?.endsWith(`@${DOMINIO_EMAIL_TOLTA}`) ? null : u.email],
    telefoni: [p.phone, p.store_phone, u.phone],
  });

  // Collaudo del 29/11 — IL PERMESSO DEL DATABASE PER PRIMO. La funzione controlla che l'attività sia archiviata da più
  // di 6 mesi, mai riaperta, e ancora un'attività: se dice no non si tocca niente (prima lo chiedeva quasi alla fine,
  // dopo Stripe, i testi e l'email). Toglie telefono e dati della registrazione, che sono comunque della persona.
  const { error: errPermesso } = await admin.rpc('togli_la_persona_dall_accesso', { p_id: idAttivita });
  if (errPermesso) return { ok: false, errori: [`il database non lo permette: ${errPermesso.message}`] };

  // ② Chi tiene una copia fuori da qui.
  const kyc = await togliLaSchedaDalFornitoreKyc(admin, idAttivita);
  if (kyc) errori.push(`verifica d'identità presso il fornitore: ${kyc.errore}`);
  const stripe = await propagaLaCancellazioneAStripe(admin, idAttivita);
  if (!stripe.ok) errori.push(`Stripe: ${stripe.errore}`);
  if (errori.length) return { ok: false, errori };

  // ③ La newsletter, dall'email: prima di sostituirla.
  const newsletter = await togliDallaNewsletter(admin, idAttivita);
  if (newsletter) errori.push(`newsletter: ${newsletter.errore}`);

  // I testi del lavoro, senza nome, telefono ed email del titolare.
  if (cerca.length) {
    for (const t of TESTI_DEL_LAVORO) {
      const { data: righe, error } = await admin.from(t.tabella).select([t.chiave, ...t.colonne].join(', ')).eq(t.chiave, idAttivita);
      if (error) { errori.push(`${t.tabella}: ${error.message}`); continue; }
      for (const riga of (righe ?? []) as unknown as Array<Record<string, unknown>>) {
        const cambi: Record<string, unknown> = {};
        for (const c of t.colonne) {
          const pulito = senzaIlTitolare(riga[c], cerca);
          if (JSON.stringify(pulito) !== JSON.stringify(riga[c])) cambi[c] = pulito;
        }
        if (!Object.keys(cambi).length) continue;
        const { error: errScrivi } = await admin.from(t.tabella).update(cambi).eq(t.chiave, idAttivita);
        if (errScrivi) errori.push(`${t.tabella}: ${errScrivi.message}`);
      }
    }
  }

  const { error: errEmail } = await admin.auth.admin.updateUserById(idAttivita, {
    email: emailAlPostoDelTitolare(idAttivita),
    email_confirm: true,
    user_metadata: {},
    ban_duration: BLOCCO_ACCESSO,
  });
  if (errEmail) errori.push(`accesso: ${errEmail.message}`);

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
    const { data: segnata, error: errSegno } = await admin
      .from('attivita_archiviate')
      // La nota libera dell'admin può contenere di tutto: con la persona se ne va anche lei, resta il motivo.
      .update({ persona_tolta_il: ora.toISOString(), nota: null })
      .eq('id', r.id)
      .is('riaperta_il', null)
      .select('id');
    // Riaperta mentre il giro lavorava: il segno non prende nessuna riga. È un guasto da guardare, non una «ripulita».
    if (!errSegno && (segnata ?? []).length === 0) {
      esito.guasti.push({ idAttivita: r.id_attivita, errori: ['riaperta mentre il giro toglieva la persona: controlla a mano'] });
      continue;
    }
    if (errSegno) {
      esito.guasti.push({ idAttivita: r.id_attivita, errori: [`segno: ${errSegno.message}`] });
      continue;
    }
    esito.ripulite += 1;
  }
  return esito;
}
