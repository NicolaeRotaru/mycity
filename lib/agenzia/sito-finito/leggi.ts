import { getAdminSupabase } from '@/lib/supabase/server';
import { leggiSceltaMyCity } from '@/lib/agenzia/solo-mycity';
import { logger } from '@/lib/logger';
import { env } from '@/lib/env';
import { giornoAPiacenza } from '@/lib/armonia';
import { accentHex, normalizeCustomization, socialLinks } from '@/lib/store-customization';
import type { Abbonamento } from '@/lib/agenzia/preventivo';
import type { PianoDelMese } from '@/lib/agenzia/piano-del-primo-mese';
import { STANDARD } from './standard';
import { leggiServiziScelti, servizioScelto } from '@/lib/agenzia/servizi-scelti';
import type { BozzaSitoOrdine } from '@/lib/agenzia/sito-dell-ordine-ad';
import { FOTO_MASSIME, fotoDalNegozio, fotoDelSito, type DatiSitoFinito } from './costruisci';
import { intervalloDelPrefisso, leggiIndirizzo, percorsoDelSito } from './indirizzo';
import { eUnHostDiUnSitoCliente, pulisciHost } from './dominio';
import { haLePagine } from '@/lib/agenzia/sito-del-pulsante-conta';

/**
 * CHI HA UN SITO ONLINE, E CON QUALI DATI — 28/11/2026. SOLO LATO SERVER.
 *
 * Un sito è online quando l'ordine del negozio ha il sito pronto (`sito_stato = 'pronto'`, scritto dall'AD dopo il sì
 * del titolare) e il sito è fra i servizi scelti. Il negozio sospeso non ha sito. Dalla tabella degli ordini escono
 * solo i testi del sito e la città: mai l'email dell'agente, la nota, il canone o le «cose da confermare» (sono per il
 * team). Dal profilo escono solo i dati che il negozio mostra già nella sua vetrina: nome, telefono del negozio,
 * indirizzo, logo, foto, orari, social, colore.
 *
 * 09/12/2026 — Un negozio senza ordine può avere il sito dal pulsante «Genera il mio sito» (tabella
 * siti_dal_pulsante, migrazione 999zt): stesso indirizzo, stessi controlli (sospeso, respinto, archiviato → nessun
 * sito). Se ha tutti e due, vince il sito dell'ordine.
 */

export type SitoDelCliente =
  | { stato: 'online'; dati: Omit<DatiSitoFinito, 'vetrina'> & { sellerId: string; vetrinaAperta: boolean; dominio: string | null } }
  | { stato: 'altrove'; percorso: string }
  | { stato: 'nessuno' };

/** `pulsante`: il sito viene dal pulsante del negozio (999zt), non da un ordine di SDG. */
type RigaOrdine = { seller_id: string; nome_attivita: string; fascia: Abbonamento | null; dati_attivita: { servizi?: unknown; citta?: string | null } | null; sito: BozzaSitoOrdine | null; piano: PianoDelMese | null; piano_origine: string | null; pulsante?: true };
type RigaProfilo = {
  id: string;
  city?: string | null;
  store_phone: string | null;
  store_address: string | null;
  store_logo: string | null;
  store_media: unknown;
  store_hours: unknown;
  store_customization: unknown;
  is_approved: boolean | null;
  approval_status: string | null;
  created_at: string | null;
};

/** L'immagine, se sta nell'archivio Supabase del sito; altrimenti `null`. */
function dalNostroArchivio(u: string | null): string | null {
  if (!u) return null;
  try {
    const nostro = new URL(env.supabaseUrl() ?? '').host;
    const sua = new URL(u);
    return sua.protocol === 'https:' && nostro && sua.host === nostro ? sua.toString() : null;
  } catch {
    return null;
  }
}

/**
 * 11/12/2026 — Le foto dei prodotti IN VENDITA del negozio (stato `available`), per il sito del pulsante. Se la
 * lettura non riesce, nessuna foto in più: il sito si apre lo stesso con quelle del negozio.
 */
async function fotoDeiProdotti(admin: ReturnType<typeof getAdminSupabase>, sellerId: string): Promise<{ images?: unknown }[]> {
  try {
    const r = await admin.from('products').select('images').eq('seller_id', sellerId).eq('status', 'available').order('created_at', { ascending: false }).limit(FOTO_MASSIME * 2);
    if (r.error || !Array.isArray(r.data)) return [];
    return r.data as { images?: unknown }[];
  } catch {
    return [];
  }
}

/**
 * Gli appuntamenti in città del mese, dal piano editoriale completo dell'AD: solo quelli con la loro fonte (l'AD li ha
 * letti sul sito del Comune o di chi li organizza), uno per giorno, nell'ordine.
 */
export function eventiDelPiano(piano: PianoDelMese | null, origine: string | null): { data: string; testo: string }[] {
  if (origine !== 'ad' || !piano || !Array.isArray(piano.contenuti)) return [];
  const visti = new Set<string>();
  return piano.contenuti
    .filter((c) => typeof c.inCitta === 'string' && c.inCitta.trim() && typeof c.fonteEvento === 'string' && /^https:\/\//.test(c.fonteEvento) && /^\d{4}-\d{2}-\d{2}$/.test(c.data))
    .filter((c) => (visti.has(c.data) ? false : (visti.add(c.data), true)))
    .sort((a, b) => a.data.localeCompare(b.data))
    .map((c) => ({ data: c.data, testo: String(c.inCitta).slice(0, 160) }));
}

/**
 * L'attività ha un'archiviazione aperta? Se la domanda non riesce (per esempio la 999zi non è ancora
 * applicata e la funzione non c'è) si risponde «no» e lo si scrive nel log: spegnere i siti di tutti i
 * clienti per un guasto sarebbe peggio che lasciare acceso per un'ora quello di un'archiviata.
 */
async function archiviata(admin: ReturnType<typeof getAdminSupabase>, sellerId: string): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc('attivita_archiviata', { p_id: sellerId });
    if (error) {
      logger.warn('[sito-finito] non so se l\'attività è archiviata: il sito resta servito', { sellerId, code: error.code });
      return false;
    }
    return data === true;
  } catch (e) {
    logger.warn('[sito-finito] non so se l\'attività è archiviata: il sito resta servito', { sellerId, errore: String(e) });
    return false;
  }
}

/** Fra le righe con le stesse 8 cifre iniziali, quella del negozio di questo indirizzo: una sola, o col nome giusto. */
const rigaDelPezzo = <T extends { seller_id: string; nome_attivita: string }>(righe: T[], pezzo: string): T | undefined =>
  righe.length === 1 ? righe[0] : righe.find((r) => percorsoDelSito(r.seller_id, r.nome_attivita)?.endsWith(`/${pezzo.toLowerCase()}`));
// Ottavo collaudo (A2): «online» ha una definizione sola, la stessa del preventivo e del riquadro (`haLePagine`).
const haPagine = (s: BozzaSitoOrdine | null | undefined): s is BozzaSitoOrdine => haLePagine(s);

/** Il sito nato con l'ordine di SDG: pronto, con le pagine, e col sito fra i servizi scelti. */
async function sitoDellOrdine(admin: ReturnType<typeof getAdminSupabase>, da: string, a: string, pezzo: string): Promise<RigaOrdine | null> {
  const ordini = await admin
    .from('ordini_sdg')
    .select('seller_id, nome_attivita, fascia, dati_attivita, sito, piano, piano_origine')
    .gte('seller_id', da)
    .lte('seller_id', a)
    .eq('sito_stato', 'pronto')
    .limit(5);
  if (ordini.error || !ordini.data?.length) return null;
  // Due negozi con le stesse 8 cifre iniziali: vince quello con il nome giusto, altrimenti nessuno.
  const o = rigaDelPezzo(ordini.data as unknown as RigaOrdine[], pezzo);
  if (!o || !haPagine(o.sito)) return null;
  if (!servizioScelto(leggiServiziScelti(o.dati_attivita?.servizi, null).servizi, 'sito_web')) return null;
  return o;
}

/**
 * 09/12/2026 — Il sito nato dal pulsante «Genera il mio sito» (migrazione 999zt). Online vuol dire che la riga ha
 * un sito: resta online anche mentre l'AD ne scrive uno nuovo, e se il nuovo va storto. La fascia è quella del sito
 * online, scritta dentro il sito. Prima della 999zt la tabella non c'è: nessun sito, come prima.
 */
async function sitoDelPulsante(admin: ReturnType<typeof getAdminSupabase>, da: string, a: string, pezzo: string): Promise<RigaOrdine | null> {
  const letti = await admin
    .from('siti_dal_pulsante')
    .select('seller_id, nome_attivita, sito')
    .gte('seller_id', da)
    .lte('seller_id', a)
    .limit(5);
  if (letti.error || !Array.isArray(letti.data)) return null;
  const righe = (letti.data as unknown as { seller_id: string; nome_attivita: string; sito: BozzaSitoOrdine | null }[]).filter((r) => haPagine(r.sito));
  const r = rigaDelPezzo(righe, pezzo);
  if (!r || !haPagine(r.sito)) return null;
  const fascia = r.sito.fascia && r.sito.fascia in STANDARD ? r.sito.fascia : 'business';
  return { seller_id: r.seller_id, nome_attivita: r.nome_attivita, fascia, dati_attivita: null, sito: r.sito, piano: null, piano_origine: null, pulsante: true };
}

export async function leggiSitoDelCliente(pezzo: string): Promise<SitoDelCliente> {
  const letto = leggiIndirizzo(pezzo);
  if (!letto) return { stato: 'nessuno' };
  try {
    const admin = getAdminSupabase();
    const { da, a } = intervalloDelPrefisso(letto.prefisso);
    // 09/12/2026 — Se il negozio ha tutti e due, vince il sito dell'ordine: è il lavoro dell'abbonamento con SDG.
    const o = (await sitoDellOrdine(admin, da, a, pezzo)) ?? (await sitoDelPulsante(admin, da, a, pezzo));
    if (!o || !o.sito) return { stato: 'nessuno' };

    const giusto = percorsoDelSito(o.seller_id, o.nome_attivita);
    if (!giusto) return { stato: 'nessuno' };
    if (!giusto.endsWith(`/${pezzo.toLowerCase()}`)) return { stato: 'altrove', percorso: giusto };

    return await sitoDalProfilo(admin, o, o.sito, giusto, null);
  } catch (e) {
    logger.warn('[sito-finito] lettura non riuscita', { errore: String(e) });
    return { stato: 'nessuno' };
  }
}

/**
 * 29/11/2026 — Il sito chiesto dal suo indirizzo tutto suo (`raquel-cafe.vercel.app`, vedi `dominio.ts`): l'ordine
 * col sito pronto che ha quell'indirizzo in `sito_dominio`. Stessi controlli dell'indirizzo provvisorio; i link del
 * sito partono dalla radice (`/il-locale`) e Google lo può mostrare: è il suo indirizzo, non una copia.
 */
export async function leggiSitoPerDominio(host: string): Promise<SitoDelCliente> {
  const h = pulisciHost(host);
  if (!eUnHostDiUnSitoCliente(h)) return { stato: 'nessuno' };
  try {
    const admin = getAdminSupabase();
    const ordini = await admin
      .from('ordini_sdg')
      .select('seller_id, nome_attivita, fascia, dati_attivita, sito, piano, piano_origine')
      .eq('sito_dominio', h)
      .eq('sito_stato', 'pronto')
      .limit(2);
    if (ordini.error || ordini.data?.length !== 1) return { stato: 'nessuno' };
    const o = ordini.data[0] as unknown as RigaOrdine;
    if (!haPagine(o.sito)) return { stato: 'nessuno' };
    if (!servizioScelto(leggiServiziScelti(o.dati_attivita?.servizi, null).servizi, 'sito_web')) return { stato: 'nessuno' };
    return await sitoDalProfilo(admin, o, o.sito, '', h);
  } catch (e) {
    logger.warn('[sito-finito] lettura dal dominio non riuscita', { errore: String(e) });
    return { stato: 'nessuno' };
  }
}

/** Il profilo del negozio e i dati del sito. `base` è il pezzo davanti ai link; `dominio` l'indirizzo tutto suo. */
async function sitoDalProfilo(admin: ReturnType<typeof getAdminSupabase>, o: RigaOrdine, sito: BozzaSitoOrdine, base: string, dominio: string | null): Promise<SitoDelCliente> {
  const p = await admin
    .from('profiles')
    .select(`id, store_phone, store_address, store_logo, store_media, store_hours, store_customization, is_approved, approval_status, created_at${o.pulsante ? ', city' : ''}`)
    .eq('id', o.seller_id)
    .maybeSingle();
  if (p.error || !p.data) return { stato: 'nessuno' };
  const prof = p.data as unknown as RigaProfilo;
  // Collaudo 28/11: sospeso o respinto (anche il ripiego della cancellazione dell'account mette «rejected»): niente sito.
  if (prof.approval_status === 'suspended' || prof.approval_status === 'rejected') return { stato: 'nessuno' };
  // 29/11/2026 — L'attività archiviata (migrazione 999zi, l'archivio) non ha più il sito online, a nessuno dei due
  // indirizzi: il lavoro resta nell'Archivio, l'indirizzo pubblico risponde «non c'è». Riaprendola torna com'era.
  if (await archiviata(admin, o.seller_id)) return { stato: 'nessuno' };
  const pers = normalizeCustomization(prof.store_customization);
  // 2/12/2026 (collaudo) — Chi ha scelto solo i servizi (su_mycity falso, 999zm) non è sul marketplace: il suo sito non
  // porta a una vetrina nascosta con «Ordina su MyCity». Letto a parte: senza la 999zm il sito si apre lo stesso.
  const fuoriDaMyCity = prof.is_approved === true && (await leggiSceltaMyCity(admin, o.seller_id)).suMyCity === false;
  // 11/12/2026 — Il sito del pulsante prende anche le foto dei prodotti in vendita (`fotoDelSito`); quello dell'ordine
  // di SDG resta con le sole foto del negozio, com'era (il perché sta in costruisci.ts).
  const foto = o.pulsante
    ? fotoDelSito(prof.store_media, await fotoDeiProdotti(admin, o.seller_id), dalNostroArchivio)
    : fotoDalNegozio(prof.store_media).filter((f) => dalNostroArchivio(f) !== null);

  return {
    stato: 'online',
    dati: {
      sellerId: o.seller_id,
      vetrinaAperta: prof.is_approved === true && !fuoriDaMyCity,
      nome: o.nome_attivita,
      sottotitolo: sito.sottotitolo || o.nome_attivita,
      // Il sito del pulsante non ha un ordine: la città è quella del profilo del negozio.
      citta: o.pulsante ? prof.city?.trim() || null : o.dati_attivita?.citta ?? null,
      indirizzo: prof.store_address?.trim() || null,
      telefono: prof.store_phone?.trim() || null,
      orari: prof.store_hours,
      social: socialLinks(pers).map((s) => ({ label: s.label, href: s.href })),
      // Solo immagini dal nostro Supabase: è l'unica casa di immagini che la politica di sicurezza del sito lascia passare.
      logo: dalNostroArchivio(prof.store_logo),
      foto,
      // Il colore del marchio solo se il negozio l'ha scelto: altrimenti comanda la tavolozza del sito.
      colore: pers.theme?.accent ? accentHex(pers) : null,
      // La firma nasce dal giorno d'iscrizione a MyCity, che non cambia (skill «armonia», regola 8).
      nascita: prof.created_at ? giornoAPiacenza(new Date(prof.created_at)) : null,
      pagine: sito.pagine,
      fascia: o.fascia && o.fascia in STANDARD ? o.fascia : (sito.fascia ?? 'base'),
      contenuto: sito.contenuto ?? null,
      eventi: eventiDelPiano(o.piano, o.piano_origine),
      base,
      dominio,
      indicizza: dominio !== null,
      ...(o.pulsante ? { senzaRiquadriVuoti: true } : {}),
    },
  };
}
