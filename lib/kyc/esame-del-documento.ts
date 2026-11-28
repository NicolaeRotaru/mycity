/**
 * 28/11/2026 (R08-003, onda 3) — IL DOCUMENTO D'IDENTITÀ CAMBIATO DOPO L'APPROVAZIONE NON È «VERIFICATO».
 *
 * Nel profilo del fattorino il documento d'identità diceva «Verificato» per il solo fatto che
 * l'account era approvato. Un fattorino già approvato che carica un documento nuovo da «Documenti
 * e verifica» (fronte, retro o selfie) lo vedeva subito «Verificato», anche se nessuno l'aveva
 * guardato: l'approvazione era stata data al documento di prima.
 *
 * L'ora del caricamento sta nel percorso del file: la rotta lo scrive come
 * `{utente}/{tipo}-{Date.now()}.{estensione}` (app/api/kyc/upload-document/route.ts). L'ora
 * dell'approvazione sta in `approved_at`, che approvazione e riattivazione riscrivono
 * (app/api/admin/users/[id]/moderate/route.ts). Un documento caricato DOPO l'approvazione non è
 * stato esaminato: «Caricato · In attesa di verifica».
 *
 * Volutamente NON si guarda `kyc_provider_status` né l'ora di un controllo: «Salva e avvia
 * verifica» ripremuto senza cambiare documento fa ripartire il controllo, e con quello il documento
 * già approvato diventava «In attesa» per sempre (collaudo K03 del 24/11). Qui conta solo se il file
 * è cambiato. Un percorso senza l'ora (formati vecchi) o un profilo senza `approved_at` tengono la
 * lettura di prima.
 */

/** L'ora (millisecondi) scritta nel percorso di un documento d'identità, o `null` se non c'è. */
const ORA_NEL_PERCORSO = /(?:^|\/)(?:id_front|id_back|selfie)-(\d{13})\.[A-Za-z0-9]+(?:[?#]|$)/;

export function oraDelCaricamento(valore: string | null | undefined): number | null {
  if (typeof valore !== 'string' || !valore) return null;
  const m = ORA_NEL_PERCORSO.exec(valore);
  return m ? Number(m[1]) : null;
}

/**
 * Vero se almeno uno dei documenti d'identità (fronte, retro, selfie) è stato caricato dopo
 * l'ultima approvazione: quel file nessuno l'ha ancora esaminato.
 */
export function identitaCambiataDopoLApprovazione(
  documenti: ReadonlyArray<string | null | undefined>,
  approvatoIl: string | null | undefined,
): boolean {
  const approvato = typeof approvatoIl === 'string' ? Date.parse(approvatoIl) : Number.NaN;
  if (!Number.isFinite(approvato)) return false;
  return documenti.some((valore) => {
    const ora = oraDelCaricamento(valore);
    return ora !== null && ora > approvato;
  });
}
