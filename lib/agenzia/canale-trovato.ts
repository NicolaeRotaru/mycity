/**
 * Il canale social trovato dall'analisi si riconosce dal suo nome o dal dominio della pagina.
 *
 * Sta in un file suo (onda 3, R14-005): lo usano sia lib/agenzia/analisi-standard.ts sia
 * lib/agenzia/social-standard.ts, che si importano già in un verso solo.
 */
export const CANALE_TROVATO: Record<'Instagram' | 'Facebook' | 'Scheda Google', RegExp> = {
  Instagram: /instagram/i,
  Facebook: /facebook/i,
  'Scheda Google': /google|maps/i,
};

/** Il canale si riconosce dal suo nome o dal dominio della pagina, mai dal resto dell'indirizzo («instagram.com/mapsbakery»). */
export function canaleE(nome: keyof typeof CANALE_TROVATO, c: { canale: string; fonte: string | null }): boolean {
  let dominio = '';
  try {
    dominio = c.fonte ? new URL(c.fonte).hostname : '';
  } catch {
    dominio = '';
  }
  return CANALE_TROVATO[nome].test(c.canale) || CANALE_TROVATO[nome].test(dominio);
}
