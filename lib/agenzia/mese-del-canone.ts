/**
 * A CHE MESE È UN ABBONAMENTO IN CONTANTI — 28/11/2026 (onda3 R04-006).
 *
 * In Admin → Preventivi col link la riga di un negozio sbloccato in contanti diceva solo «contanti da
 * ritirare al primo servizio», per sempre: né il canone salvato (che è il promemoria di quanto
 * incassare, migrazione 999), né da quando la pagina è sbloccata. Qui il conto dei mesi DALLO
 * SBLOCCO, a giorni di calendario di Piacenza: sbloccata il 27 novembre → 1° mese fino al 26
 * dicembre, 2° dal 27 dicembre. È un fatto (quanti mesi sono passati), non una scadenza di
 * pagamento: il ciclo di incasso e lo stato «incassato» sono scelte di Nicola, ancora aperte.
 *
 * 🟢 Pura: l'orologio arriva da fuori.
 */

const GIORNO_DI_PIACENZA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Rome',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function giornoDiPiacenza(quando: Date): [number, number, number] {
  const [a, m, g] = GIORNO_DI_PIACENZA.format(quando).split('-').map(Number);
  return [a, m, g];
}

/** Il mese dello sblocco in cui siamo (1 = il primo), o `null` se la data non si legge o è nel futuro. */
export function meseDelCanone(sbloccatoIl: string | Date, adesso: Date = new Date()): number | null {
  const inizio = new Date(sbloccatoIl);
  if (Number.isNaN(inizio.getTime()) || Number.isNaN(adesso.getTime())) return null;
  const [a1, m1, g1] = giornoDiPiacenza(inizio);
  const [a2, m2, g2] = giornoDiPiacenza(adesso);
  const mesi = (a2 - a1) * 12 + (m2 - m1) - (g2 < g1 ? 1 : 0);
  return mesi < 0 ? null : mesi + 1;
}
