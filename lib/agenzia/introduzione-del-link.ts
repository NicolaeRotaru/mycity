import { FASCE } from './preventivo';
import { cosaSceglieIlTitolare, type ScelteDelVenditore } from './scelte-del-venditore';

/**
 * 2/12/2026 — La frase sotto il titolo: dice quello che il titolare ha già scelto col venditore (e che qui non cambia),
 * e cosa resta da scegliere a lui.
 */
export function introduzione(v: ScelteDelVenditore): string {
  const puo = cosaSceglieIlTitolare(v);
  if (puo.senzaAbbonamento) {
    // 3/12 — Il «Solo MyCity» del venditore non si cambia più dal link (lib/agenzia/scelte-del-venditore.ts).
    return 'Con il nostro venditore hai scelto di entrare su MyCity gratis, senza abbonamento: lo trovi già segnato, e non si cambia. Poi conferma.';
  }
  if (v.fascia) {
    const mycity = v.mycity === true ? ' e di stare su MyCity' : v.mycity === false ? ', solo i servizi senza MyCity' : '';
    const servizi = puo.servizi ? ' Scegli i servizi di cui hai bisogno, poi conferma.' : ' Poi conferma.';
    return `Con il nostro venditore hai scelto il ${FASCE[v.fascia].nome}${mycity}: lo trovi già segnato, e non si cambia.${servizi}`;
  }
  return 'Tocca l’abbonamento che preferisci e confermalo.';
}
