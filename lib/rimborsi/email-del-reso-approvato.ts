import { escapeHtml } from '@/lib/html-escape';
import { env } from '@/lib/env';
import { vestiEmail } from '@/lib/email/templates';

/**
 * 28/11/2026 (onda 3, R14-016) — IL RESO APPROVATO SI DICE AL CLIENTE ANCHE PER EMAIL.
 *
 * L'approvazione di un reso arrivava al cliente solo come campanella («✓ Reso approvato»), che si vede
 * riaprendo il sito. Ma per il recesso è proprio l'approvazione a far partire i 14 giorni che il
 * cliente ha per rispedire (Cod. Cons. art. 57, `percheIlRecessoNonSiChiude`): passati quelli, il
 * negozio può chiudere il reso senza rimborso. Chi non riapriva il sito non sapeva nemmeno di dover
 * spedire. L'email dice cosa fare, dove riportare la merce e, sul recesso, fino a quando.
 */

const numero = (id: string) => `#${id.slice(0, 8)}`;
const p = (t: string) => `<p style="margin:0 0 12px;line-height:1.6">${escapeHtml(t)}</p>`;

/** «17 novembre 2026» da `AAAA-MM-GG` (un giorno del calendario, senza ore). */
export function giornoInParole(giorno: string): string {
  const [a, m, g] = giorno.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, g, 12)).toLocaleDateString('it-IT', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome',
  });
}

export function resoApprovatoAlClienteTemplate(a: {
  orderId: string;
  negozio: string | null;
  indirizzo: string | null;
  /** L'ultimo giorno per rispedire (`AAAA-MM-GG`): solo per il recesso. */
  ultimoGiorno: string | null;
  nota?: string | null;
}) {
  const link = `${env.appUrl().replace(/\/$/, '')}/orders/${a.orderId}`;
  const negozio = (a.negozio ?? '').trim() || 'Il negozio';
  const indirizzo = (a.indirizzo ?? '').trim();
  const nota = (a.nota ?? '').trim();
  const righe = [
    `${negozio} ha approvato la tua richiesta di reso per l'ordine ${numero(a.orderId)}.`,
    indirizzo
      ? `Adesso rispedisci o riporta la merce a ${negozio}, ${indirizzo}.`
      : `Adesso rispedisci o riporta la merce a ${negozio}: se non sai dove, rispondi a questa email e te lo diciamo.`,
    ...(a.ultimoGiorno
      ? [
          `Hai tempo fino al ${giornoInParole(a.ultimoGiorno)} compreso (14 giorni dall'approvazione, Codice del Consumo art. 57). ` +
            'Se entro quel giorno la merce non è partita, il negozio può chiudere il reso senza rimborso.',
        ]
      : []),
    'Quando la merce torna al negozio ti arriva il rimborso, e te lo diciamo con un\'altra email.',
    ...(nota ? [`La nota del negozio: «${nota}».`] : []),
  ];
  return {
    subject: `Reso approvato per l'ordine ${numero(a.orderId)}: cosa fare adesso`,
    html: vestiEmail(`Reso approvato per l'ordine ${numero(a.orderId)}: cosa fare adesso`, `${righe.map(p).join('')}<p style="margin:24px 0"><a href="${escapeHtml(link)}">Apri l'ordine</a></p>`),
    text: `${righe.join(' ')} ${link}`,
  };
}
