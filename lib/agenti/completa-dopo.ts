import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { leggiLavoro, type StatoLavoro } from '@/lib/agenti/n8n';
import { normalizza, pulisci, unisci, type RispostaPulita, type Scheda } from '@/lib/agenti/scheda';
import { confermaQuelloCheHaTrovatoLAd } from '@/lib/agenti/conferma-ad';
import { attivitaDallaScheda, indirizzoCerto } from '@/lib/agenti/aggiungi';
import { accorciaDettaglio, type NuovaAttivita } from '@/lib/agenzia/nuova-attivita';
import { indirizzoWebPubblico } from '@/lib/indirizzi-pubblici';

/**
 * DOPO IL «SÌ, AGGIUNGI» — 2/12/2026.
 *
 * Nicola: il pulsante «deve essere velocissimo, meno di 10 secondi, perché non abbiamo tempo di analizzare». Così
 * l'attività nasce subito, anche dalla prima scheda, e quello che chiede tempo si fa dopo la risposta all'agente:
 *  1. se l'AD stava ancora lavorando, si aspetta che finisca (al massimo ATTESA_AD_MS);
 *  2. si aprono le pagine e il sito trovati dall'AD (`confermaQuelloCheHaTrovatoLAd`, prima stava prima della risposta);
 *  3. il negozio si completa col tipo, l'indirizzo e il sito che mancavano, solo a preventivo aperto: il titolare
 *     non è ancora entrato, e quello che ha già scritto non si tocca;
 *  4. parte il flusso 16 coi dati completi (il collaudo del 2/12: partiva subito «senza tipo» e «senza sito»).
 * Se l'AD non finisce in tempo o si ferma, il flusso 16 parte coi dati della prima scheda, come prima.
 */

// 2/12/2026 (secondo collaudo) — Una scadenza d'orologio, non un numero di giri: con n8n lento 30 giri duravano fino a
// 390 secondi, oltre i 180 della funzione, e il flusso 16 non partiva più. 120 s + l'ultima lettura (8 s al massimo) +
// le pagine dell'AD stanno nei 180.
export const ATTESA_AD_MS = 120_000;
export const OGNI_MS = 5_000;

/** La scheda col lavoro dell'AD dentro, senza aprire pagine. */
export function schedaConLAd(prima: Scheda, risultato: unknown, avvisi: string[]): { scheda: Scheda; ad: RispostaPulita } {
  const ad = pulisci(risultato);
  let scheda = unisci(prima, ad, avvisi);
  // 2/12/2026 (collaudo) — Anche al posto del solo comune: «Bar Sport, Piacenza» ha «Piacenza» come indirizzo, e la via
  // trovata dall'AD prima non entrava mai.
  if (!indirizzoCerto(scheda.indirizzo) && typeof ad.indirizzo === 'string' && indirizzoCerto(ad.indirizzo)) scheda = { ...scheda, indirizzo: ad.indirizzo.trim() };
  else if (!scheda.indirizzo && typeof ad.indirizzo === 'string' && ad.indirizzo.trim()) scheda = { ...scheda, indirizzo: ad.indirizzo.trim() };
  // L'AD l'indirizzo lo scrive fra i dati della scheda, alla voce «Indirizzo» (lib/agenti/compito.ts): `ad.indirizzo` non
  // arriva mai da `pulisci`. Vale se ha la via o il civico, e se l'AD l'ha letto (confermato o da confermare).
  if (!indirizzoCerto(scheda.indirizzo)) {
    const dalLAd = scheda.campi.find((c) => /^indirizzo\b(?!\s*(e-?mail|di posta))/i.test(c.voce) && (c.stato === 'confermato' || c.stato === 'da_confermare') && indirizzoCerto(c.valore));
    if (dalLAd?.valore) scheda = { ...scheda, indirizzo: dalLAd.valore.trim().slice(0, 200) };
  }
  return { scheda, ad };
}

export const stessoSito = (a: string, b: string) => {
  try { return new URL(a).hostname.replace(/^www\./, '').toLowerCase() === new URL(b).hostname.replace(/^www\./, '').toLowerCase(); } catch { return false; }
};

/** Il sito trovato solo dal nome, confermato dal titolare davanti all'agente: vale se è proprio quello della scheda. */
export function conSitoConfermato(scheda: Scheda, conferma: string | undefined): Scheda {
  const m = scheda.sito.misura;
  if (conferma && m?.aperto && m.prova === 'nome' && stessoSito(conferma, m.url)) return { ...scheda, sito: { ...scheda.sito, misura: { ...m, prova: 'venditore' } } };
  return scheda;
}

type Dorme = (ms: number) => Promise<void>;
const dormi: Dorme = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Aspetta che l'AD finisca la scheda: il lavoro finito, o `null` se allo scadere è ancora in corso. */
export async function aspettaLAd(lavoro: string, { leggi = leggiLavoro, attesaMs = ATTESA_AD_MS, ogniMs = OGNI_MS, dorme = dormi, adesso = Date.now }: { leggi?: typeof leggiLavoro; attesaMs?: number; ogniMs?: number; dorme?: Dorme; adesso?: () => number } = {}): Promise<StatoLavoro | null> {
  const scadenza = adesso() + attesaMs;
  while (adesso() + ogniMs <= scadenza) {
    await dorme(ogniMs);
    const r = await leggi(lavoro).catch(() => null);
    // «sconosciuto» è spesso n8n che non risponde un momento: si riprova al giro dopo.
    if (r && (r.stato === 'pronta' || r.stato === 'errore')) return r;
  }
  return null;
}

/**
 * Completa il negozio coi dati che mancavano. Solo a preventivo aperto, e solo i campi vuoti o lasciati di serie:
 * il tipo «negozio» messo quando il tipo non si sapeva, l'indirizzo assente o col solo comune, il sito assente.
 * Vero se il negozio è a posto (scritto, o niente da scrivere).
 */
export async function completaIlNegozio(admin: SupabaseClient, id: string, a: Pick<NuovaAttivita, 'tipo_attivita' | 'dettaglio' | 'indirizzo' | 'citta'>, sito: string | null): Promise<boolean> {
  try {
    const p = await admin.from('preventivi_con_codice').select('stato').eq('seller_id', id).maybeSingle();
    if (p.error || (p.data as { stato?: string | null } | null)?.stato !== 'aperto') return false;
    const letto = await admin.from('profiles').select('business_type, business_type_detail, store_address, store_customization').eq('id', id).maybeSingle();
    if (letto.error || !letto.data) return false;
    const ora = letto.data as { business_type?: string | null; business_type_detail?: string | null; store_address?: string | null; store_customization?: { socials?: Record<string, unknown> } & Record<string, unknown> | null };
    const valori: Record<string, unknown> = {};
    if (a.tipo_attivita && (!ora.business_type || ora.business_type === 'negozio') && a.tipo_attivita !== ora.business_type) valori.business_type = a.tipo_attivita;
    const dettaglio = accorciaDettaglio(a.dettaglio);
    if (dettaglio && !ora.business_type_detail) valori.business_type_detail = dettaglio;
    if (indirizzoCerto(a.indirizzo) && !indirizzoCerto(ora.store_address)) {
      const via = a.indirizzo!.trim();
      valori.store_address = a.citta && !via.toLowerCase().includes(a.citta.toLowerCase()) ? `${via}, ${a.citta}` : via;
    }
    const pubblico = indirizzoWebPubblico(sito ?? undefined);
    const vetrina = ora.store_customization ?? {};
    if (pubblico && !vetrina.socials?.website) valori.store_customization = { ...vetrina, socials: { ...(vetrina.socials ?? {}), website: pubblico } };
    if (!Object.keys(valori).length) return true;
    // R04-004 — Nessuna riga toccata non è «completato»: `count` 0 dà falso.
    const scritto = await admin.from('profiles').update(valori, { count: 'exact' }).eq('id', id);
    if (scritto.error) logger.warn('[dopo-il-si] negozio non completato', { id, message: scritto.error.message });
    return !scritto.error && scritto.count !== 0;
  } catch (e) {
    logger.warn('[dopo-il-si] negozio non completato', { id, errore: String(e) });
    return false;
  }
}

export type DopoIlSi = {
  admin: SupabaseClient;
  lavoro: string;
  idAttivita: string;
  /** L'attività come è nata al «Sì». */
  attivita: NuovaAttivita;
  /** La scheda usata al «Sì»: la prima, o quella unita col lavoro dell'AD. */
  scheda: Scheda;
  /** L'AD stava ancora lavorando al «Sì». */
  inCorso: boolean;
  /** Il lavoro dell'AD già pronto al «Sì», o `null`. */
  ad: RispostaPulita | null;
  sitoConfermato?: string;
  /** Il flusso 16 e l'analisi del sito, coi dati finali. */
  avvia: (a: NuovaAttivita, sito: string | null, scheda: Scheda) => Promise<void>;
};

/** Tutto quello che il «Sì» lascia per dopo. Non lancia mai: un guasto qui non tocca l'attività già nata. */
export async function completaDopoIlSi(o: DopoIlSi, strumenti: { aspetta?: typeof aspettaLAd; conferma?: typeof confermaQuelloCheHaTrovatoLAd } = {}): Promise<void> {
  let scheda = o.scheda;
  let ad = o.ad;
  let finale: NuovaAttivita = o.attivita;
  try {
    if (o.inCorso) {
      const r = await (strumenti.aspetta ?? aspettaLAd)(o.lavoro);
      if (r?.stato === 'pronta') ({ scheda, ad } = schedaConLAd(normalizza(r.prima) ?? scheda, r.risultato, r.avvisi ?? []));
    }
    if (ad) {
      scheda = await (strumenti.conferma ?? confermaQuelloCheHaTrovatoLAd)(scheda, { sitoUrl: ad.sito?.url ?? null, pagine: ad.pagine ?? null });
      scheda = conSitoConfermato(scheda, o.sitoConfermato);
      const piena = attivitaDallaScheda(scheda);
      if (piena) {
        // Il nome e la città restano quelli del «Sì»: sono quelli con cui il negozio è riconosciuto.
        finale = {
          ...o.attivita,
          ...(piena.tipo_attivita ? { tipo_attivita: piena.tipo_attivita } : {}),
          ...(piena.dettaglio ? { dettaglio: piena.dettaglio } : {}),
          ...(!indirizzoCerto(o.attivita.indirizzo) && indirizzoCerto(piena.indirizzo) ? { indirizzo: piena.indirizzo } : {}),
          ...(!o.attivita.sito && piena.sito ? { sito: piena.sito } : {}),
        };
        await completaIlNegozio(o.admin, o.idAttivita, finale, finale.sito ?? null);
      }
    }
  } catch (e) {
    logger.warn('[dopo-il-si] completamento non riuscito: il flusso 16 parte coi dati del «Sì»', { id: o.idAttivita, errore: String(e) });
  }
  try {
    await o.avvia(finale, finale.sito ?? null, scheda);
  } catch (e) {
    logger.warn('[dopo-il-si] flusso 16 non partito', { id: o.idAttivita, errore: String(e) });
  }
}
