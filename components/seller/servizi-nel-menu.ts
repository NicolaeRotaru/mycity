import { Globe, Share2, TrendingUp, Video, type LucideIcon } from 'lucide-react';
import { LISTINO, SERVIZI_AGENZIA, type ServizioAgenzia } from '@/lib/agenzia/preventivo';
import { PERCORSO_ABBONAMENTO, hrefServizio } from '@/lib/agenzia/indirizzi-servizi';
import { ETICHETTE_SERVIZI } from '@/lib/agenzia/servizi-scelti';

/**
 * LE VOCI DEL MENU «SERVIZI» — 23/11/2026, rifatte il 24/11/2026.
 *
 * Nicola (24/11): «togli sempre la voce preventivo… Di per sé il preventivo sono quelle tre voci:
 * foto e video, sito e social, gestione di social». Il gruppo «Servizi» ha una voce per ogni
 * servizio, nell'ordine del listino, e in fondo «Abbonamento», la pagina dove si sceglie e si
 * paga. Le voci dei servizi nascono da SERVIZI_AGENZIA: un servizio nuovo nel listino ha la sua
 * voce senza toccare il menu.
 *
 * 24/11/2026, sera — Nicola: «usa la tecnica di Claude: lo metti nelle impostazioni, però è sempre
 * visibile». «Abbonamento» esce dal gruppo: sta in fondo al menu, sotto il nome del negozio col
 * piano scritto («Piano Business»), e nel Profilo (components/seller/MenuAccount.tsx).
 */

const ICONE: Record<ServizioAgenzia, LucideIcon> = {
  foto_video: Video,
  sito_web: Globe,
  social: Share2,
  analisi: TrendingUp,
};

/** Le etichette corte del menu: il titolo intero del listino non ci sta nella barra. */
// 28/11/2026 01:25 — Nicola: «le voci sono: Foto e video, Gestione social e google, Gestione sitoweb, Analisi di
// mercato». Le etichette stanno in lib/agenzia/servizi-scelti.ts, perché le usa anche il server (l'ordine di SDG,
// l'avviso a Nicola) e la scelta dell'agente.
export { ETICHETTE_SERVIZI };

export { PERCORSO_ABBONAMENTO, hrefServizio };

export type VoceDelMenu = { href: string; icon: LucideIcon; label: string };

export const VOCI_SERVIZI: VoceDelMenu[] = SERVIZI_AGENZIA.map((id) => ({
  href: hrefServizio(id),
  icon: ICONE[id],
  label: ETICHETTE_SERVIZI[id],
}));

/**
 * 5/12/2026 — LE DUE ANALISI, UNA VOCE SOLA (Nicola, dal telefono: «le due voci analisi fossero una sola voce»).
 *
 * Nel menu del negozio approvato c'erano «Analisi di mercato» (questo gruppo) e «Analisi» (l'andamento delle
 * vendite, nel gruppo Crescita). Adesso c'è una voce sola, «Analisi», al posto di «Analisi di mercato»: porta
 * all'andamento, e in cima alle due pagine due schede passano dall'una all'altra
 * (components/seller/SchedeDellAnalisi.tsx). Il listino e le etichette di SDG non cambiano: l'ordine di
 * servizio e l'avviso a Nicola dicono ancora «Analisi di mercato».
 *
 * Il negozio in verifica tiene VOCI_SERVIZI: l'andamento non lo può aprire (lib/auth/decisione-portiere.ts).
 */
export const PERCORSO_ANDAMENTO = '/seller/analytics';
export const PERCORSO_ANALISI_DI_MERCATO = hrefServizio('analisi');

export const VOCE_ANALISI: VoceDelMenu = { href: PERCORSO_ANDAMENTO, icon: ICONE.analisi, label: 'Analisi' };

export const VOCI_SERVIZI_DEL_NEGOZIO_APPROVATO: VoceDelMenu[] = VOCI_SERVIZI.map((v) =>
  v.href === PERCORSO_ANALISI_DI_MERCATO ? VOCE_ANALISI : v,
);

/** La voce «Analisi» resta accesa anche nella scheda «Analisi di mercato». */
export const ancheAccesaSu = (href: string): string[] => (href === PERCORSO_ANDAMENTO ? [PERCORSO_ANALISI_DI_MERCATO] : []);

/** Il titolo intero del servizio, per la pagina. */
export const titoloServizio = (id: ServizioAgenzia) => LISTINO[id].titolo;
