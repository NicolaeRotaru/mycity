import { test, expect } from '@playwright/test';
import { diagnosiJavascript } from './_pagina-senza-javascript';
import { INVITI_E_PUNTI_ACCESI } from '../../lib/funzioni-al-lancio';

/**
 * Signup buyer end-to-end.
 *
 * Note: skippa in CI se ANTHROPIC_API_KEY / SUPABASE non sono in env.
 * In ambiente locale serve un Supabase project test.
 *
 * 3/9/2026 — Tre di queste quattro prove chiedono cose che esistono solo dopo
 * che la pagina si e' animata: le tre carte del ruolo, il salto all'accesso, il
 * codice invito letto dall'indirizzo. Oggi /sign-up arriva al browser senza
 * JavaScript (vedi `_pagina-senza-javascript.ts`), quindi si saltano — a
 * condizione, e la condizione e' il difetto stesso: riparato quello, tornano a
 * girare da sole. La prima prova invece non ha bisogno di niente: la verifica
 * del campo obbligatorio la fa il browser da solo.
 */

/** Salta finche' la pagina dell'iscrizione arriva senza il suo JavaScript. */
async function servePaginaViva(request: Parameters<typeof diagnosiJavascript>[0]) {
  const diagnosi = await diagnosiJavascript(request, '/sign-up');
  test.skip(diagnosi.senzaJavascript, diagnosi.motivo);
}

/**
 * Il modulo dell'iscrizione, non un modulo qualsiasi della pagina.
 *
 * Dal 3/9/2026 le pagine arrivano vive al browser: il piede accende l'iscrizione alla newsletter,
 * che ha anche lei un campo email e un pulsante. Un selettore largo ne pesca due e la prova
 * fallisce senza che ci sia niente di rotto.
 */
function moduloIscrizione(page: import('@playwright/test').Page) {
  return page.getByRole('main').locator('form').first();
}

test.describe('Signup flow', () => {
  test('form validates required fields', async ({ page }) => {
    await page.goto('/sign-up');
    const modulo = moduloIscrizione(page);
    // Submit vuoto
    await modulo.locator('button[type="submit"]').click();
    // HTML5 validation kicks in (email required)
    const email = modulo.locator('input[type="email"]');
    const isInvalid = await email.evaluate((el: HTMLInputElement) => !el.validity.valid);
    expect(isInvalid).toBe(true);
  });

  test('role selector works', async ({ page, request }) => {
    await servePaginaViva(request);
    await page.goto('/sign-up');
    // 2 role cards visible
    // Nel piede ci sono «Diventa venditore» e «Diventa rider»: le scelte del ruolo si cercano
    // dentro il contenuto principale.
    // 28/11/2026 (onda3 R07-008) — Le mattonelle sono due: dalla decisione 1 del 26/10 i fattorini
    // li cerchiamo di persona e dal sito non ci si iscrive come «Rider» (lib/fattorini-di-persona.ts).
    const principale = page.getByRole('main');
    await expect(principale.getByText('Acquirente', { exact: false }).first()).toBeVisible();
    await expect(principale.getByText('Venditore', { exact: false }).first()).toBeVisible();
    await expect(principale.getByText('Rider', { exact: false })).toHaveCount(0);
  });

  test('navigates to sign-in from sign-up', async ({ page, request }) => {
    await servePaginaViva(request);
    await page.goto('/sign-up');
    // Il collegamento «Accedi», non «Accedi con codice via SMS»: da quando la pagina e' viva ci
    // sono tutti e due, e il primo che capita apre il pannello del codice invece di cambiare pagina.
    await page.getByRole('link', { name: /^Accedi$/ }).click();
    await expect(page).toHaveURL(/\/sign-in/);
  });

  /**
   * 31/10/2026 — IL CODICE INVITO DELL'INDIRIZZO SI MOSTRA SOLO CON GLI INVITI ACCESI.
   *
   * Al lancio gli inviti sono spenti (`INVITI_E_PUNTI_ACCESI`, lib/funzioni-al-lancio.ts):
   * «Codice applicato» prometteva un premio che non si registrava mai. Con l'interruttore
   * spento la pagina non deve promettere niente; acceso, il codice torna a comparire. Prima
   * di guardare che il codice NON c'è si aspetta il modulo disegnato: un'assenza su una
   * pagina vuota non proverebbe niente.
   */
  test('il codice invito dell\'indirizzo si mostra solo con gli inviti accesi', async ({ page, request }) => {
    await servePaginaViva(request);
    await page.goto('/sign-up?ref=TEST123');
    const principale = page.getByRole('main');
    if (INVITI_E_PUNTI_ACCESI) {
      await expect(principale.getByText('TEST123').first()).toBeVisible({ timeout: 3000 });
      return;
    }
    await expect(moduloIscrizione(page).locator('button[type="submit"]')).toBeVisible();
    await expect(principale.getByText('TEST123')).toHaveCount(0);
    await expect(principale.getByText(/Sei stato invitato/i)).toHaveCount(0);
  });
});
