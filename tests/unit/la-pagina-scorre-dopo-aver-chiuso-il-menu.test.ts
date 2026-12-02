/**
 * @vitest-environment jsdom
 */
/**
 * 2/12/2026 — LA PAGINA NON SCORREVA PIÙ DOPO AVER APERTO E CHIUSO IL MENU.
 *
 * Nicola, 2/12, dal telefono: «molto spesso non riesco a scrollare, riesco a cambiare le pagine ma non
 * riesco a scrollare la pagina». Il cassetto del menu admin bloccava lo scorrimento due volte (il suo
 * effetto e quello del foglio dal basso) e alla chiusura il secondo rimetteva il blocco che il primo aveva
 * trovato. `overflow: hidden` restava sul corpo della pagina, e cambiando pagina restava lì.
 *
 * Qui si monta la barra vera del telefono, si apre e si chiude il menu come lo fa una persona, e si guarda
 * il corpo della pagina. Sul codice di prima la prima prova era rossa («hidden»). Poi il contatore comune
 * (lib/blocca-scorrimento.ts): pannelli sovrapposti chiusi in qualunque ordine, e la rete al cambio pagina.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { monta } from './aiuti/monta-componente';
import { accendi, attendi } from './aiuti/schermo';
import { bloccaScorrimento, blocchiAttivi, sbloccaGliAvanzi } from '@/lib/blocca-scorrimento';
// blocchiAttivi si guarda solo sul contatore di questa prova (le ultime quattro), non su quello del componente montato.

const globali = globalThis as Record<string, unknown>;

afterEach(() => {
  document.body.innerHTML = '';
  document.body.style.overflow = '';
  for (const k of ['__DATI_QUERY__', '__PROFILO__', '__UTENTE__', '__PERCORSO_FINTO__']) globali[k] = undefined;
});

function preparaAdmin() {
  globali.__UTENTE__ = { id: 'admin-1', email: 'nicola@test.it' };
  globali.__PROFILO__ = { isAuthenticated: true, isAdmin: true, profile: { id: 'admin-1', full_name: 'Nicola', role: 'admin' } };
  globali.__PERCORSO_FINTO__ = '/admin/users';
  globali.__DATI_QUERY__ = (o: { queryKey: readonly unknown[] }) => {
    const k = JSON.stringify(o.queryKey);
    if (k.includes('notifications') && k.includes('list')) return [];
    if (k.includes('notifications')) return 0;
    return undefined;
  };
}

const pulsante = (etichetta: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${etichetta}"]`);

describe('il menu admin sul telefono non lascia la pagina bloccata', () => {
  it('aperto e chiuso con la X, la pagina torna a scorrere', async () => {
    preparaAdmin();
    const mod = await monta('components/admin/AdminSidebar.tsx');
    const s = accendi(mod.AdminMobileTopbar as never, {});
    await attendi();
    expect(pulsante('Apri menu'), 'nella barra del telefono non c’è «Apri menu»').toBeTruthy();

    await act(async () => { pulsante('Apri menu')!.click(); });
    await attendi();
    expect(document.body.style.overflow, 'col menu aperto la pagina dietro deve stare ferma').toBe('hidden');

    await act(async () => { pulsante('Chiudi menu')!.click(); });
    await attendi();
    expect(document.body.style.overflow, 'chiuso il menu, la pagina resta bloccata e non scorre').not.toBe('hidden');
    // (Il contatore del componente montato è una copia sua, compilata a parte: qui si guarda il corpo della pagina.)
    s.smonta();
  }, 60000);

  it('aperto e chiuso tre volte di fila, la pagina scorre ancora', async () => {
    preparaAdmin();
    const mod = await monta('components/admin/AdminSidebar.tsx');
    const s = accendi(mod.AdminMobileTopbar as never, {});
    await attendi();
    for (let i = 0; i < 3; i++) {
      await act(async () => { pulsante('Apri menu')!.click(); });
      await attendi();
      await act(async () => { pulsante('Chiudi menu')!.click(); });
      await attendi();
    }
    expect(document.body.style.overflow).not.toBe('hidden');
    s.smonta();
  }, 60000);
});

describe('il contatore comune dei blocchi', () => {
  it('due pannelli sovrapposti, chiusi in un ordine o nell’altro: alla fine la pagina scorre', () => {
    for (const ordine of [[0, 1], [1, 0]]) {
      const rilasci = [bloccaScorrimento(), bloccaScorrimento()];
      expect(document.body.style.overflow).toBe('hidden');
      rilasci[ordine[0]]();
      expect(document.body.style.overflow, 'un pannello è ancora aperto: la pagina deve restare ferma').toBe('hidden');
      rilasci[ordine[1]]();
      expect(document.body.style.overflow, `chiusi nell’ordine ${ordine.join('→')}, la pagina resta bloccata`).toBe('');
      expect(blocchiAttivi()).toBe(0);
    }
  });

  it('un rilascio chiamato due volte non toglie il blocco a un altro pannello', () => {
    const primo = bloccaScorrimento();
    const secondo = bloccaScorrimento();
    primo();
    primo();
    expect(document.body.style.overflow).toBe('hidden');
    secondo();
    expect(document.body.style.overflow).toBe('');
  });

  it('un blocco avanzato da prima non torna quando l’ultimo pannello si chiude', () => {
    document.body.style.overflow = 'hidden';
    const rilascia = bloccaScorrimento();
    rilascia();
    expect(document.body.style.overflow).toBe('');
  });

  it('al cambio pagina un blocco senza pannelli si toglie, uno con un pannello aperto resta', () => {
    document.body.style.overflow = 'hidden';
    sbloccaGliAvanzi();
    expect(document.body.style.overflow).toBe('');
    const rilascia = bloccaScorrimento();
    sbloccaGliAvanzi();
    expect(document.body.style.overflow, 'la rete ha tolto il blocco di un pannello aperto').toBe('hidden');
    rilascia();
  });
});
