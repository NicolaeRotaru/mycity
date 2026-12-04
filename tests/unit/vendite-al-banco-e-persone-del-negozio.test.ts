import { describe, it, expect } from 'vitest';
import { centesimiDalCampo, euroDaCentesimi, giornoScrivibile, scontriniDalCampo, TETTO_INCASSO_CENTS } from '@/lib/digitalizzazione/vendite-al-banco';
import { emailPulita, emailValida, messaggioErroreInvito, TETTO_INVITI } from '@/lib/digitalizzazione/persone-del-negozio';
import { doveSiLavora } from '@/lib/digitalizzazione/dove-si-lavora';
import { VOCI } from '@/lib/digitalizzazione/dodici-voci';

/**
 * 4/12/2026, notte — I CONTROLLI DELLE PAGINE NUOVE: VENDITE AL BANCO, PERSONE, DOVE SI LAVORA.
 *
 * Gli stessi limiti della migrazione 999zq (provata su un Postgres vero in
 * le-fondamenta-delle-undici-voci-nel-database.test.ts): quello che passa qui, entra là.
 */

describe('l’incasso al banco scritto nel campo', () => {
  it('euro interi, coi centesimi, coi punti delle migliaia', () => {
    expect(centesimiDalCampo('450')).toBe(45000);
    expect(centesimiDalCampo('450,50')).toBe(45050);
    expect(centesimiDalCampo('450,5')).toBe(45050);
    expect(centesimiDalCampo('450.50')).toBe(45050);
    expect(centesimiDalCampo('1.250')).toBe(125000);
    expect(centesimiDalCampo('1.250,75')).toBe(125075);
    expect(centesimiDalCampo(' 1 250 € ')).toBe(125000);
    expect(centesimiDalCampo('0')).toBe(0);
  });
  it('vuoto è «non scritto»; lettere, negativi, tre decimali e cifre enormi no', () => {
    expect(centesimiDalCampo('')).toBeNull();
    expect(centesimiDalCampo('quattrocento')).toBeUndefined();
    expect(centesimiDalCampo('-5')).toBeUndefined();
    expect(centesimiDalCampo('4,505')).toBeUndefined();
    expect(centesimiDalCampo(String(TETTO_INCASSO_CENTS))).toBeUndefined();
  });
  it('gli scontrini sono interi da 0 a 100.000', () => {
    expect(scontriniDalCampo('38')).toBe(38);
    expect(scontriniDalCampo('')).toBeNull();
    expect(scontriniDalCampo('3,5')).toBeUndefined();
    expect(scontriniDalCampo('100001')).toBeUndefined();
    expect(scontriniDalCampo('7.5'), 'non 75').toBeUndefined();
    expect(scontriniDalCampo('1.200')).toBe(1200);
  });
  it('il giorno va dal 2020 a oggi, e dev’essere un giorno vero', () => {
    expect(giornoScrivibile('2026-12-04', '2026-12-04')).toBe(true);
    expect(giornoScrivibile('2026-12-05', '2026-12-04')).toBe(false);
    expect(giornoScrivibile('2019-12-31', '2026-12-04')).toBe(false);
    expect(giornoScrivibile('2026-02-30', '2026-12-04')).toBe(false);
    expect(giornoScrivibile('04/12/2026', '2026-12-04')).toBe(false);
  });
  it('gli euro si leggono all’italiana', () => {
    expect(euroDaCentesimi(45050)).toMatch(/450,50/);
  });
});

describe('le persone del negozio', () => {
  it('l’email si salva come la vuole il database: minuscola e senza spazi', () => {
    expect(emailPulita('  Marta@Forno.IT ')).toBe('marta@forno.it');
    expect(emailValida('marta@forno.it')).toBe(true);
    for (const e of ['marta@', '@forno.it', 'marta forno@x.it', 'marta@forno']) expect(emailValida(e), e).toBe(false);
  });
  it('ogni rifiuto del database ha la sua frase per il titolare', () => {
    expect(messaggioErroreInvito({ code: '23505', message: 'duplicate key' })).toMatch(/già scritta/);
    expect(messaggioErroreInvito({ code: '42501', message: 'al massimo 20 inviti per negozio' })).toMatch(new RegExp(`${TETTO_INVITI} persone`));
    expect(messaggioErroreInvito({ code: '23514', message: 'check' })).toMatch(/non sembra scritta bene/);
    expect(messaggioErroreInvito({ code: '42501', message: 'new row violates row-level security policy' })).toMatch(/Solo il titolare/);
    expect(messaggioErroreInvito(null)).toMatch(/Riprova/);
  });
});

describe('dove si lavora ogni voce', () => {
  it('ogni voce che il negozio può muovere porta a una pagina del pannello', () => {
    for (const voce of VOCI) {
      const dove = doveSiLavora(voce, 'a_meta');
      expect(dove, voce).not.toBeNull();
      expect(dove!.href.startsWith('/seller/'), voce).toBe(true);
    }
  });
  it('una voce con l’abbonamento porta agli abbonamenti; la scheda dalla foto spenta da nessuna parte', () => {
    expect(doveSiLavora('sito', 'con_abbonamento')?.href).toBe('/seller/abbonamento');
    expect(doveSiLavora('scheda_dalla_foto', 'non_ancora')).toBeNull();
  });
  it('chi non ha ancora venduto va ai prodotti, non a scrivere l’incasso; l’abbonamento non è «il tuo» per chi non ce l’ha', () => {
    expect(doveSiLavora('vendite_privati', 'a_meta')?.href).toBe('/seller/products');
    expect(doveSiLavora('vendite_privati', 'dipende_da_te')?.href).toBe('/seller/numeri');
    expect(doveSiLavora('servizio_pagato', 'a_meta')?.testo).not.toMatch(/il tuo abbonamento/);
    // Chi l'incasso l'ha già scritto non riceve l'invito a scriverlo (terzo collaudo, 4/12 notte).
    expect(doveSiLavora('vendite_un_percento', 'a_meta')?.testo).not.toMatch(/Scrivi/);
  });
});
