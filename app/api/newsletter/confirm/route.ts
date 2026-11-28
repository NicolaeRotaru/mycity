import { NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase/server';
import { env } from '@/lib/env';
import { rateLimitAsync, getClientIp } from '@/lib/rate-limit';
import { NEWSLETTER_ACCESA } from '@/lib/funzioni-al-lancio';
import { escapeHtml } from '@/lib/html-escape';

export const runtime = 'nodejs';

/**
 * Conferma dell'iscrizione alla newsletter: il link che arriva per email.
 *
 * È il momento in cui l'iscrizione diventa attiva. Prima non esisteva: si
 * finiva in lista senza che nessuno avesse verificato di possedere la casella,
 * quindi si poteva iscrivere l'indirizzo di un altro.
 *
 * 28/11/2026 (onda 3, R02-007) — APRIRE IL LINK NON CONFERMA PIÙ: SERVE IL PULSANTE.
 *
 * La GET scriveva subito `active: true` e `confirmed_at`. I sistemi che aprono in anticipo i link
 * delle email (Outlook Safe Links, antivirus aziendali, anteprime) confermavano al posto della
 * persona: qualcuno iscrive ufficio@studio-piacenza.it, il filtro dello studio apre il link e il
 * registro mostra un consenso confermato che nessuno ha dato. Il doppio consenso serve proprio a
 * provare che il titolare della casella l'ha voluto. Come per la disiscrizione
 * (app/api/unsubscribe/route.ts): la GET mostra una pagina con un pulsante, solo la POST conferma.
 *
 * E con la newsletter spenta (`NEWSLETTER_ACCESA`, lib/funzioni-al-lancio.ts) la conferma non
 * scrive niente: i gettoni nati prima che fosse spenta confermavano un consenso per una lista che
 * non parte. La disiscrizione invece resta sempre viva.
 */

const GETTONE_MASSIMO = 200;

function gettoneDi(request: Request): string {
  return new URL(request.url).searchParams.get('token') ?? '';
}

function gettoneBenFormato(token: string): boolean {
  return token !== '' && token.length <= GETTONE_MASSIMO;
}

/**
 * L'indirizzo da cui è arrivata la richiesta: dopo la POST del pulsante la pagina dell'esito si apre
 * sullo stesso (la pagina qui sotto dichiara `form-action 'self'`, che blocca un rinvio verso un
 * altro indirizzo). Se la richiesta non ne porta uno leggibile, quello pubblico del sito.
 */
function stessoIndirizzo(request: Request): string {
  try {
    return new URL(request.url).origin;
  } catch {
    return env.appUrl();
  }
}

/** Una pagina piccola e autonoma: questa rotta non passa dal layout del sito. */
function pagina(titolo: string, corpo: string, stato: number): Response {
  const html =
    '<!doctype html><html lang="it"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow">' +
    `<title>${escapeHtml(titolo)} · MyCity</title>` +
    '<style>body{margin:0;background:#FBF7F0;color:#3C3835;font-family:system-ui,-apple-system,sans-serif;line-height:1.5}' +
    'main{max-width:32rem;margin:0 auto;padding:4rem 1rem}h1{font-size:1.5rem;margin:0 0 .75rem}' +
    'button{font:inherit;font-weight:600;border:0;border-radius:.5rem;padding:.75rem 1.25rem;background:#C0492C;color:#fff;cursor:pointer}' +
    'a{color:#A03B25}h1{color:#1C1A18}</style></head><body><main>' +
    `<h1>${escapeHtml(titolo)}</h1>${corpo}` +
    // Onda 3 (R14) — l'indirizzo pieno del sito: questa pagina non è React (niente next/link), e un
    // `href="/"` lo conta come link interno la regola di i-link-interni-non-ricaricano-il-sito.
    `<p><a href="${escapeHtml(env.appUrl().replace(/\/$/, ''))}/">Torna a MyCity</a></p></main></body></html>`;
  return new Response(html, {
    status: stato,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      // Il gettone sta nell'indirizzo: non deve uscire verso altri siti.
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

function paginaSpenta(stato: number): Response {
  return pagina(
    'La newsletter non è attiva',
    '<p>In questo momento la newsletter di MyCity è sospesa: questo link non ha confermato nessuna iscrizione e non ti scriviamo. Se la riattiviamo, ti chiederemo di nuovo di iscriverti.</p>',
    stato,
  );
}

/** Il link dell'email: mostra il pulsante, non scrive niente. */
export async function GET(request: Request) {
  if (!NEWSLETTER_ACCESA) return paginaSpenta(200);
  const token = gettoneDi(request);
  if (!gettoneBenFormato(token)) {
    return NextResponse.redirect(`${stessoIndirizzo(request)}/newsletter?esito=link-non-valido`);
  }
  const azione = `/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
  return pagina(
    'Confermi l’iscrizione alla newsletter?',
    '<p>Hai chiesto di ricevere le novità dei negozi di Piacenza a questo indirizzo email. Premi il pulsante per confermare: finché non lo premi non sei iscritto. Se non l’hai chiesto tu, chiudi questa pagina e non succede niente.</p>' +
      `<form method="post" action="${escapeHtml(azione)}"><button type="submit">Sì, conferma l’iscrizione</button></form>`,
    200,
  );
}

/** Il pulsante della pagina: qui l'iscrizione diventa attiva. */
export async function POST(request: Request) {
  if (!NEWSLETTER_ACCESA) return paginaSpenta(409);
  const base = stessoIndirizzo(request);
  // 303: dopo una POST il browser apre la pagina dell'esito con una GET.
  const vaiA = (esito: string) => NextResponse.redirect(`${base}/newsletter?esito=${esito}`, 303);

  // 27/8/2026 (R140) — PORTA PUBBLICA CHE SCRIVE SUL DATABASE. Ogni chiamata, anche con un gettone
  // inventato, faceva partire un UPDATE su `newsletter_subscribers`: un client solo poteva tenere
  // occupato il database con richieste anonime. Il conto è largo — si conferma una volta, al massimo
  // qualche volta se si ripreme il pulsante. Sopra soglia si manda alla pagina del link non valido:
  // chi abusa non costa una scrittura, e chi ha premuto davvero vede una pagina, non un errore.
  const freno = await rateLimitAsync({
    key: `newsletter-confirm:${getClientIp(request)}`,
    max: 30,
    windowMs: 10 * 60_000,
  });
  if (!freno.allowed) return vaiA('link-non-valido');

  const token = gettoneDi(request);
  if (!gettoneBenFormato(token)) return vaiA('link-non-valido');

  const admin = getAdminSupabase();
  // 17/11/2026 (R32-012) — Chi si era disiscritto e si iscrive di nuovo riparte da una riga con
  // `unsubscribed_at` scritto (la nuova richiesta non lo tocca: finché non conferma, la
  // disiscrizione vale). Qui, quando conferma, la data della disiscrizione va tolta: prima
  // restava, e la riga diceva insieme «attivo» e «disiscritto».
  // Una sola scrittura condizionata sul gettone: due pressioni insieme ne trovano una sola riga.
  const { data, error } = await admin
    .from('newsletter_subscribers')
    .update({ active: true, confirmed_at: new Date().toISOString(), confirm_token: null, unsubscribed_at: null })
    .eq('confirm_token', token)
    .select('id')
    .maybeSingle();

  if (error || !data) return vaiA('link-non-valido');
  return vaiA('confermata');
}
