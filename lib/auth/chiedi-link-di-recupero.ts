/**
 * 28/11/2026 (R08-001, onda 3) — IL LINK DELLA NUOVA PASSWORD SI APRE DA QUALUNQUE DISPOSITIVO.
 *
 * IL DIFETTO. «Password dimenticata?» chiamava `supabase.auth.resetPasswordForEmail` dal browser.
 * Il client del browser usa il flusso PKCE: Supabase manda un link `?code=…` che si scambia solo
 * col «code verifier» rimasto in un cookie del browser che ha fatto la richiesta. Chi chiede il link
 * dal computer e apre l'email dal telefono (o dal browser interno dell'app di posta) non riesce a
 * cambiare la password. La strada che funziona ovunque c'era già — /auth/confirm col `token_hash`,
 * verificato sul server con `verifyOtp` — ma la usava solo un modello email di Supabase che sta
 * fuori dal deposito e che da un mese nessuno ha cambiato.
 *
 * LA RIPARAZIONE. Il link lo prepara il nostro server (POST /api/auth/recupero-password): chiede a
 * Supabase il `token_hash` del recupero (`auth.admin.generateLink`) e lo spedisce con la nostra
 * posta, verso /auth/confirm. Quel link non dipende da nessun cookie: si apre da qualunque
 * dispositivo.
 *
 * IL RIPIEGO. Se la nostra posta non è pronta (chiave o mittente mancanti, anti-robot che sul
 * server non si può verificare, Supabase o Resend che non rispondono) la rotta lo dice col codice
 * `RECUPERO_DA_SUPABASE` PRIMA di spendere il gettone anti-robot, e qui si torna alla strada di
 * prima: il link di Supabase, che funziona solo nello stesso browser. In quel caso la pagina lo
 * dice alla persona, invece di tacere.
 */
import { apiErrorMessage } from '@/lib/errors';

/** La rotta che prepara e spedisce il link. */
export const PERCORSO_RICHIESTA_RECUPERO = '/api/auth/recupero-password';

/** Il codice con cui la rotta dice «per questa volta, chiedilo a Supabase». */
export const CODICE_RECUPERO_DA_SUPABASE = 'RECUPERO_DA_SUPABASE';

export type EsitoLinkDiRecupero =
  /** Il link è partito. `ovunque`: è il nostro (si apre da qualunque dispositivo) o quello di Supabase. */
  | { esito: 'inviato'; ovunque: boolean }
  /** La rotta ha detto di no per un motivo che la persona deve leggere (troppi tentativi, anti-robot…). */
  | { esito: 'rifiutato'; messaggio: string };

type ClientPerIlRecupero = {
  auth: {
    resetPasswordForEmail(
      email: string,
      opzioni?: { redirectTo?: string; captchaToken?: string },
    ): PromiseLike<{ error: unknown }>;
  };
};

type Chiedi = (indirizzo: string, init?: RequestInit) => Promise<Response>;

/**
 * La rotta chiede il ripiego, oppure non c'è o è caduta senza dire niente (nessun codice nostro):
 * si va da Supabase. Un errore col suo codice (anti-robot, troppi tentativi, posta giù dopo il
 * gettone già speso) si dice alla persona così com'è.
 */
function vaIlRipiego(stato: number, codice: unknown): boolean {
  if (codice === CODICE_RECUPERO_DA_SUPABASE) return true;
  if (typeof codice === 'string' && codice) return false;
  return stato === 404 || stato >= 500;
}

/**
 * Chiede il link per la nuova password. Prima la nostra rotta; se lei non può, Supabase.
 * Un errore di Supabase (sul ripiego) si lancia, come prima: le pagine lo traducono già.
 */
export async function chiediLinkDiRecupero(
  dati: { email: string; captchaToken?: string; origine?: string },
  dipendenze: { client: ClientPerIlRecupero; chiedi?: Chiedi },
): Promise<EsitoLinkDiRecupero> {
  const email = dati.email.trim();
  const chiedi: Chiedi | undefined = dipendenze.chiedi ?? (typeof fetch === 'function' ? fetch : undefined);
  if (chiedi) {
    let risposta: Response | null = null;
    try {
      risposta = await chiedi(PERCORSO_RICHIESTA_RECUPERO, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, captchaToken: dati.captchaToken || undefined }),
      });
    } catch {
      // Rete caduta prima della risposta: si prova l'altra strada.
      risposta = null;
    }
    if (risposta) {
      if (risposta.ok) return { esito: 'inviato', ovunque: true };
      const corpo: unknown = await risposta.json().catch(() => null);
      const codice = (corpo as { error?: { code?: unknown } } | null)?.error?.code;
      if (!vaIlRipiego(risposta.status, codice)) {
        return {
          esito: 'rifiutato',
          messaggio: apiErrorMessage(corpo, 'Non siamo riusciti a mandare il link. Riprova fra qualche minuto.'),
        };
      }
    }
  }
  const redirectTo = dati.origine ? `${dati.origine}/reset-password` : undefined;
  const { error } = await dipendenze.client.auth.resetPasswordForEmail(email, {
    redirectTo,
    captchaToken: dati.captchaToken || undefined,
  });
  if (error) throw error;
  return { esito: 'inviato', ovunque: false };
}

/** Le frasi dopo l'invio: il link di ripiego va aperto dove è stato chiesto, e lo si dice. */
export const LINK_INVIATO_OVUNQUE =
  'Ti abbiamo inviato un’email per reimpostare la password: il link si apre anche dal telefono.';
export const LINK_INVIATO_STESSO_BROWSER =
  'Ti abbiamo inviato un’email per reimpostare la password. Apri il link da questo dispositivo, con questo browser: da un altro non funziona.';
