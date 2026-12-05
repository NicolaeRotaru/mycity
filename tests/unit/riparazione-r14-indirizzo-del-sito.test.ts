import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AnteprimaServizio from '@/components/seller/AnteprimaServizio';
import { bozzaSito } from '@/lib/agenzia/contenuti-servizi';
import { SchedaInArrivo, type SchedaCliente } from '@/lib/agenzia/scheda-cliente';
import { candidatiDelDominio, eUnAttivitaDiProva } from '@/lib/agenzia/sito-finito/dominio';

/**
 * R10-001 — La bozza del sito mostrava «fornodiprova.it» e prometteva di comprarlo («prima di comprarlo verifichiamo
 * che sia libero»); a chi aveva già un sito diceva «lo teniamo, e il sito nuovo va lì». Il sito consegnato invece sta
 * su nome.vercel.app o su /sito/… di MyCity, e nessun pezzo del codice compra o collega un dominio. La bozza deve
 * mostrare l'indirizzo che il sito pronto prova davvero per primo, e non promettere un acquisto. Quando quel primo
 * indirizzo dipende dalle cifre del negozio, o il sito non lo prova affatto, la bozza non ne inventa uno col nome.
 */

const NEGOZIO = '0de1905e-7000-4000-8000-000000000001';
const ALTRO_NEGOZIO = 'ffb27af9-ad17-42a5-8215-a7ad3dfe0224';

const bozza = (nome: string, scheda?: SchedaCliente | null) =>
  renderToStaticMarkup(createElement(AnteprimaServizio, { id: 'sito_web', nome, tipo: 'bar', giorno: '2026-12-01', nascita: '2026-11-20', scheda }));

/** Quello che sta scritto nella barra del browser disegnata nella bozza. */
const barra = (html: string) => /font-mono[^>]*>([^<]*)</.exec(html)?.[1] ?? null;

/**
 * Il primo indirizzo che il sito pronto prova davvero, se si sa già dalla bozza: non dipende dalle cifre del negozio
 * (uguale per due negozi diversi) e l'attività non è «PROVA…» (quella resta sempre su /sito/… di MyCity). Se no null.
 */
const primoStabile = (nome: string): string | null => {
  if (eUnAttivitaDiProva(nome)) return null;
  const a = candidatiDelDominio(NEGOZIO, nome)[0];
  return a && a === candidatiDelDominio(ALTRO_NEGOZIO, nome)[0] ? a : null;
};

/** I nomi scomodi del collaudo: accenti, apostrofi, maiuscole, «MyCity…», vuoti, emoji, «PROVA…», nomi lunghi. */
const NOMI_SCOMODI = [
  'Pane Quotidiano', "Caffè dell'Università", "L'Òste", 'BAR ROMA', '  Bar  Roma  ',
  'Antica Trattoria del Borgo Vecchio di San Giuseppe e Santa Maria', 'Bar della Piazza Grande di Piacenza e Provincia 12345',
  'MyCity Bar', 'mycity', 'Mycity-Shop', '龙城餐厅', '☕💗', '', '   ', 'PROVA - Raquel Cafè', 'Raquel 💗 Cafè',
  'Ristorante «Da Mario» & Figli', 'Ça va', 'Straße', 'Ølbar', 'Æsir', 'Łódź Pub', 'nicolaerotarus-projects', '123', 'a',
  'Bar -', 'Ristorante—Pizzeria', 'Caffè… e basta', 'Sushi 寿司 Bar', 'Ποτό Bar',
];

const ESATTO = 'Quello esatto lo vedi quando il sito è pronto.';

const CON_IL_SUO_SITO: SchedaCliente = SchedaInArrivo.parse({
  tipo: 'scheda-cliente',
  id_attivita: NEGOZIO,
  campi: { sito_ufficiale: { valore: 'https://www.oradelgusto.example/', stato: 'confermato', fonte: 'https://example.org' } },
});

describe('R10-001 · la bozza del sito mostra l’indirizzo che il sito avrà davvero', () => {
  it('nella barra e nel testo c’è il primo indirizzo che il sito pronto prova, mai un «.it» da comprare', () => {
    for (const nome of ['Forno di Prova', 'Pane Quotidiano', "Caffè dell'Università"]) {
      const primo = candidatiDelDominio(NEGOZIO, nome)[0];
      expect(bozzaSito(nome, 'bar').indirizzo, nome).toBe(primo);
      const html = bozza(nome);
      expect(barra(html), nome).toBe(primo);
      expect(html, nome).not.toMatch(/[a-z0-9-]\.it\b/);
      expect(html, nome).not.toMatch(/compr/i);
      // Senza la chiave di Vercel, o se i nomi sono presi, il sito resta su una pagina di MyCity: il testo lo dice.
      expect(html, nome).toContain(`un indirizzo che ti diamo noi, come ${primo}, oppure su una pagina di MyCity. ${ESATTO}`);
    }
  });

  it('a chi ha già un sito non dice che il sito nuovo va lì: il suo resta com’è', () => {
    const html = bozza('Ora del Gusto', CON_IL_SUO_SITO);
    const primo = candidatiDelDominio(NEGOZIO, 'Ora del Gusto')[0];
    expect(barra(html)).toBe(primo);
    expect(html).not.toMatch(/sito nuovo va lì|lo teniamo/);
    expect(html).toContain('Il sito che hai già (oradelgusto.example) resta com’è');
    expect(html).toContain(`oppure su una pagina di MyCity. ${ESATTO}`);
    expect(html).not.toMatch(/compr/i);
  });

  it('sui nomi scomodi la bozza mostra lo stesso primo indirizzo del sito pronto, o nessuno', () => {
    // La prova copre tutti e due i casi: nomi col primo indirizzo già noto e nomi dove dipende dalle cifre o non c'è.
    expect(primoStabile('BAR ROMA')).toBe('bar-roma.vercel.app');
    expect(primoStabile("L'Òste")).toBe('l-oste.vercel.app');
    for (const nome of ['MyCity Bar', 'mycity', 'Mycity-Shop', '龙城餐厅', '☕💗', '', '   ', 'nicolaerotarus-projects', 'PROVA - Raquel Cafè']) {
      expect(primoStabile(nome), JSON.stringify(nome)).toBeNull();
    }

    for (const nome of NOMI_SCOMODI) {
      const quale = JSON.stringify(nome);
      const atteso = primoStabile(nome);
      expect(bozzaSito(nome, 'bar').indirizzo, quale).toBe(atteso);
      const html = bozza(nome);
      expect(html, quale).toContain(ESATTO);
      if (atteso) {
        expect(barra(html), quale).toBe(atteso);
      } else {
        // Nessun indirizzo inventato col nome del locale: né nella barra né nel testo.
        expect(barra(html), quale).toBe('l’indirizzo lo vedi quando il sito è pronto');
        expect(html, quale).not.toMatch(/\.vercel\.app|la-tua-attivita|col nome del tuo locale/);
      }
    }
  });

  it('a chi ha già un sito e ha un nome senza primo indirizzo noto, non mostra un indirizzo inventato', () => {
    const html = bozza('MyCity Bar', CON_IL_SUO_SITO);
    expect(barra(html)).toBe('l’indirizzo lo vedi quando il sito è pronto');
    expect(html).toContain('Il sito che hai già (oradelgusto.example) resta com’è');
    expect(html).toContain(`un indirizzo che ti diamo noi oppure su una pagina di MyCity. ${ESATTO}`);
    expect(html).not.toMatch(/\.vercel\.app/);
  });
});
