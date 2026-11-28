/**
 * R10-006 — IL PREZZO È CAMBIATO SE È CAMBIATO DI UN CENTESIMO, CONTATO IN CENTESIMI.
 *
 * Carrello (app/cart/page.tsx) e cassa (app/checkout/page.tsx) dicevano «il prezzo è cambiato»
 * con `Math.abs(adesso - prima) >= 0.01` sugli euro coi decimali: da 1,12 € a 1,13 € la
 * differenza vale 0,00999…, e l'avviso non usciva. Un cambio vero di un centesimo si perdeva per
 * un euro su tre o quattro (1,12→1,13, 2,30→2,29, 9,99→10,00…).
 *
 * Qui i due prezzi si portano ai centesimi (come fa la cassa per il totale) e si confrontano
 * interi. Resta fuori quello che R16-012 voleva fuori: un prezzo salvato col mezzo centesimo
 * (1,035 € dalla vetrina di prima) contro 1,03 € di oggi non è un cambio da dire.
 */
export function prezzoCambiato(prima: number, adesso: number): boolean {
  if (!Number.isFinite(prima) || !Number.isFinite(adesso)) return false;
  return Math.round(prima * 100) !== Math.round(adesso * 100);
}
