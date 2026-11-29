import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { leggiServiziScelti, servizioScelto } from '@/lib/agenzia/servizi-scelti';
import { candidatiDelDominio, eUnAttivitaDiProva, eUnHostDiUnSitoCliente, pulisciHost } from './dominio';

/**
 * L'INDIRIZZO nome.vercel.app DI OGNI SITO PRONTO — 29/11/2026. SOLO LATO SERVER.
 *
 * Nicola, 29/11: «deve essere indirizzo nome.vercel.app per ogni cliente». Quando il sito di un cliente è pronto
 * (`ordini_sdg.sito_stato = 'pronto'`, col servizio «Gestione sito web» scelto), qui gli si dà il suo indirizzo:
 *  1. si prova il primo nome libero fra quelli di `candidatiDelDominio` (raquel-cafe, raquel-cafe-piacenza, …);
 *  2. lo si aggiunge al progetto del marketplace su Vercel (POST /v10/projects/{progetto}/domains);
 *  3. lo si scrive in `ordini_sdg.sito_dominio` (migrazione 999zh), da dove lo legge il sito.
 * L'ordine dei passi rende il giro ripetibile: se Vercel ha detto sì e la scrittura è caduta, al giro dopo Vercel
 * risponde che il nome è già del progetto e lo si scrive.
 *
 * LA CHIAVE. Serve `SITI_VERCEL_TOKEN` fra le variabili del progetto mycity su Vercel (da segnare «Sensitive»).
 * Senza, non succede niente: il sito resta online all'indirizzo provvisorio `/sito/<nome>-<cifre>`. Gira solo sulla
 * produzione del progetto del marketplace: la palestra e le anteprime non rubano i nomi ai clienti veri.
 */

export const PROGETTO_MYCITY = 'prj_XvKD8R89QzA7qVyOhltfS85SH4k9';
export const SQUADRA_MYCITY = 'team_O5b1EUNnEQWvcXSNlos567lo';
const API = 'https://api.vercel.com';
const ATTESA_MS = 8_000;

export type ConfigurazioneVercel = { token: string; progetto: string; squadra: string };

/** Le chiavi per parlare con Vercel, oppure il motivo per cui il lavoro è spento. */
export function configurazioneVercel(e: Record<string, string | undefined> = process.env): ConfigurazioneVercel | { spento: string } {
  const token = (e.SITI_VERCEL_TOKEN ?? '').trim();
  if (!token) return { spento: 'manca la chiave SITI_VERCEL_TOKEN su Vercel' };
  if (e.VERCEL_ENV !== 'production') return { spento: 'non è la produzione' };
  const progetto = (e.SITI_VERCEL_PROGETTO ?? '').trim() || PROGETTO_MYCITY;
  if ((e.VERCEL_PROJECT_ID ?? '').trim() !== progetto) return { spento: 'non è il progetto del marketplace' };
  return { token, progetto, squadra: (e.SITI_VERCEL_SQUADRA ?? '').trim() || SQUADRA_MYCITY };
}

type Fetch = typeof fetch;

async function chiama(conf: ConfigurazioneVercel, metodo: 'GET' | 'POST', percorso: string, corpo: unknown, f: Fetch, scadenza = Infinity): Promise<number> {
  // Collaudo 29/11: ogni chiamata sta dentro il tempo del giro, non solo il primo nome.
  const resta = Math.min(ATTESA_MS, scadenza - Date.now());
  if (resta < 500) throw new Error('tempo finito');
  const url = `${API}${percorso}?teamId=${encodeURIComponent(conf.squadra)}`;
  const r = await f(url, {
    method: metodo,
    headers: { authorization: `Bearer ${conf.token}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    signal: AbortSignal.timeout(resta),
    cache: 'no-store',
  });
  return r.status;
}

export type EsitoVercel = 'ok' | 'occupato' | 'chiave' | 'riprova';

/**
 * Aggiunge l'indirizzo al progetto. `ok`: è del progetto (appena aggiunto o già lì). `occupato`: è di qualcun altro o
 * non va bene, si prova il nome dopo. `chiave`: la chiave non apre il progetto, inutile provare altri nomi.
 * `riprova`: Vercel non ha risposto bene, si riprova al prossimo giro.
 */
export async function aggiungiAlProgetto(conf: ConfigurazioneVercel, dominio: string, f: Fetch = fetch, scadenza = Infinity): Promise<EsitoVercel> {
  const progetto = encodeURIComponent(conf.progetto);
  try {
    const s = await chiama(conf, 'POST', `/v10/projects/${progetto}/domains`, { name: dominio }, f, scadenza);
    if (s >= 200 && s < 300) return 'ok';
    if (s === 429 || s >= 500) return 'riprova';
    if (s === 401 || s === 403) {
      // Un 403 può voler dire «questo nome non è tuo»: se la chiave apre il progetto, il problema è il nome.
      const prova = await chiama(conf, 'GET', `/v9/projects/${progetto}`, undefined, f, scadenza);
      if (prova >= 200 && prova < 300) return 'occupato';
      return prova === 429 || prova >= 500 ? 'riprova' : 'chiave';
    }
    // 409 o 400: il nome è già usato. Se è già del nostro progetto (un giro di prima caduto a metà), va bene così.
    const gia = await chiama(conf, 'GET', `/v9/projects/${progetto}/domains/${encodeURIComponent(dominio)}`, undefined, f, scadenza);
    if (gia >= 200 && gia < 300) return 'ok';
    return gia === 429 || gia >= 500 ? 'riprova' : 'occupato';
  } catch (e) {
    logger.warn('[indirizzo-vercel] Vercel non risponde', { dominio, errore: String(e) });
    return 'riprova';
  }
}

type OrdineDaIndirizzare = { id: string; seller_id: string; nome_attivita: string; dati_attivita: { servizi?: unknown } | null };

export type EsitoIndirizzo =
  | { esito: 'assegnato'; dominio: string }
  | { esito: 'nessun-nome-libero' }
  | { esito: 'chiave' }
  | { esito: 'riprova'; motivo: string };

// Collaudo 29/11: solo l'errore che parla della colonna nuova vuol dire «manca la 999zh», non ogni errore con «column».
const senzaColonna = (m: string) => /sito_dominio/i.test(m) && /does not exist|schema cache|column/i.test(m);

/** Dà il suo indirizzo a un ordine col sito pronto. Non lancia mai. */
export async function assegnaIndirizzo(admin: SupabaseClient, o: OrdineDaIndirizzare, conf: ConfigurazioneVercel, f: Fetch = fetch, scadenza = Infinity): Promise<EsitoIndirizzo> {
  for (const dominio of candidatiDelDominio(o.seller_id, o.nome_attivita)) {
    if (Date.now() > scadenza) return { esito: 'riprova', motivo: 'tempo finito' };
    // Un nome già scritto su un altro ordine non si tocca (l'indice unico della 999zh lo vieta comunque).
    const altro = await admin.from('ordini_sdg').select('id').eq('sito_dominio', dominio).neq('id', o.id).limit(1);
    if (altro.error) return { esito: 'riprova', motivo: altro.error.message };
    if (altro.data && altro.data.length > 0) continue;

    const v = await aggiungiAlProgetto(conf, dominio, f, scadenza);
    if (v === 'chiave') return { esito: 'chiave' };
    if (v === 'riprova') return { esito: 'riprova', motivo: 'Vercel non ha risposto' };
    if (v === 'occupato') continue;

    const scritto = await admin.from('ordini_sdg').update({ sito_dominio: dominio }).eq('id', o.id).is('sito_dominio', null).select('id');
    if (scritto.error) {
      // 23505: un altro giro l'ha appena dato a un altro ordine. Si prova il nome dopo.
      if ((scritto.error as { code?: string }).code === '23505') continue;
      return { esito: 'riprova', motivo: scritto.error.message };
    }
    if (!scritto.data || scritto.data.length === 0) return { esito: 'riprova', motivo: 'l’ordine ha già un indirizzo o non c’è più' };
    return { esito: 'assegnato', dominio };
  }
  return { esito: 'nessun-nome-libero' };
}

export type GiroDegliIndirizzi = {
  spento: string | null;
  assegnati: { ordine: string; dominio: string }[];
  senzaNome: string[];
  daRiprovare: number;
  chiaveRifiutata: boolean;
};

/**
 * Il giro: i siti pronti senza indirizzo, al massimo `quanti` per volta (ogni nome è una o due chiamate a Vercel,
 * otto secondi al massimo l'una) e non oltre `entroMs`, contando anche le chiamate dentro lo stesso nome.
 * Un ordine senza nessun nome libero si scrive nei log come errore: tre nomi tutti occupati vogliono dire che
 * qualcosa non va (per esempio Vercel che non accetta più quella forma di indirizzo), e il lavoro a orario risponde 500.
 * Salta i negozi sospesi o respinti e gli ordini senza «Gestione sito web». Non lancia mai.
 */
export async function assegnaGliIndirizziMancanti(
  admin: SupabaseClient,
  { quanti = 5, f = fetch, conf = configurazioneVercel(), entroMs = Infinity }: { quanti?: number; f?: Fetch; conf?: ConfigurazioneVercel | { spento: string }; entroMs?: number } = {},
): Promise<GiroDegliIndirizzi> {
  const giro: GiroDegliIndirizzi = { spento: null, assegnati: [], senzaNome: [], daRiprovare: 0, chiaveRifiutata: false };
  if ('spento' in conf) return { ...giro, spento: conf.spento };
  // Il tempo a disposizione: la pagina «Ordini di SDG» ha 30 secondi in tutto, il lavoro a orario cinque minuti.
  const scadenza = Date.now() + entroMs;
  try {
    const letti = await admin
      .from('ordini_sdg')
      .select('id, seller_id, nome_attivita, dati_attivita')
      .eq('sito_stato', 'pronto')
      .is('sito_dominio', null)
      .order('creato_il', { ascending: true })
      // Collaudo 29/11: sospesi e ordini senza «Gestione sito web» si scartano dopo; con un tetto basso potevano
      // riempire la lista e tenere fuori un sito nuovo per sempre. Gli ordini di SDG sono pochi: si leggono tutti.
      .limit(500);
    if (letti.error) return { ...giro, spento: senzaColonna(letti.error.message) ? 'manca la migrazione 999zh' : letti.error.message };
    const ordini = ((letti.data ?? []) as unknown as OrdineDaIndirizzare[]).filter((o) => servizioScelto(leggiServiziScelti(o.dati_attivita?.servizi, null).servizi, 'sito_web'));
    if (ordini.length === 0) return giro;

    const profili = await admin.from('profiles').select('id, approval_status, store_name').in('id', ordini.map((o) => o.seller_id));
    if (profili.error) return { ...giro, daRiprovare: ordini.length };
    // Fuori: sospesi, respinti e attività di prova («PROVA - Raquel Cafè»). L'indirizzo nome.vercel.app è pubblico e
    // Google lo mostra: a un bar vero che non è nostro cliente non si dà (29/11, l'unico sito pronto era una prova).
    const fuori = new Set(
      ((profili.data ?? []) as { id: string; approval_status: string | null; store_name?: string | null }[])
        .filter((p) => p.approval_status === 'suspended' || p.approval_status === 'rejected' || eUnAttivitaDiProva(p.store_name))
        .map((p) => p.id),
    );
    for (const o of ordini) if (eUnAttivitaDiProva(o.nome_attivita)) fuori.add(o.seller_id);
    const presenti = new Set(((profili.data ?? []) as { id: string }[]).map((p) => p.id));

    for (const o of ordini.filter((x) => presenti.has(x.seller_id) && !fuori.has(x.seller_id)).slice(0, quanti)) {
      if (Date.now() > scadenza) {
        giro.daRiprovare += 1;
        continue;
      }
      const e = await assegnaIndirizzo(admin, o, conf, f, scadenza);
      if (e.esito === 'assegnato') giro.assegnati.push({ ordine: o.id, dominio: e.dominio });
      else if (e.esito === 'nessun-nome-libero') giro.senzaNome.push(o.id);
      else if (e.esito === 'chiave') {
        giro.chiaveRifiutata = true;
        break;
      } else giro.daRiprovare += 1;
    }
    if (giro.chiaveRifiutata) logger.error('[indirizzo-vercel] la chiave SITI_VERCEL_TOKEN non apre il progetto del marketplace');
    if (giro.senzaNome.length) logger.error('[indirizzo-vercel] nessun nome libero per questi ordini', { ordini: giro.senzaNome });
    if (giro.assegnati.length) logger.info('[indirizzo-vercel] indirizzi dati', { assegnati: giro.assegnati });
    return giro;
  } catch (e) {
    logger.warn('[indirizzo-vercel] giro non riuscito', { errore: String(e) });
    return { ...giro, daRiprovare: giro.daRiprovare + 1 };
  }
}

/** L'indirizzo tutto suo del sito di un negozio (`raquel-cafe.vercel.app`), se ce l'ha. Prima della 999zh: `null`. */
export async function indirizzoProprioDelSito(admin: SupabaseClient, sellerId: string): Promise<string | null> {
  try {
    const r = await admin.from('ordini_sdg').select('sito_dominio').eq('seller_id', sellerId).eq('sito_stato', 'pronto').limit(1).maybeSingle();
    if (r.error || !r.data) return null;
    const d = pulisciHost((r.data as { sito_dominio?: string | null }).sito_dominio ?? '');
    return d && eUnHostDiUnSitoCliente(d) ? d : null;
  } catch {
    return null;
  }
}
