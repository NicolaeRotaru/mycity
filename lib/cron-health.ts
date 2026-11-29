/**
 * Dead-man's switch dei cron (audit 🟠-25).
 *
 * Ogni cron registra un heartbeat (tabella cron_heartbeats, scritta in modo
 * trasparente da withCronAuth); il cron operational-alerts confronta i heartbeat
 * con le soglie qui sotto e segnala quelli che hanno SMESSO di girare (scheduler
 * fermo, deploy rotto, secret cambiato…). È il "ti accorgi alle 3 di notte".
 *
 * Limite noto: operational-alerts NON può vigilare su sé stesso (se muore, niente
 * gira).
 *
 * 30/8/2026 (R183) — QUI C'ERA SCRITTO CHE QUEL CASO ERA COPERTO, E NON LO ERA.
 *
 * La frase diceva: «Quel caso resta coperto dal monitor uptime esterno su
 * /api/health». Ma /api/health guardava soltanto il database e le variabili
 * d'ambiente: dei battiti non sapeva niente. Se il sorvegliante moriva, il
 * monitor esterno restava verde — e con lui smetteva di guardare tutto il
 * resto. Una copertura dichiarata e inesistente è peggio di nessuna copertura:
 * ci si smette di pensare.
 *
 * Adesso è vero: /api/health legge i battiti e li confronta con
 * `SOGLIE_VISTE_DA_FUORI`, che è questo elenco PIÙ il sorvegliante stesso.
 *
 * 31/8/2026 (R183, terzo giro) — ERA VERO SU UNA PORTA SOLA, E NON LA PIÙ
 * GUARDATA. Le porte di salute sono due: /api/health dice se il processo è
 * vivo, /api/health/ready se il sito è pronto a servire — ed è quest'ultima
 * che il monitor esterno interroga. Con tutti e dieci i lavori fermi da dieci
 * giorni /ready rispondeva 200 {"status":"ready"}: chi guardava la porta giusta
 * non vedeva niente. Adesso i battiti si leggono su tutte e due, con queste
 * stesse soglie e lo stesso `esitoBattiti`, e la prova che le tiene allineate è
 * tests/unit/la-porta-sei-pronto-dice-anche-se-i-lavori-periodici-sono-fermi.test.ts:
 * chiede il verdetto a tutte e due le rotte sugli stessi battiti e pretende che
 * sia identico.
 */

export type CronHeartbeat = { name: string; last_run_at: string | null };

/**
 * Massima staleness tollerata per cron (minuti) — qualche volta la cadenza
 * attesa, per non lampeggiare a ogni piccolo ritardo. NB: operational-alerts non
 * è in elenco (non può auto-vigilarsi).
 */
export const CRON_MAX_STALENESS_MIN: Record<string, number> = {
  'release-payouts': 120, // cadenza 15 min
  'send-emails': 120, // cadenza 10 min
  // R28-004 — Il giro legge solo le notifiche dell'ultima ora (send-push: `sinceIso`): a 120 l'allarme arrivava
  // quando le più vecchie erano già perse. 45 minuti: nove giri saltati, meno della finestra.
  'send-push': 45, // cadenza 5 min, finestra di lettura 60 min
  'expire-checkouts': 180, // cadenza 30 min
  'expire-stale-orders': 180, // cadenza 30 min
  'abandoned-carts': 180, // cadenza 1 h
  'process-deletions': 1560, // cadenza 1×/giorno → 26 h
  // #242 — Mancava: era l'unico lavoro sorvegliabile lasciato fuori
  // dall'elenco. Se si fermava, gli avvisi sui prezzi dei concorrenti
  // smettevano di arrivare e nessuno se ne accorgeva.
  'external-price-alerts': 180, // cadenza 1 h
  // Radiografia 27/8/2026 (R182) — Era rimasta fuori la quadratura della cassa
  // contanti: il controllo che i soldi incassati in mano dai fattorini tornino
  // davvero. Poteva essere ferma da settimane senza che nessuno lo sapesse,
  // perche' un lavoro non sorvegliato e uno sorvegliato che va bene fanno lo
  // stesso identico silenzio. Adesso il buco non si puo' piu' riaprire da solo:
  // lo tiene chiuso tests/unit/ogni-lavoro-periodico-e-sorvegliato.test.ts, che
  // legge le cartelle vere di app/api/cron/ e pretende una soglia per ognuna.
  'riquadra-casse': 1560, // cadenza 1×/giorno → 26 h
  // 29/11/2026 — Il giro dei 6 mesi dell'archivio: fermo, i dati dei titolari restano oltre i 6 mesi promessi.
  'archivio-sei-mesi': 1560, // cadenza 1×/giorno → 26 h
  // 30/10/2026 — Il secondo freno della veloce (carta #220) era nato senza soglia: se si fermava, i
  // clienti della veloce aspettavano tre ore pagando l'euro in più, e il semaforo restava verde. La
  // sua regola vale 10 minuti, quindi la soglia è stretta apposta: sei giri saltati, non le due ore
  // degli altri lavori da cinque minuti.
  'veloce-non-confermata': 30, // cadenza 5 min
  // 29/11/2026 — I siti dei clienti: raccoglie quello che l'AD ha finito e dà l'indirizzo nome.vercel.app. Sei giri
  // saltati: un sito finito resterebbe un'ora senza andare online.
  'siti-dei-clienti': 60, // cadenza 10 min
};

/**
 * #242 — Un lavoro che non ha MAI battuto un colpo veniva ignorato per sempre.
 * La ragione era buona (non riempire di avvisi prima che lo scheduler sia
 * configurato) ma la conseguenza no: un lavoro configurato male alla nascita
 * restava invisibile per sempre, e sembrava sano. Dopo questa finestra, «mai
 * partito» diventa un problema da segnalare.
 */
export const FINESTRA_PRIMA_ACCENSIONE_MIN = 24 * 60;

export type StaleCron = { name: string; staleMin: number; thresholdMin: number };

/**
 * Cron monitorati il cui ultimo heartbeat supera la soglia. Un cron senza alcun
 * heartbeat si segnala solo se si sa da quando esiste il sistema
 * (`installatoDaMs`) ed e' passata la finestra di prima accensione
 * (FINESTRA_PRIMA_ACCENSIONE_MIN, #242): prima e' rumore, dopo e' un lavoro mai
 * partito. Senza `installatoDaMs` resta ignorato. Le migrazioni 095 e 250 li
 * seminano con last_run_at=now().
 */
export function staleCrons(
  heartbeats: CronHeartbeat[],
  nowMs: number,
  thresholds: Record<string, number> = CRON_MAX_STALENESS_MIN,
  /** Da quando esiste il sistema: serve a distinguere «mai partito» da «appena installato». */
  installatoDaMs?: number,
): StaleCron[] {
  const last = new Map(heartbeats.map((h) => [h.name, h.last_run_at]));
  const out: StaleCron[] = [];
  for (const [name, thresholdMin] of Object.entries(thresholds)) {
    const ts = last.get(name);
    if (!ts) {
      // #242 — Mai partito. Si segnala solo se e' passata la finestra di prima
      // accensione: prima e' rumore, dopo e' un lavoro che non ha mai girato.
      const daQuanto = installatoDaMs != null ? Math.floor((nowMs - installatoDaMs) / 60_000) : 0;
      if (daQuanto > FINESTRA_PRIMA_ACCENSIONE_MIN) {
        out.push({ name, staleMin: daQuanto, thresholdMin: FINESTRA_PRIMA_ACCENSIONE_MIN });
      }
      continue;
    }
    const staleMin = Math.floor((nowMs - new Date(ts).getTime()) / 60_000);
    if (staleMin > thresholdMin) out.push({ name, staleMin, thresholdMin });
  }
  return out;
}

/**
 * 30/8/2026 (R183) — LA SOGLIA DEL SORVEGLIANTE, PER CHI LO GUARDA DA FUORI.
 *
 * `operational-alerts` gira ogni 5 minuti (vercel.json; era ogni 15 fino a
 * R29-002). Non compare in
 * `CRON_MAX_STALENESS_MIN` perché lì l'elenco lo legge lui stesso, e un morto
 * non si segnala da solo. Dalle porte di salute invece si vede, e sono l'unico
 * posto da cui si può vedere.
 *
 * 31/8/2026 (R183, secondo giro) — «SI VEDE DA /api/health» ERA VERO SOLO PER
 * CHI AVEVA IL SEGRETO. Il controllo veniva calcolato dentro `if (autorizzato)`
 * e in produzione l'unico che chiama davvero quella rotta — il monitor esterno
 * — non manda nessuna intestazione: leggeva 200 e «ok» con tutti i lavori
 * fermi. Adesso i battiti si guardano sempre e il risultato esce anche senza
 * segreto: se qualcuno lo rimette dietro l'autorizzazione, questa frase torna a
 * essere una copertura dichiarata e inesistente.
 *
 * Vale per tutte e due le porte: su /api/health/ready la stessa cosa era ancora
 * da fare, ed è la porta che il monitor guarda davvero (31/8/2026, terzo giro).
 *
 * R07-006 — La soglia era 120 minuti: otto giri saltati quando il sorvegliante
 * girava ogni 15 minuti. A 5 minuti gli stessi 120 erano 24 giri, e un
 * sorvegliante morto si vedeva da fuori dopo due ore, mentre l'allarme
 * dell'ordine non accettato promette 5-10 minuti. Adesso sono di nuovo otto
 * giri saltati: 8 × 5 = 40 minuti.
 */
export const SOGLIA_SORVEGLIANTE_MIN = 40;

/** L'elenco completo: i lavori sorvegliati PIÙ il sorvegliante. */
export const SOGLIE_VISTE_DA_FUORI: Record<string, number> = {
  ...CRON_MAX_STALENESS_MIN,
  'operational-alerts': SOGLIA_SORVEGLIANTE_MIN,
};

/**
 * I lavori fermi, a partire dai battiti grezzi.
 *
 * Sta qui e non nei due chiamanti perché la parte delicata è il secondo
 * argomento di `staleCrons`: «da quando esiste il sistema» distingue un lavoro
 * MORTO da uno appena installato, e senza quel valore il ramo «mai partito»
 * calcola zero minuti e non segnala mai niente — il caso peggiore che ci sia.
 * La data d'installazione è il battito più vecchio che esiste.
 */
export function lavoriFermi(
  battiti: CronHeartbeat[],
  nowMs: number,
  soglie: Record<string, number> = CRON_MAX_STALENESS_MIN,
): StaleCron[] {
  const quando = battiti
    // R06-006 (onda 3) — Le righe del giro riuscito non dicono da quando esiste il sistema.
    .filter((h) => !eRigaDelGiroRiuscito(h.name))
    .map((h) => (h.last_run_at ? new Date(h.last_run_at).getTime() : NaN))
    .filter((t) => Number.isFinite(t));
  const installatoDaMs = quando.length > 0 ? Math.min(...quando) : undefined;
  return staleCrons(battiti, nowMs, soglie, installatoDaMs);
}

/**
 * 28/11/2026 (onda 3, R06-006) — IL LAVORO CHE PASSA MA NON RIESCE.
 *
 * Il battito (`last_run_at`) si scrive anche quando il lavoro risponde con un errore (8/9/2026,
 * lib/api/middleware.ts: un lavoro che fallisce non e' un lavoro fermo). Ma cosi' un lavoro che
 * fallisce a ogni giro restava «vivo» per sempre: `riquadra-casse` che risponde 500 ogni notte, i
 * bonifici dei fattorini sui contanti fermi perche' `release-payouts` risponde 503, e con Sentry
 * spento la riga d'errore finiva solo nei log di Vercel.
 *
 * Il giro riuscito (risposta sotto 400) scrive anche la riga `<lavoro>:riuscito` nella stessa tabella;
 * su un giro in errore quella riga nasce solo se manca (e' l'inizio dell'osservazione). Un lavoro e'
 * «in errore» quando il battito e' recente (non e' fermo: per quello c'e' `lavoriFermi`) e l'ultimo
 * giro riuscito e' piu' vecchio della sua soglia: per `release-payouts` due ore di errori, per un
 * lavoro di una volta al giorno due notti. Senza la riga del riuscito non si dice niente.
 */
export const SUFFISSO_GIRO_RIUSCITO = ':riuscito';

export function nomeDelGiroRiuscito(lavoro: string): string {
  return `${lavoro}${SUFFISSO_GIRO_RIUSCITO}`;
}

export function eRigaDelGiroRiuscito(nome: string | null | undefined): boolean {
  return typeof nome === 'string' && nome.endsWith(SUFFISSO_GIRO_RIUSCITO);
}

export type LavoroInErrore = { name: string; senzaRiuscireMin: number; thresholdMin: number };

export function lavoriInErrore(
  battiti: CronHeartbeat[],
  nowMs: number,
  soglie: Record<string, number> = CRON_MAX_STALENESS_MIN,
): LavoroInErrore[] {
  const ultimo = new Map(battiti.map((h) => [h.name, h.last_run_at ? new Date(h.last_run_at).getTime() : NaN]));
  const out: LavoroInErrore[] = [];
  for (const [name, thresholdMin] of Object.entries(soglie)) {
    const passato = ultimo.get(name);
    const riuscito = ultimo.get(nomeDelGiroRiuscito(name));
    if (passato === undefined || riuscito === undefined || !Number.isFinite(passato) || !Number.isFinite(riuscito)) continue;
    // Fermo: lo dice `lavoriFermi`, non due allarmi per la stessa cosa.
    if ((nowMs - passato) / 60_000 > thresholdMin) continue;
    if (riuscito >= passato) continue;
    const senzaRiuscireMin = Math.floor((nowMs - riuscito) / 60_000);
    if (senzaRiuscireMin > thresholdMin) out.push({ name, senzaRiuscireMin, thresholdMin });
  }
  return out;
}

/** Il conto di cosa questa lettura ha davvero potuto guardare. */
type CensimentoBattiti = {
  /** Quanti lavori si dovrebbero sorvegliare. */
  attesi: number;
  /** Di quanti si è letto un battito vero (data valida). */
  esaminati: number;
  /** Quelli che un battito ce l'hanno, ma vecchio oltre la loro soglia. */
  fermi: StaleCron[];
  /** Quelli di cui non esiste nessun battito leggibile: non sani, NON VISTI. */
  maiVisti: string[];
};

/**
 * 31/8/2026 (R183, secondo giro) — UN CONTROLLO CHE NON HA GUARDATO NIENTE
 * NON PUÒ USCIRE VERDE.
 *
 * `lavoriFermi` risponde a una domanda sola: «di quelli che ho visto, quali
 * sono indietro?». Con la tabella dei battiti vuota, o con tutte le date a
 * NULL, la risposta è «nessuno» — ed è formalmente giusta, ma chi la legge
 * capisce «va tutto bene» mentre la verità è «non ho guardato niente». Succede
 * da solo a ogni ambiente nuovo e dopo ogni ripristino del database, cioè
 * proprio quando i lavori periodici hanno più probabilità di non essere partiti.
 *
 * Peggio: da fuori un verde su zero lavori e un verde su dieci erano
 * indistinguibili, perché il numero di lavori guardati non usciva da nessuna
 * parte. Questo conto esiste per farlo uscire.
 *
 * Un lavoro «mai visto» non è dichiarato fermo qui — quella resta la parola di
 * `staleCrons`, con la sua finestra di prima accensione, perché è quella che fa
 * partire le email — ma non può nemmeno passare per sano: chi non l'ha mai
 * visto battere non ha niente su cui basarsi per dirlo.
 */
function censimentoBattiti(
  battiti: CronHeartbeat[],
  nowMs: number,
  soglie: Record<string, number> = SOGLIE_VISTE_DA_FUORI,
): CensimentoBattiti {
  const ultimo = new Map(battiti.map((h) => [h.name, h.last_run_at]));
  const sorvegliati = Object.keys(soglie);
  // Una data che non si riesce a leggere vale come battito assente: contarla
  // fra gli esaminati sarebbe un altro modo di dire «guardato» senza aver visto.
  const maiVisti = sorvegliati.filter((nome) => {
    const ts = ultimo.get(nome);
    return !ts || !Number.isFinite(new Date(ts).getTime());
  });
  return {
    attesi: sorvegliati.length,
    esaminati: sorvegliati.length - maiVisti.length,
    fermi: lavoriFermi(battiti, nowMs, soglie),
    maiVisti,
  };
}

/**
 * 3/9/2026 (R183, quarto giro) — «NON HO POTUTO GUARDARE» NON E' «I LAVORI SONO
 * FERMI», E FINORA USCIVANO IDENTICI.
 *
 * Le porte di salute rispondevano `{ok: false}` in tutti e due i casi, con la
 * differenza nascosta dentro una frase in italiano. Chi legge e' un monitor —
 * che di frasi non capisce niente — oppure una persona alle tre di notte. E i
 * due casi vogliono due mestieri diversi:
 *
 *   fermi      → i lavori periodici hanno smesso: si guarda lo scheduler, il
 *                rilascio, il segreto dei cron. Si sveglia chi li fa ripartire.
 *   non_letti  → la sorveglianza e' cieca: permessi del database, chiave di
 *                servizio, tabella irraggiungibile. I lavori possono girare
 *                benissimo. Si sveglia chi rimette a posto l'accesso.
 *
 * Il 3/9 in produzione usciva `{ok:false, esaminati:0, attesi:10, error:
 * "battiti non leggibili"}` — cioe' il secondo caso — e la scheda che l'ha
 * raccolto ha letto «i cron sono fermi». Un cartello che si fa leggere al
 * contrario e' peggio di nessun cartello: manda a cercare nel posto sbagliato.
 *
 * `mai_visti` e' il terzo: la tabella si legge, ma di qualche lavoro non c'e'
 * nessun battito. Succede da solo a ogni ambiente nuovo e dopo ogni ripristino
 * del database.
 */
export type StatoBattiti = 'ok' | 'fermi' | 'mai_visti' | 'non_letti';

/** Quello che /api/health racconta dei battiti, a chiunque lo chieda. */
export type EsitoBattiti = {
  /** Vero solo se ha guardato tutti i lavori e nessuno era indietro. */
  ok: boolean;
  /**
   * Il perche' in UNA parola, che un monitor puo' leggere senza capire
   * l'italiano. Obbligatorio apposta: chi costruisce a mano un esito «non ho
   * potuto leggere» deve dirlo qui, non solo in fondo a una frase.
   */
  stato: StatoBattiti;
  /** Quanti lavori ha davvero guardato. */
  esaminati: number;
  /** Quanti ne doveva guardare. */
  attesi: number;
  /** Nomi e minuti di ritardo: si legge di notte, in fretta. */
  error?: string;
};

/**
 * L'esito da usare quando i battiti NON si sono potuti leggere.
 *
 * Sta qui, e non scritto a mano nelle rotte, perche' era scritto a mano in
 * cinque punti fra /api/health e /api/health/ready: cinque copie della stessa
 * riga, e bastava che una si dimenticasse un campo perche' le due porte
 * raccontassero due storie diverse sullo stesso guasto.
 *
 * `esaminati: 0` non e' un dettaglio: dice che il conto e' su zero lavori, cioe'
 * che qui non c'e' nessuna misura, solo l'assenza di una.
 */
export function battitiNonLetti(attesi: number, perche: string): EsitoBattiti {
  return { ok: false, stato: 'non_letti', esaminati: 0, attesi, error: perche };
}

/**
 * 31/8/2026 (R183, secondo giro) — IL VERDETTO STA QUI, NON NELLA ROTTA.
 *
 * Perché il caso più insidioso non è un lavoro fermo, è un elenco di soglie
 * vuoto: zero lavori attesi, zero esaminati, «tutti quelli che dovevo guardare
 * li ho guardati» → verde, su niente. Nella rotta quella riga non sarebbe
 * dimostrabile senza un finto database; qui si prova con una chiamata sola.
 */
export function esitoBattiti(
  battiti: CronHeartbeat[],
  nowMs: number,
  soglie: Record<string, number> = SOGLIE_VISTE_DA_FUORI,
): EsitoBattiti {
  const censimento = censimentoBattiti(battiti, nowMs, soglie);
  const lamentele = censimento.fermi.map(
    (c) => `${c.name} fermo da ${c.staleMin}min (soglia ${c.thresholdMin})`,
  );
  // Un lavoro già dichiarato fermo non si nomina due volte: la riga la legge una
  // persona di notte, e due elenchi che si sovrappongono la fanno contare male.
  const giaDetti = new Set(censimento.fermi.map((c) => c.name));
  const mutoli = censimento.maiVisti.filter((nome) => !giaDetti.has(nome));
  if (mutoli.length > 0) lamentele.push(`mai visti battere: ${mutoli.join(', ')}`);
  if (censimento.attesi === 0) lamentele.push('nessun lavoro da sorvegliare: l elenco delle soglie e vuoto');
  // L'ordine non e' alfabetico, e' di gravita': un lavoro che ha smesso di
  // battere e' un guasto in corso, uno che non ha mai battuto e' quasi sempre
  // una configurazione. Se ci fosse tutti e due, la parola giusta e' la prima.
  // Un elenco di soglie vuoto vale come «non ho guardato niente»: e' un verde su
  // zero, che e' il modo piu' silenzioso di sbagliare.
  const stato: StatoBattiti =
    censimento.attesi === 0 ? 'non_letti'
      : censimento.fermi.length > 0 ? 'fermi'
      : censimento.esaminati < censimento.attesi ? 'mai_visti'
      : 'ok';
  return {
    ok: stato === 'ok',
    stato,
    esaminati: censimento.esaminati,
    attesi: censimento.attesi,
    error: lamentele.length > 0 ? lamentele.join('; ') : undefined,
  };
}
