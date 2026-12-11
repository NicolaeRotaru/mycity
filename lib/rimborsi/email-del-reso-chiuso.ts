import { escapeHtml } from '@/lib/html-escape';
import { env } from '@/lib/env';
import { vestiEmail } from '@/lib/email/templates';

/**
 * 28/11/2026 (onda 3, R14-015) — IL RESO CHIUSO SENZA RIMBORSO SI DICE AL CLIENTE ANCHE PER EMAIL.
 *
 * «Chiudi senza rimborso» (`avanza`, stato CANCELED) mandava al cliente solo la campanella «✕ Reso
 * chiuso senza rimborso», mentre il rifiuto da `decide` arriva anche per email, col motivo. Con la
 * merce già tornata in negozio è la stessa cosa di un rifiuto: il cliente lo deve sapere, e deve
 * leggere perché.
 */

const numero = (id: string) => `#${id.slice(0, 8)}`;
const p = (t: string) => `<p style="margin:0 0 12px;line-height:1.6">${escapeHtml(t)}</p>`;

export function resoChiusoSenzaRimborsoAlClienteTemplate(a: {
  orderId: string;
  /** La merce era già tornata in negozio (RECEIVED). */
  merceTornata: boolean;
  nota?: string | null;
}) {
  const link = `${env.appUrl().replace(/\/$/, '')}/orders/${a.orderId}`;
  const nota = (a.nota ?? '').trim();
  const righe = [
    a.merceTornata
      ? `Il negozio ha chiuso senza rimborso il reso dell'ordine ${numero(a.orderId)}, con la merce già tornata in negozio.`
      : `Il negozio ha chiuso senza rimborso il reso dell'ordine ${numero(a.orderId)}.`,
    nota
      ? `Il motivo che ha scritto: «${nota}».`
      : 'Il negozio non ha scritto un motivo: se non ti è chiaro perché, rispondi a questa email o scrivi all\'assistenza.',
    'Se non sei d\'accordo, rispondi a questa email: guardiamo il caso con te e con il negozio.',
  ];
  return {
    subject: `Reso chiuso senza rimborso per l'ordine ${numero(a.orderId)}`,
    html: vestiEmail(`Reso chiuso senza rimborso per l'ordine ${numero(a.orderId)}`, `${righe.map(p).join('')}<p style="margin:24px 0"><a href="${escapeHtml(link)}">Apri l'ordine</a></p>`),
    text: `${righe.join(' ')} ${link}`,
  };
}
