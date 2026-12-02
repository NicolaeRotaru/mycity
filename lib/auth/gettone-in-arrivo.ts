/**
 * IL GETTONE ANTI-ROBOT CHE ARRIVA DOPO IL TOCCO — 2/12/2026.
 *
 * Nicola, 2/12 14:52, dal telefono: «la prima volta che schiaccio Accedi mi dà "Completa il controllo
 * anti-bot", la seconda volta mi fa accedere». Nella foto, sotto l'avviso rosso, il riquadro di
 * Cloudflare diceva già «Operazione completata!».
 *
 * Il riquadro non era rotto: era in ritardo. Per dare il gettone ci mette qualche secondo (lo script si
 * scarica, la prova gira nel suo riquadro), e sul telefono anche di più. Chi trova email e password già
 * scritte dal browser preme «Accedi» prima. La pagina guardava il gettone in quell'istante, non lo
 * trovava e rispondeva con un errore; un attimo dopo il gettone arrivava, e il secondo tocco passava.
 *
 * Adesso chi preme prima del gettone ASPETTA, col pulsante che lo dice, e la richiesta parte da sola
 * appena il gettone arriva. Si smette di aspettare in tre casi, e solo allora si dice cosa fare:
 *  - il riquadro si rompe (non si carica, non risponde);
 *  - il riquadro chiede un tocco (la prova interattiva di Cloudflare): la persona deve toccarlo;
 *  - passano ATTESA_GETTONE_MS senza niente.
 *
 * Qui solo la logica, senza React: le prove la guidano a mano. La pagina dice quando il gettone arriva
 * (nel suo `onVerify`) e quando il riquadro si rompe (nel suo `onError`); il riquadro, se gliela si passa
 * con `inArrivo`, dice quando il gettone scade o riparte e quando la prova chiede un tocco.
 */

/** Quanto si aspetta il gettone dopo il tocco: Cloudflare di solito risponde in 1-5 secondi. */
export const ATTESA_GETTONE_MS = 15_000;

/** Perché si è smesso di aspettare: il riquadro si è rotto, oppure chiede un tocco. */
export type PercheSmesso = 'rotto' | 'tocco';

export type GettoneInArrivo = {
  /** Il riquadro ha dato un gettone: chi aspetta lo riceve subito. */
  arrivato: (gettone: string) => void;
  /** Il gettone non vale più (scaduto, speso, riquadro ripartito): il prossimo si aspetta. */
  tolto: () => void;
  /** Il riquadro si è rotto o chiede un tocco: chi aspetta smette subito, e chi arriva dopo non aspetta. */
  smetti: (perche?: PercheSmesso) => void;
  /** Vero se si è smesso perché il riquadro si è rotto: la pagina dice «ricarica», non «tocca il riquadro». */
  rotto: () => boolean;
  /**
   * La pagina si smonta (si cambia pagina durante l'attesa): chi aspetta riceve '' subito, il timer si
   * spegne, e `chiusa()` dice alla pagina di non mostrare niente. Collaudo del 2/12: senza, quindici
   * secondi dopo «Registrati» l'avviso dell'accesso compariva sulla pagina di iscrizione.
   */
  chiudi: () => void;
  /** Riapre dopo `chiudi()` (React in sviluppo monta, smonta e rimonta). */
  apri: () => void;
  chiusa: () => boolean;
  /** Il gettone: subito se c'è, altrimenti appena arriva; '' se non arriva entro `ms` o se si è smesso. */
  attendi: (ms?: number) => Promise<string>;
};

export function creaGettoneInArrivo(): GettoneInArrivo {
  let ultimo = '';
  let fermo: PercheSmesso | null = null;
  let chiusa = false;
  const attese = new Set<(gettone: string) => void>();
  const chiudiLeAttese = (gettone: string) => {
    const tutte = [...attese];
    attese.clear();
    for (const risolvi of tutte) risolvi(gettone);
  };
  return {
    arrivato(gettone) {
      if (!gettone) return;
      ultimo = gettone;
      fermo = null;
      chiudiLeAttese(gettone);
    },
    tolto() {
      ultimo = '';
      fermo = null;
    },
    smetti(perche = 'tocco') {
      fermo = perche;
      chiudiLeAttese('');
    },
    rotto() {
      return fermo === 'rotto';
    },
    chiudi() {
      chiusa = true;
      chiudiLeAttese('');
    },
    apri() {
      chiusa = false;
    },
    chiusa() {
      return chiusa;
    },
    attendi(ms = ATTESA_GETTONE_MS) {
      if (ultimo) return Promise.resolve(ultimo);
      if (fermo || chiusa) return Promise.resolve('');
      return new Promise<string>((risolvi) => {
        const quandoArriva = (gettone: string) => {
          clearTimeout(scadenza);
          risolvi(gettone);
        };
        const scadenza = setTimeout(() => {
          attese.delete(quandoArriva);
          risolvi('');
        }, ms);
        attese.add(quandoArriva);
      });
    },
  };
}
