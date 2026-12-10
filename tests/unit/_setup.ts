/**
 * 8/9/2026 — QUELLO CHE SEMBRAVA UN PROBLEMA DI ORDINE ERA LA RETE.
 *
 * Cinque prove della cassa sono diventate rosse su un computer di GitHub e verdi su un
 * altro, sullo stesso identico commit. Non era l'ordine dei file: era che
 * `lib/geocodifica.ts` chiama davvero `nominatim.openstreetmap.org`, e nessuna di quelle
 * prove lo mockava. Dove la rete rispondeva, l'indirizzo del cliente finiva a Palermo
 * mentre il negozio finto stava a Milano, la rotta diceva «fuori zona» e rispondeva 400.
 * Dove la rete non rispondeva, le coordinate restavano vuote e la rotta rispondeva 200.
 *
 * Cioè: il verdetto della prova lo decideva un servizio di altri, e il momento in cui
 * girava. Riprodotto facendo rispondere quella chiamata con coordinate lontane: gli
 * stessi cinque rossi, con lo stesso messaggio della corsa vera.
 *
 * Qui si chiude alla radice, per tutte le prove insieme e non una per una.
 */
import { afterEach, beforeEach, vi } from 'vitest';

/**
 * 25/11/2026 — next/font/local fuori da Next non parte: lo trasforma il compilatore di Next, e qui
 * l'import vero non ha una funzione da chiamare. Il titolo della home precarica il suo carattere
 * (components/home-sections/carattere-del-titolo.ts), quindi ogni prova che disegna la home lo
 * incontrerebbe. Una prova che vuole un finto suo lo dichiara e vince su questo.
 */
vi.mock('next/font/local', () => ({
  default: (o: { variable?: string } = {}) => ({ className: '', variable: o?.variable ?? '', style: { fontFamily: 'carattere-finto' } }),
}));

/**
 * ① LA RETE NON SI TOCCA.
 *
 * Non la si finge silenziosamente: si FERMA, con un messaggio che dice cosa fare. Una
 * prova che va in rete non è una prova unitaria, e un finto silenzioso avrebbe lasciato
 * credere di aver provato una cosa che non è stata provata.
 */
const reteVietata = (async (input: unknown) => {
  const dove = String(typeof input === 'object' && input !== null && 'url' in input ? (input as { url: unknown }).url : input).slice(0, 120);
  throw new Error(
    `Prova unitaria che va in rete: ${dove}\n` +
      `Non si fa: il verdetto dipenderebbe da un servizio di altri e dal momento in cui gira.\n` +
      `Mocka il modulo che chiama (per esempio vi.mock('@/lib/geocodifica')), non la rete.`,
  );
}) as unknown as typeof fetch;

/**
 * Il divieto si installa UNA VOLTA, quando questo file viene caricato — cioè all'inizio di
 * ogni file di prova. Non si tocca `fetch` a ogni prova, e la ragione l'ho imparata
 * sbagliando: il primo tentativo lo riassegnava in `beforeEach`, e cancellava gli stub
 * legittimi che quattro file installano con `vi.stubGlobal` a inizio file (il captcha, il
 * copilot, il dettato). Nove prove sane diventate rosse per colpa del guardiano.
 *
 * Installandolo qui e basta: chi ha bisogno di una risposta finta se la mette e vince,
 * chi non fa niente trova la porta chiusa. E siccome questo file gira per OGNI file di
 * prova, quello che un file lascia su `globalThis` non arriva al file dopo.
 */
/**
 * 10/12/2026 — LA SOLA ECCEZIONE: UN SERVER ACCESO DALLA PROVA STESSA, SU 127.0.0.1.
 *
 * Il collaudo del pulsante «Genera il mio sito» chiedeva di provare cosa succede quando n8n risponde DOPO il tempo
 * massimo: lo si prova solo con una `fetch` vera e un server vero, perché il tempo scaduto e la connessione rifiutata
 * sono errori della `fetch` vera, che un finto copierebbe a memoria. Un server acceso dalla prova sulla sua macchina
 * non è «un servizio di altri»: risponde sempre uguale. La `fetch` vera resta da parte qui, e chi la vuole la prende
 * con `vi.stubGlobal('fetch', globalThis.__RETE_LOCALE__)`: rifiuta ogni indirizzo che non sia 127.0.0.1, e i rimandi.
 * Quarto giro (10/12): passa anche un nome che finisce in `.invalid`. Per regola (RFC 6761) quel nome non esiste mai:
 * serve a provare «il nome di n8n non si trova» con la risoluzione vera, e nessuna richiesta parte davvero.
 * Prova: tests/unit/agenzia/il-sito-dal-pulsante-dal-vero.test.ts.
 */
const fetchVera = globalThis.fetch;
(globalThis as Record<string, unknown>).__RETE_LOCALE__ = (async (input: unknown, init?: RequestInit) => {
  const indirizzo = typeof input === 'object' && input !== null && 'url' in input ? String((input as { url: unknown }).url) : String(input);
  const host = new URL(indirizzo).hostname;
  if (host !== '127.0.0.1' && !host.endsWith('.invalid')) return reteVietata(input as never, init);
  // Niente rimandi: un 3xx dal server della prova verso un altro indirizzo uscirebbe dalla macchina (ricollaudo 10/12).
  return fetchVera(input as never, { ...init, redirect: 'error' });
}) as typeof fetch;

globalThis.fetch = reteVietata;

/**
 * ② LE VARIABILI D'AMBIENTE TORNANO COME LE HO TROVATE.
 *
 * Quarantuno file di prova scrivono dentro `process.env` e almeno dieci non rimettono a
 * posto niente. `process.env` è di tutto il processo, non del file: quello che uno lascia
 * in giro lo trova il prossimo, e quale sia «il prossimo» cambia a ogni corsa. Qui la
 * pulizia si fa una volta per tutti, invece di ricordarsene in ogni file.
 */
let istantaneaEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  istantaneaEnv = { ...process.env };
});

afterEach(() => {
  for (const chiave of Object.keys(process.env)) {
    if (!(chiave in istantaneaEnv)) delete process.env[chiave];
  }
  for (const [chiave, valore] of Object.entries(istantaneaEnv)) {
    if (process.env[chiave] === valore) continue;
    if (valore === undefined) delete process.env[chiave];
    else process.env[chiave] = valore;
  }
});

/**
 * ③ I LAVORI A ORARIO, NELLE PROVE, SONO ACCESI.
 *
 * 31/10/2026 — In produzione il fermo è acceso per difetto (lib/cron/fermo-dei-lavori.ts):
 * senza `LAVORI_A_ORARIO=accesi` le rotte di `app/api/cron` rispondono «fermo» e non
 * lavorano. Le prove di quelle rotte raccontano cosa fa il lavoro QUANDO gira, quindi qui
 * partono accese. Chi prova il fermo la variabile se la toglie da sé — e la deve togliere:
 * è la prova `i-lavori-a-orario-si-fermano-finche-nicola-non-li-accende`.
 */
process.env.LAVORI_A_ORARIO = 'accesi';
// La cancellazione degli account ha un interruttore suo (stessa ragione, stessa eccezione).
process.env.CANCELLAZIONI_A_ORARIO = 'accese';
