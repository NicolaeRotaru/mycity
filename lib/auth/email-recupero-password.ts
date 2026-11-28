/**
 * 28/11/2026 (R08-001, onda 3) — L'EMAIL COL LINK PER LA NUOVA PASSWORD, SPEDITA DA NOI.
 *
 * Il link porta a /auth/confirm col `token_hash` del recupero: la verifica la fa il server
 * (`verifyOtp`), quindi il link si apre da qualunque dispositivo. Vedi
 * lib/auth/chiedi-link-di-recupero.ts per il perché.
 *
 * Il link vale una volta sola e scade come quello di Supabase (la durata la decide Supabase).
 * Stessi colori delle altre email del sito (lib/email/templates.ts).
 */
import { escapeHtml } from '@/lib/html-escape';
import { PAGINA_NUOVA_PASSWORD } from '@/lib/auth/link-email';

const COLORI = {
  marchio: '#A03B25', // primary-700, come i pulsanti delle altre email
  sfondo: '#FBF7F0', // cream-100
  foglio: '#FFFFFF',
  testo: '#2C2A28', // ink-800
  titolo: '#1C1A18', // ink-900
  tenue: '#57534E', // ink-500
  piede: '#F5EDD9', // cream-200
} as const;

const CARATTERE = "Inter,-apple-system,'Segoe UI',Roboto,sans-serif";

/** Il link dell'email: /auth/confirm col `token_hash`, tipo recovery, verso la pagina della nuova password. */
export function linkDiRecupero(base: string, tokenHash: string): string {
  const casa = base.replace(/\/+$/, '');
  const parametri = new URLSearchParams({ token_hash: tokenHash, type: 'recovery', next: PAGINA_NUOVA_PASSWORD });
  return `${casa}/auth/confirm?${parametri.toString()}`;
}

export function emailRecuperoPassword(link: string): { subject: string; html: string; text: string } {
  const href = escapeHtml(link);
  const html = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Scegli la nuova password</title>
</head>
<body style="margin:0;background:${COLORI.sfondo};font-family:${CARATTERE};color:${COLORI.testo}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORI.sfondo};padding:24px 0">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${COLORI.foglio};border-radius:12px;overflow:hidden">
      <tr><td style="padding:24px 32px;background:${COLORI.marchio};color:${COLORI.foglio}">
        <div style="font-size:20px;font-weight:700">MyCity</div>
      </td></tr>
      <tr><td style="padding:32px">
        <h1 style="margin:0 0 16px;font-size:22px;font-weight:700;color:${COLORI.titolo}">Scegli la nuova password</h1>
        <p style="margin:0 0 12px;line-height:1.6">Qualcuno, speriamo tu, ha chiesto di cambiare la password del tuo account MyCity.</p>
        <p style="margin:0 0 12px;line-height:1.6">Il pulsante funziona da qualunque dispositivo, anche dal telefono, e vale una volta sola.</p>
        <p style="margin:24px 0"><a href="${href}" style="display:inline-block;background:${COLORI.marchio};color:${COLORI.foglio};text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600">Scegli la nuova password</a></p>
        <p style="margin:0 0 12px;line-height:1.6;font-size:13px;color:${COLORI.tenue}">Se il pulsante non si apre, copia questo indirizzo nel browser:<br><span style="word-break:break-all">${href}</span></p>
        <p style="margin:0;line-height:1.6;font-size:13px;color:${COLORI.tenue}">Se non sei stato tu, ignora questa email: la tua password resta quella di prima.</p>
      </td></tr>
      <tr><td style="padding:24px 32px;background:${COLORI.piede};color:${COLORI.tenue};font-size:12px;line-height:1.5">
        Hai ricevuto questa email perché è stato chiesto il cambio della password del tuo account MyCity.
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
  const text =
    'Qualcuno, speriamo tu, ha chiesto di cambiare la password del tuo account MyCity.\n\n' +
    `Scegli la nuova password da qui (funziona da qualunque dispositivo e vale una volta sola):\n${link}\n\n` +
    'Se non sei stato tu, ignora questa email: la tua password resta quella di prima.';
  return { subject: 'MyCity: scegli la nuova password', html, text };
}
