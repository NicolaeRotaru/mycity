import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { dentroLAreaServita } from '@/lib/ordini/zona-di-consegna';

/**
 * LA MAPPA DEI CLIENTI DA VISITARE — 28/11/2026 (migrazione 999i).
 *
 * Nicola: «la mappa deve visualizzarsi in 2 modi: 1) sulla mappa, 2) una lista che si può ordinare, e un ordine è
 * la priorità del cliente da contattare». Le attività arrivano dal flusso n8n 16 (tutta la fila, circa 650 entro
 * 5 km da Pane Quotidiano) dalla porta /api/agenzia/clienti-da-visitare (la chiama solo n8n; contratto in
 * docs/agenti/mappa-clienti.md). Gli agenti le prenotano da soli («Ci vado io» / «Lascio») e dopo la visita segnano lo
 * stato con una parola. Questa tabella è l'unica fonte dello stato: il flusso 16 la rilegge il lunedì.
 *
 * Le regole dei permessi stanno qui e nelle rotte, perché il browser non arriva mai alla tabella:
 *  · ogni agente vede tutta la mappa, ma di una prenotazione altrui sa solo che è «presa» (non chi, non quando);
 *  · prende solo un cliente libero (una sola istruzione UPDATE … WHERE prenotata_da IS NULL: se due toccano
 *    «Ci vado io» insieme, vince uno e l'altro lo vede preso);
 *  · lascia e cambia lo stato solo dei clienti suoi;
 *  · l'admin (Nicola) vede chi ha preso cosa, e può lasciare o cambiare lo stato di tutti.
 * Mai messaggi automatici alle attività: il primo contatto lo fa una persona (art. 130 Codice privacy).
 */

// «esclusa» (Nicola, 28/11 alle 02:45): riga tolta, non visitata. Non è da contattare: non si mostra agli agenti e
// non conta come visitata. Arriva dalla tabella n8n o la mette l'admin; un agente non la sceglie.
export const STATI = ['da_visitare', 'visitata', 'si', 'no', 'iscritta', 'esclusa'] as const;
export type Stato = (typeof STATI)[number];
export const PAROLA_STATO: Record<Stato, string> = { da_visitare: 'da visitare', visitata: 'visitata', si: 'sì', no: 'no', iscritta: 'iscritta', esclusa: 'esclusa' };
export const statoValido = (s: unknown): s is Stato => typeof s === 'string' && (STATI as readonly string[]).includes(s);

export const OSM = /^(node|way|relation)\/[0-9]{1,15}$/;

export type Presa = 'libera' | 'mia' | 'altro';
export type Chi = { id: string; admin: boolean };

/** Quello che arriva al telefono dell'agente. Niente id di altri agenti. */
export type Cliente = {
  osm: string;
  nome: string;
  tipo: string | null;
  segmento: string | null;
  indirizzo: string | null;
  telefono: string | null;
  sito: string | null;
  lat: number | null;
  lon: number | null;
  distanzaM: number | null;
  punteggio: number | null;
  perche: string | null;
  offerta: string | null;
  mappa: string | null;
  dossier: string | null;
  settimana: string | null;
  inFila: boolean;
  stato: Stato;
  presa: Presa;
  /** Solo per l'admin: l'email dell'agente che l'ha presa. */
  presaDa?: string | null;
  /** 1/12/2026 — Vero se l'attività è già un negozio iscritto a MyCity: non serve visitarla (vedi `suMyCity`). */
  suMyCity?: boolean;
  /** Il link alla vetrina pubblica, solo se il negozio si vede in pubblico (`/store/<id>`). */
  vetrina?: string | null;
};

const COLONNE = 'osm, nome, tipo, segmento, indirizzo, telefono, sito, lat, lon, distanza_m, punteggio, perche, offerta, mappa, dossier, settimana, in_fila, prenotata_da, stato';

type Riga = Record<string, unknown>;
const testo = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const numero = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function perIlTelefono(r: Riga, chi: Chi, emailDi: Map<string, string> = new Map()): Cliente {
  const di = typeof r.prenotata_da === 'string' ? r.prenotata_da : null;
  const presa: Presa = !di ? 'libera' : di === chi.id ? 'mia' : 'altro';
  const c: Cliente = {
    osm: String(r.osm),
    nome: String(r.nome ?? ''),
    tipo: testo(r.tipo),
    segmento: testo(r.segmento),
    indirizzo: testo(r.indirizzo),
    telefono: testo(r.telefono),
    sito: testo(r.sito),
    lat: numero(r.lat),
    lon: numero(r.lon),
    distanzaM: numero(r.distanza_m),
    punteggio: numero(r.punteggio),
    perche: testo(r.perche),
    offerta: testo(r.offerta),
    mappa: typeof r.mappa === 'string' && r.mappa.startsWith('https://www.google.com/maps/') ? r.mappa : null,
    dossier: testo(r.dossier),
    settimana: testo(r.settimana),
    inFila: r.in_fila !== false,
    stato: statoValido(r.stato) ? r.stato : 'da_visitare',
    presa,
  };
  if (chi.admin) c.presaDa = di ? (di === chi.id ? 'io' : emailDi.get(di) ?? 'un agente') : null;
  return c;
}

/**
 * «GIÀ SU MYCITY» — 1/12/2026. Nicola: la strategia ora è inserire tutte le attività di Piacenza (MyCity gratis); l'agente
 * deve vedere chi è già dentro per non tornarci, e Nicola vede quanti ne sono entrati. Si leggono dalla tabella `profiles`
 * (role = seller), con le stesse coordinate che usa la pagina «Vicino a te» (store_lat, store_lng).
 *  · «Già su MyCity» = ogni negozio iscritto e non archiviato, anche se nascosto o in attesa di approvazione (entrato con
 *    «Solo MyCity»): così nessuno lo reinserisce due volte. Un negozio rifiutato non è entrato, e non c'è.
 *  · I negozi di prova non contano: le 16 semine di seeds/001 (id `11111111-1111-1111-1111-…`: Casa Linda e gli altri) e
 *    quelli che Nicola chiama «PROVA - …» (nome che inizia con «prova»). Nella tabella non c'è una colonna «demo»: sono i
 *    due soli segni sicuri. (Regola più larga: a collaudo del 1/12 sui dati veri c'era «PROVA - Raquel Cafè», approvato.)
 *  · Una posizione fuori dall'area servita (migrazione 999q: 0/0, latitudine e longitudine invertite) non va sulla mappa:
 *    il negozio resta solo in lista, e non sposta l'inquadratura.
 *  · Niente dati personali: solo nome, tipo, indirizzo e coordinate del negozio. Il link alla vetrina c'è solo se la regola
 *    unica `negozio_in_vetrina` (709 e 999zi) la mostra: `is_approved` vero (anche con `approval_status` «rejected»: la
 *    regola guarda solo `is_approved`), non archiviato, e col segno «visibile senza abbonamento» o un abbonamento attivo.
 */
export const ID_NEGOZI_DI_PROVA = '11111111-1111-1111-1111-';

/** «PROVA - Raquel Cafè»: un negozio fatto per provare, non un'attività vera. */
const NOME_DI_PROVA = /^\s*prova\b/i;

export function suMyCity(r: Riga, inVetrina: boolean): Cliente | null {
  const id = typeof r.id === 'string' ? r.id : '';
  const nome = testo(r.store_name);
  if (!id || !nome) return null;
  if (id.startsWith(ID_NEGOZI_DI_PROVA) || NOME_DI_PROVA.test(nome)) return null;
  // Rifiutato e mai approvato = non è entrato. Approvato (is_approved) è in vetrina anche se rifiutato dopo: è dentro.
  if (r.role !== 'seller' || (r.approval_status === 'rejected' && r.is_approved !== true)) return null;
  let lat = numero(r.store_lat), lon = numero(r.store_lng);
  if (lat === null || lon === null || !dentroLAreaServita(lat, lon)) { lat = null; lon = null; }
  return {
    osm: `mycity/${id}`, nome, tipo: testo(r.business_type_detail) ?? testo(r.business_type), segmento: null,
    indirizzo: testo(r.store_address), telefono: null, sito: null, lat, lon, distanzaM: null, punteggio: null,
    perche: null, offerta: null, mappa: null, dossier: null, settimana: null, inFila: true,
    stato: 'iscritta', presa: 'libera', suMyCity: true,
    vetrina: inVetrina && r.is_approved === true ? `/store/${id}` : null,
  };
}

/**
 * Non fa cadere la mappa, ma i guasti si scrivono nel registro (prima erano muti) e si cade dalla parte prudente:
 *  · profili illeggibili: nessun verde (la pagina resta quella di prima);
 *  · archivio illeggibile: nessun verde, perché non si sa quali negozi sono archiviati e uno archiviato non deve tornare
 *    verde né avere il link alla vetrina; meglio nessun verde che uno falso;
 *  · abbonamenti illeggibili: i verdi restano, ma il link alla vetrina c'è solo per chi ha il segno «visibile senza
 *    abbonamento» (che da solo basta a metterlo in vetrina).
 */
/** 3/12/2026 (terzo giro) — Quello che la pagina scrive quando i negozi già su MyCity non si leggono: prima spariva tutto in silenzio. */
/** Le email degli agenti non si sono lette: dove una riga è presa, la pagina non sa dire da chi. */
export const AVVISO_AGENTI = 'Non riesco a leggere le email degli agenti: dove un cliente è preso, non vedo da chi. Riprova fra poco.';
export const AVVISO_SU_MYCITY = 'Non riesco a leggere i negozi già su MyCity: i segnaposto verdi per ora non si vedono. Prima di andare da un negozio, controlla che non sia già dentro. Riprova fra poco.';

export async function leggiSuMyCity(db: SupabaseClient): Promise<{ clienti: Cliente[]; avviso: string | null }> {
  const senzaVerdi = { clienti: [] as Cliente[], avviso: AVVISO_SU_MYCITY };
  try {
    const righe: Riga[] = [];
    for (let da = 0; da < 20000; da += 1000) {
      const { data, error } = await db.from('profiles')
        .select('id, role, store_name, store_address, store_lat, store_lng, business_type, business_type_detail, is_approved, approval_status, visibile_senza_abbonamento')
        .eq('role', 'seller').order('id', { ascending: true }).range(da, da + 999);
      if (error) { logger.error('[agente-clienti] negozi su MyCity: lettura dei profili non riuscita', { errore: error.message }); return senzaVerdi; }
      const pagina = (data ?? []) as Riga[];
      righe.push(...pagina);
      if (pagina.length < 1000) break;
    }
    // 3/12/2026 (collaudo) — Archivio e abbonamenti a pagine, come i profili: PostgREST dà al massimo 1000 righe, e oltre
    // quella soglia un negozio archiviato sarebbe tornato verde.
    const archiviate = new Set<string>();
    for (let da = 0; da < 50000; da += 1000) {
      const arch = await db.from('attivita_archiviate').select('id, id_attivita').is('riaperta_il', null).order('id', { ascending: true }).range(da, da + 999);
      if (arch.error) { logger.error('[agente-clienti] negozi su MyCity: lettura dell\'archivio non riuscita, nessun verde', { errore: arch.error.message }); return senzaVerdi; }
      const pagina = (arch.data ?? []) as Riga[];
      for (const a of pagina) archiviate.add(String(a.id_attivita));
      if (pagina.length < 1000) break;
    }
    const conAbbonamento = new Set<string>();
    for (let da = 0; da < 50000; da += 1000) {
      const abb = await db.from('abbonamenti_servizi').select('id, seller_id, stato').in('stato', ['active', 'past_due']).order('id', { ascending: true }).range(da, da + 999);
      if (abb.error) { logger.error('[agente-clienti] negozi su MyCity: lettura degli abbonamenti non riuscita, link alla vetrina solo per chi è visibile senza abbonamento', { errore: abb.error.message }); break; }
      const pagina = (abb.data ?? []) as Riga[];
      for (const a of pagina) conAbbonamento.add(String(a.seller_id));
      if (pagina.length < 1000) break;
    }
    const clienti = righe
      .filter((r) => !archiviate.has(String(r.id)))
      .map((r) => suMyCity(r, r.visibile_senza_abbonamento === true || conAbbonamento.has(String(r.id))))
      .filter((c): c is Cliente => c !== null);
    return { clienti, avviso: null };
  } catch (e) {
    logger.error('[agente-clienti] negozi su MyCity: lettura non riuscita', { errore: String(e) });
    return senzaVerdi;
  }
}

/**
 * LA CHIAVE DI UN LINK DELLA MAPPA — 3/12/2026 (terzo giro, difetto ①). Il flusso 16 scrive il link con
 * `encodeURIComponent`, che lascia l'apostrofo dritto: «query=L'Angolo%20del%20Pane». La scheda lo rilegge con `new URL`,
 * che lo riscrive «L%27Angolo»: confrontati lettera per lettera, i due link non erano mai uguali, e «L'Angolo del Pane»
 * non prendeva mai la posizione. Qui si confronta quello che il link DICE, non come è scritto: percorso e testo cercato
 * decodificati, apostrofi tipografici resi dritti, senza accenti, maiuscole e spazi doppi. Solo link di www.google.com/maps.
 */
const APOSTROFI = /[\u2018\u2019\u02bc\u00b4`]/g;
const pulisciTesto = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(APOSTROFI, "'").toLowerCase().replace(/\s+/g, ' ').trim();
const decodifica = (t: string) => { try { return decodeURIComponent(t); } catch { return t; } };

export function chiaveDellaMappa(link: unknown): string | null {
  if (typeof link !== 'string' || !link.trim() || link.length > 600) return null;
  let u: URL;
  try { u = new URL(link.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'www.google.com' || !u.pathname.startsWith('/maps/')) return null;
  const cercato = u.searchParams.get('query') ?? u.searchParams.get('q') ?? '';
  return `${pulisciTesto(decodifica(u.pathname)).replace(/\/+$/, '')}?${pulisciTesto(cercato)}`;
}

/**
 * Le parole del link che non dicono niente su quale attività sia: non servono a cercare la riga. Dal collaudo del 3/12
 * anche «italia», «via», «pc» e simili: con «italia» come pezzo cercato tornavano più di 500 righe e il tetto tagliava
 * quella giusta («Da Mo, Via Po 1, 29121 Piacenza PC, Italia»).
 */
const PAROLE_DEL_LINK = new Set([
  'https', 'www', 'google', 'com', 'maps', 'search', 'place', 'api', 'query', 'data', 'piacenza', 'pc', 'italia', 'italy', 'it',
  'via', 'viale', 'piazza', 'piazzale', 'corso', 'strada', 'stradone', 'vicolo', 'largo', 'borgo', 'localita', 'frazione',
]);

/**
 * La posizione di un'attività, riletta dal server dalla riga della mappa (mai dal browser). L'agente apre la scheda dal
 * pulsante «Analizza» della mappa, che porta il link di Google Maps: quel link è la chiave della riga di
 * `clienti_da_visitare`. Una riga sola e dentro l'area servita (999q), altrimenti niente: non si inventa.
 * Dal 3/12 la riga si cerca per chiave (`chiaveDellaMappa`): prima un pezzo del nome senza accenti né apostrofi, che il
 * database cerca senza maiuscole, poi il confronto vero sulla chiave intera. Due righe con la stessa chiave (due «Bar
 * Sport» senza via) restano «non so»: nessuna posizione.
 */
export async function posizioneDallaMappa(db: SupabaseClient, linkMaps: string | null | undefined): Promise<{ lat: number; lon: number } | null> {
  const chiave = chiaveDellaMappa(linkMaps);
  if (!chiave || !linkMaps) return null;
  let u: URL;
  try { u = new URL(linkMaps.trim()); } catch { return null; }
  // Si cercano TUTTI i pezzi del nome, nel loro ordine («%da%mo%po%»): un pezzo è fatto solo di lettere e cifre semplici,
  // e un accento o un apostrofo lo spezzano, così c'è uguale in tutti e due i modi di scrivere il link («caff» sta in
  // «Caff%C3%A8» e in «caffe»). Niente pezzi di sole cifre (il CAP, il civico: «%2C%20» ne contiene) e niente parole del
  // link. Prima si cercava solo il pezzo più lungo, e «italia» o «via» prendevano quasi tutta la fila (collaudo del 3/12).
  const testo = `${decodifica(u.pathname)} ${u.searchParams.get('query') ?? u.searchParams.get('q') ?? ''}`.toLowerCase();
  const pezzi = testo.split(/[^a-z0-9]+/).filter((p) => p.length >= 2 && !/^\d+$/.test(p) && !PAROLE_DEL_LINK.has(p)).slice(0, 12);
  const domanda = db.from('clienti_da_visitare').select('mappa, lat, lon');
  const { data, error } = pezzi.length
    ? await domanda.ilike('mappa', `%${pezzi.join('%')}%`).limit(1000)
    : await domanda.in('mappa', [...new Set([linkMaps, linkMaps.replace(/%27/gi, "'"), linkMaps.replace(/'/g, '%27')])]).limit(20);
  if (error) { logger.error('[agente-aggiungi] posizione dalla mappa non letta', { errore: error.message }); return null; }
  const righe = ((data ?? []) as Riga[]).filter((r) => chiaveDellaMappa(r.mappa) === chiave);
  if (righe.length !== 1) return null;
  const lat = numero(righe[0].lat), lon = numero(righe[0].lon);
  return lat !== null && lon !== null && dentroLAreaServita(lat, lon) ? { lat, lon } : null;
}

/**
 * Tutta la mappa, per un agente o per l'admin, con l'avviso da mostrare se i negozi già su MyCity non si leggono (3/12).
 * Lancia per un guasto della fila (tabella mancante, database giù).
 */
export async function leggiMappa(db: SupabaseClient, chi: Chi): Promise<{ clienti: Cliente[]; avviso: string | null }> {
  const righe: Riga[] = [];
  // PostgREST restituisce al massimo 1000 righe per volta: si legge a pagine (la fila è circa 650, ma cresce).
  for (let da = 0; da < 20000; da += 1000) {
    const { data, error } = await db.from('clienti_da_visitare').select(COLONNE).order('punteggio', { ascending: false, nullsFirst: false }).order('osm', { ascending: true }).range(da, da + 999);
    if (error) throw new Error(error.message);
    const pagina = (data ?? []) as Riga[];
    righe.push(...pagina);
    if (pagina.length < 1000) break;
  }
  let emailDi = new Map<string, string>();
  let avvisoAgenti: string | null = null;
  if (chi.admin) {
    const ids = [...new Set(righe.map((r) => r.prenotata_da).filter((x): x is string => typeof x === 'string'))];
    if (ids.length) {
      const { data, error } = await db.from('agenti').select('user_id, email').in('user_id', ids);
      if (error) {
        // Senza le email la pagina scriverebbe «un agente» come se non si sapesse chi è: si dice che non si sono lette.
        logger.warn('[agente-clienti] email degli agenti non lette', { errore: error.message });
        avvisoAgenti = AVVISO_AGENTI;
      }
      emailDi = new Map(((data ?? []) as Riga[]).map((a) => [String(a.user_id), String(a.email)]));
    }
  }
  const gia = await leggiSuMyCity(db);
  const avviso = [gia.avviso, avvisoAgenti].filter((a): a is string => !!a).join(' ') || null;
  return { clienti: [...righe.map((r) => perIlTelefono(r, chi, emailDi)), ...gia.clienti], avviso };
}

/** Tutta la mappa, senza l'avviso (per chi non lo mostra). Lancia per un guasto. */
export async function leggiClienti(db: SupabaseClient, chi: Chi): Promise<Cliente[]> {
  return (await leggiMappa(db, chi)).clienti;
}

/** Per l'admin, la riga dopo un'azione con l'email di chi l'ha presa (senza, la pagina scriverebbe «un agente»). */
async function perChi(db: SupabaseClient, r: Riga, chi: Chi): Promise<Cliente> {
  const di = typeof r.prenotata_da === 'string' ? r.prenotata_da : null;
  if (!chi.admin || !di || di === chi.id) return perIlTelefono(r, chi);
  const { data } = await db.from('agenti').select('user_id, email').eq('user_id', di).maybeSingle();
  const a = data as Riga | null;
  return perIlTelefono(r, chi, a ? new Map([[String(a.user_id), String(a.email)]]) : new Map());
}

export type Esito = { ok: true; cliente: Cliente } | { ok: false; perche: 'non_trovato' | 'presa' | 'non_tua' };

async function rileggi(db: SupabaseClient, osm: string): Promise<Riga | null> {
  const { data, error } = await db.from('clienti_da_visitare').select(COLONNE).eq('osm', osm).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Riga | null) ?? null;
}

/** «Ci vado io»: il cliente diventa mio solo se è libero. Toccarlo di nuovo quando è già mio va bene. */
export async function prendi(db: SupabaseClient, osm: string, chi: Chi): Promise<Esito> {
  if (!OSM.test(osm)) return { ok: false, perche: 'non_trovato' };
  const { data, error } = await db.from('clienti_da_visitare')
    .update({ prenotata_da: chi.id, prenotata_il: new Date().toISOString() })
    .eq('osm', osm).is('prenotata_da', null).select(COLONNE);
  if (error) throw new Error(error.message);
  const presa = (data ?? []) as Riga[];
  if (presa.length) return { ok: true, cliente: perIlTelefono(presa[0], chi) };
  const r = await rileggi(db, osm);
  if (!r) return { ok: false, perche: 'non_trovato' };
  if (r.prenotata_da === chi.id) return { ok: true, cliente: perIlTelefono(r, chi) };
  return { ok: false, perche: 'presa' };
}

/** «Lascio»: torna libero. Un agente lascia solo i suoi; l'admin anche quelli degli altri. Lo stato resta. */
export async function lascia(db: SupabaseClient, osm: string, chi: Chi): Promise<Esito> {
  if (!OSM.test(osm)) return { ok: false, perche: 'non_trovato' };
  let q = db.from('clienti_da_visitare').update({ prenotata_da: null, prenotata_il: null }).eq('osm', osm);
  if (!chi.admin) q = q.eq('prenotata_da', chi.id);
  const { data, error } = await q.select(COLONNE);
  if (error) throw new Error(error.message);
  const fatte = (data ?? []) as Riga[];
  if (fatte.length) return { ok: true, cliente: perIlTelefono(fatte[0], chi) };
  const r = await rileggi(db, osm);
  if (!r) return { ok: false, perche: 'non_trovato' };
  if (!r.prenotata_da) return { ok: true, cliente: await perChi(db, r, chi) };
  return { ok: false, perche: 'non_tua' };
}

/** Lo stato dopo la visita. Solo sui clienti miei (l'admin su tutti). */
export async function segnaStato(db: SupabaseClient, osm: string, stato: Stato, chi: Chi): Promise<Esito> {
  if (!OSM.test(osm)) return { ok: false, perche: 'non_trovato' };
  let q = db.from('clienti_da_visitare').update({ stato, stato_da: chi.id, stato_il: new Date().toISOString() }).eq('osm', osm);
  if (!chi.admin) q = q.eq('prenotata_da', chi.id);
  const { data, error } = await q.select(COLONNE);
  if (error) throw new Error(error.message);
  const fatte = (data ?? []) as Riga[];
  if (fatte.length) return { ok: true, cliente: await perChi(db, fatte[0], chi) };
  const r = await rileggi(db, osm);
  return { ok: false, perche: r ? 'non_tua' : 'non_trovato' };
}

/**
 * «Chiusa per sempre» — 1/12/2026. Nicola: «tutte e 5 le ho beccate chiuse […] quelle che sono chiuse toglile», perché
 * su Google Maps c'era scritto «chiuso definitivamente». Un'attività chiusa per sempre non è una scelta ma un fatto che
 * si vede su Google Maps: la toglie dalla mappa di tutti anche un agente, se è libera o sua (l'admin sempre). Diventa
 * «esclusa», lo stato che già la nasconde agli agenti; chi e quando restano in stato_da e stato_il, e la prenotazione
 * si libera. Niente si cancella: la riga resta, e l'admin la può rimettere.
 */
export async function segnaChiusa(db: SupabaseClient, osm: string, chi: Chi): Promise<Esito> {
  if (!OSM.test(osm)) return { ok: false, perche: 'non_trovato' };
  let q = db.from('clienti_da_visitare')
    .update({ stato: 'esclusa', stato_da: chi.id, stato_il: new Date().toISOString(), prenotata_da: null, prenotata_il: null })
    .eq('osm', osm);
  if (!chi.admin) q = q.or(`prenotata_da.is.null,prenotata_da.eq.${chi.id}`);
  const { data, error } = await q.select(COLONNE);
  if (error) throw new Error(error.message);
  const fatte = (data ?? []) as Riga[];
  if (fatte.length) return { ok: true, cliente: await perChi(db, fatte[0], chi) };
  const r = await rileggi(db, osm);
  return { ok: false, perche: r ? 'presa' : 'non_trovato' };
}

// ── La porta di n8n ──────────────────────────────────────────────────────────

// Il carattere nullo Postgres non lo accetta in un testo: uno solo farebbe fallire tutto il giro (collaudo del 28/11).
const senzaNulli = (v: unknown) => String(v).replace(/\u0000/g, '');
const corta = (v: unknown, n: number): string | null => {
  if (v === null || v === undefined) return null;
  const t = Array.from(senzaNulli(v).replace(/\s+/g, ' ').trim());
  return t.length ? t.slice(0, n).join('') : null;
};
const lunga = (v: unknown, n: number): string | null => {
  if (v === null || v === undefined) return null;
  const t = Array.from(senzaNulli(v).trim());
  return t.length ? t.slice(0, n).join('') : null;
};
const coordinata = (v: unknown, max: number) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : null; };
const GIORNO = /^\d{4}-\d{2}-\d{2}$/;
/** Un giorno che esiste davvero: «2026-02-30» passerebbe la forma e farebbe fallire tutto il giro. */
const giornoVero = (s: unknown): s is string => typeof s === 'string' && GIORNO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** Lo stato scritto a mano nella tabella n8n, letto come lo legge il flusso 16 (solo le parole giuste). */
export function statoDallaTabella(v: unknown): Stato | null {
  const t = String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/_/g, ' ').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const parole: Record<string, Stato> = { visitata: 'visitata', visitato: 'visitata', visto: 'visitata', vista: 'visitata', si: 'si', yes: 'si', no: 'no', iscritta: 'iscritta', iscritto: 'iscritta', esclusa: 'esclusa', escluso: 'esclusa' };
  return parole[t] ?? null;
}

export type RigaInArrivo = {
  osm: string; nome: string; tipo: string | null; segmento: string | null; indirizzo: string | null; telefono: string | null;
  sito: string | null; lat: number | null; lon: number | null; distanza_m: number | null; punteggio: number | null;
  perche: string | null; offerta: string | null; mappa: string | null; dossier: string | null; settimana: string | null;
  stato_iniziale: Stato | null;
};

/**
 * Pulisce quello che manda n8n. Scarta le righe senza identificativo o nome validi, toglie i doppioni (vince
 * l'ultima: il database rifiuterebbe due righe uguali nello stesso giro), taglia i testi ai limiti della tabella.
 */
export function pulisciFila(attivita: unknown): { righe: RigaInArrivo[]; scartate: number } {
  if (!Array.isArray(attivita)) return { righe: [], scartate: 0 };
  const perOsm = new Map<string, RigaInArrivo>();
  let scartate = 0;
  for (const a of attivita) {
    if (!a || typeof a !== 'object') { scartate++; continue; }
    const x = a as Riga;
    const osm = String(x.osm ?? '').trim();
    const nome = corta(x.nome, 200);
    if (!OSM.test(osm) || !nome) { scartate++; continue; }
    const mappa = typeof x.mappa === 'string' && x.mappa.startsWith('https://www.google.com/maps/') && x.mappa.length <= 600 ? x.mappa : null;
    const distanza = Number(x.distanza_m);
    const punti = Number(x.punteggio);
    const settimana = giornoVero(x.settimana) ? x.settimana : null;
    // La posizione vale solo intera: una riga con la sola latitudine resterebbe a metà.
    let lat = coordinata(x.lat, 90), lon = coordinata(x.lon, 180);
    if (lat === null || lon === null) { lat = null; lon = null; }
    perOsm.set(osm, {
      osm, nome,
      tipo: corta(x.tipo, 80), segmento: corta(x.segmento, 60), indirizzo: corta(x.indirizzo, 200), telefono: corta(x.telefono, 40),
      sito: corta(x.sito, 300), lat, lon,
      distanza_m: x.distanza_m !== null && x.distanza_m !== '' && Number.isFinite(distanza) && distanza >= 0 && distanza <= 100000 ? Math.round(distanza) : null,
      punteggio: x.punteggio !== null && x.punteggio !== '' && Number.isFinite(punti) && Math.abs(punti) < 99999 ? Math.round(punti * 10) / 10 : null,
      perche: corta(x.perche, 400), offerta: corta(x.offerta, 200), mappa, dossier: lunga(x.dossier, 4000), settimana,
      stato_iniziale: statoDallaTabella(x.stato_tabella),
    });
  }
  return { righe: [...perOsm.values()], scartate };
}

/**
 * Un agente sospeso (Admin → Agenti) non entra più, e i suoi clienti tornano liberi subito: se no restano «presi»
 * per i colleghi finché qualcuno non li libera uno per uno (collaudo del 28/11). Gli stati restano.
 */
export async function liberaIClientiDi(db: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await db.from('clienti_da_visitare').update({ prenotata_da: null, prenotata_il: null }).eq('prenotata_da', userId).select('osm');
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}

/** Quello che il flusso 16 rilegge il lunedì: chi è già proposto, preso o visitato, e il conto per il messaggio. */
export async function statiPerIlFlusso(db: SupabaseClient) {
  const righe: Riga[] = [];
  for (let da = 0; da < 20000; da += 1000) {
    const { data, error } = await db.from('clienti_da_visitare').select('osm, settimana, prenotata_da, stato').order('osm', { ascending: true }).range(da, da + 999);
    if (error) throw new Error(error.message);
    const pagina = (data ?? []) as Riga[];
    righe.push(...pagina);
    if (pagina.length < 1000) break;
  }
  const stati = righe.map((r) => ({
    osm: String(r.osm),
    proposta: Boolean(r.settimana),
    presa: Boolean(r.prenotata_da),
    stato: statoValido(r.stato) ? r.stato : 'da_visitare',
  }));
  const conta = (f: (s: (typeof stati)[number]) => boolean) => stati.filter(f).length;
  return {
    stati,
    conti: {
      proposte: conta((s) => s.proposta),
      prese: conta((s) => s.presa),
      visitate: conta((s) => s.stato !== 'da_visitare' && s.stato !== 'esclusa'),
      escluse: conta((s) => s.stato === 'esclusa'),
      si: conta((s) => s.stato === 'si' || s.stato === 'iscritta'),
      iscritte: conta((s) => s.stato === 'iscritta'),
      no: conta((s) => s.stato === 'no'),
    },
  };
}
