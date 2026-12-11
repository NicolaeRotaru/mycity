import { describe, it, expect, vi, beforeEach } from 'vitest';
import { frasiScritteDallaPagina } from './aiuti/onda3-r19-testi-della-pagina';
import { EXPRESS_ETA_MAX, EXPRESS_ETA_MIN } from '@/lib/delivery';
import { APERTURA_EXPRESS, CHIUSURA_EXPRESS } from '@/lib/quando-arriva';
import { RAGGIO_CONSEGNA_KM } from '@/lib/constants';

/**
 * Onda 3 (R19-001) — LE FRASI PUBBLICHE SI TENGONO FERME INTERE, NON CON UN ELENCO DI PAROLE.
 *
 * Il collaudo del lotto #262 aveva riaperto cinque promesse chiuse con dei sinonimi, a prove verdi:
 * le prove cercavano parole vietate, e una lista di parole non finisce mai. Spedizioni, l'avviso
 * della lista vuota e la scheda per Google di «Vicino a te» sono state poi tenute ferme frase per
 * frase (le-promesse-della-consegna-cambiano-solo-di-proposito). Erano rimasti due elenchi di parole:
 *  · le descrizioni per Google delle categorie (minori-s09-categoria-su-google: «veloc|rapid|gratis|
 *    minut»): «consegna in giornata» o «arriva in un attimo» passavano;
 *  · la pagina «Vicino a te» (la stessa prova golden: «aument|allarg|ampli|…»): un «Prova più in là»
 *    o un «Spingi il cursore» passavano.
 * E in admin/delivery era tenuta ferma una riga sola su undici.
 *
 * Qui il testo intero. Le descrizioni delle categorie come le legge Google (i metadati veri); per le
 * pagine che dipendono da posizione, rete e mappa, tutte le frasi che scrivono da sé, lette dal
 * sorgente (tests/unit/aiuti/onda3-r19-testi-della-pagina.ts). Le cifre vengono dalle costanti: le
 * controllano le loro prove.
 *
 * SE QUESTA PROVA DIVENTA ROSSA perché hai cambiato o aggiunto una frase: rileggila contro quello che
 * fa la cassa (consegna a fascia, veloce solo alle sue condizioni, confine di RAGGIO_CONSEGNA_KM km,
 * niente «gratis» che il cliente paga), e solo allora aggiorna qui. Diventare rossa a ogni cambio è il
 * suo mestiere: sono promesse fatte a chi compra.
 */

const mondo = vi.hoisted(() => ({ righe: {} as Record<string, unknown> }));

vi.mock('@/lib/logger', () => ({ logger: { warn: () => {}, error: () => {}, info: () => {} } }));
vi.mock('@/lib/supabase/lettura-per-metadati', () => ({
  leggiPerMetadati: async (_t: string, _c: string, dove: Record<string, string>) =>
    mondo.righe[dove.slug ?? `id:${dove.id}`] ?? null,
}));
vi.mock('@/lib/supabase/anonimo', () => ({
  creaClientAnonimo: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'limit']) q[m] = () => q;
    q.then = (ok: (v: unknown) => unknown) => ok({ data: [{ id: 'p1' }], error: null });
    return { from: () => q };
  },
}));

const KM = RAGGIO_CONSEGNA_KM;
const VELOCE = `veloce in ${EXPRESS_ETA_MIN}-${EXPRESS_ETA_MAX} min, dalle ${APERTURA_EXPRESS} alle ${CHIUSURA_EXPRESS}, a negozi aperti, con un fattorino in servizio`;

/** Le descrizioni per Google e per le condivisioni, come sono state rilette il 28/11. */
const DESCRIZIONI_RILETTE: Record<string, string> = {
  alimentari: `Alimentari tipici piacentini. Consegna a fascia scelta o ritiro in negozio; ${VELOCE}.`,
  abbigliamento: 'Abbigliamento donna, uomo e bambino dei negozi di Piacenza. Compra online dai brand locali.',
  casa: `Casa, arredamento e cucina dai negozi di Piacenza, consegnati fino a ${KM} km dal negozio.`,
  elettronica: 'Elettronica e accessori dai negozi di Piacenza. Garanzia e supporto locale.',
  libri: 'Libri, fumetti e cartoleria dei negozi di Piacenza.',
  giardino: 'Piante, semi e attrezzi per il giardino dai negozi di Piacenza.',
  bellezza: 'Bellezza, cosmesi e benessere dai negozi di Piacenza.',
  sport: 'Sport, fitness e tempo libero dai negozi di Piacenza.',
};

async function metadatiDi(slug: string) {
  const { generateMetadata } = await import('@/app/category/[slug]/layout');
  return generateMetadata({ params: Promise.resolve({ slug }) });
}

beforeEach(() => {
  mondo.righe = {};
});

describe('R19-001 · le descrizioni delle categorie per Google, intere', () => {
  for (const [slug, attesa] of Object.entries(DESCRIZIONI_RILETTE)) {
    it(`«${slug}»: descrizione e condivisione sono quelle rilette`, async () => {
      mondo.righe[slug] = { id: `c-${slug}`, slug, name: slug.charAt(0).toUpperCase() + slug.slice(1), parent_id: null };
      const m = await metadatiDi(slug);
      expect(m.description).toBe(attesa);
      expect(m.openGraph?.description).toBe(attesa);
    });
  }

  it('il ripiego delle altre categorie (e delle sottocategorie) è quello riletto', async () => {
    mondo.righe.panificio = { id: 'c-p', slug: 'panificio', name: 'Panificio', parent_id: null };
    mondo.righe.bambini = { id: 'c-b', slug: 'bambini', name: 'Bambini', parent_id: 'c-abb' };
    mondo.righe['id:c-abb'] = { name: 'Abbigliamento' };
    expect((await metadatiDi('panificio')).description).toBe("Panificio dai negozi di Piacenza su MyCity. Consegna a casa, all'ora che scegli.");
    expect((await metadatiDi('bambini')).description).toBe("Abbigliamento · Bambini dai negozi di Piacenza su MyCity. Consegna a casa, all'ora che scegli.");
  });

  it('le categorie scritte a mano sono tutte qui: una nuova va riletta e aggiunta', async () => {
    const { readFileSync } = await import('node:fs');
    const sorgente = readFileSync('app/category/[slug]/layout.tsx', 'utf8');
    const blocco = /const CATEGORY_LONG_DESC: Record<string, string> = \{([\s\S]*?)\n\};/.exec(sorgente)?.[1] ?? '';
    const chiavi = [...blocco.matchAll(/^\s{2}([a-z_]+):/gm)].map((m) => m[1]);
    expect(chiavi.sort()).toEqual(Object.keys(DESCRIZIONI_RILETTE).sort());
  });
});

describe('R19-001 · «Vicino a te» scrive solo le frasi rilette', () => {
  it('nessun invito nuovo ad allargare, con nessuna parola: l’elenco intero delle frasi della pagina', () => {
    expect(frasiScritteDallaPagina('app/near/page.tsx')).toEqual([
      '${senzaPosizione === 1 ? \'1 negozio non ha\' : `${senzaPosizione} negozi non hanno`} ancora la posizione sulla mappa e non compare in questo elenco.',
      '${senzaPosizione} negozi non hanno',
      '1 negozio non ha',
      'a Piacenza',
      'Abbiamo provato a leggere le botteghe della tua zona e non ci siamo riusciti. Non vuol dire che non ce ne siano: riprova fra un attimo.',
      'Alcuni dati dei negozi non si sono letti: le valutazioni o i prodotti di qualche bottega possono mancare, anche se ci sono.',
      'Carico i negozi…',
      'Cerco…',
      'entro ${raggioScritto} km da dove sei adesso',
      'Home',
      'I negozi della tua zona a Piacenza: consegniamo ${FINO_AL_CONFINE}.',
      'In cassa la distanza si misura dall’indirizzo di consegna, non da qui.',
      'Lista',
      'Mappa',
      'Mostra tutti i negozi',
      'Negozi vicini',
      'Nessun negozio con posizione da mostrare sulla mappa.',
      'Non riusciamo a caricare i negozi',
      'Ordina per vicinanza',
      'Per ora a Piacenza non ci sono negozi da mostrare.',
      'Per ordinarli dal più vicino serve sapere dove sei. Il telefono te lo chiederà.',
      'Raggio di ricerca in km',
      'Raggio:',
      'Riprova',
      'Vicino a te',
    ]);
  });

  it('la lista vuota con la posizione la dice l’avviso condiviso (tenuto fermo nella prova golden)', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('app/near/page.tsx', 'utf8')).toContain('avvisoNessunNegozioVicino(radiusKm)');
  });
});

describe('R19-001 · admin/delivery: tutte le righe, non solo il confine', () => {
  it('le frasi della pagina sono quelle rilette contro la cassa', () => {
    expect(frasiScritteDallaPagina('app/admin/delivery/page.tsx')).toEqual([
      '. Il fattorino prende',
      '. Se un negozio rifiuta prima della consegna, la consegna si rifà sui negozi rimasti.',
      ') come fonte unica condivisa tra checkout e server, così l&apos;importo mostrato all&apos;utente coincide sempre con quello addebitato. Non sono modificabili da questa schermata: per cambiarli serve un rilascio.',
      '+ ${IN_PIU}',
      '+ ${PICCOLA}',
      '+ ${VELOCE}',
      '− ${PICKUP_DISCOUNT_PERCENT}%',
      '${cents / 100} €',
      '${COMPENSO_NOTA}. Per il giro, non a distanza: la veloce e la spesa piccola restano a MyCity',
      '${eurTondo(COMPENSO_RIDER_CENTS)} + ${eurTondo(COMPENSO_RIDER_NEGOZIO_IN_PIU_CENTS)}',
      '${eurTondo(COMPENSO_RIDER_CENTS)} il giro + ${eurTondo(COMPENSO_RIDER_NEGOZIO_IN_PIU_CENTS)} a negozio in più',
      '${eurTondo(COMPENSO_RIDER_CENTS)} il giro, più ${eurTondo(COMPENSO_RIDER_NEGOZIO_IN_PIU_CENTS)} per ogni negozio in più',
      'Base della consegna',
      'Compenso del fattorino',
      'Confine della consegna',
      'Consegna pagata dal cliente',
      'Consegna veloce',
      'Contenuti',
      'Costi base',
      'da ${BASE}',
      'di base,',
      'di merce,',
      'Fin dove consegniamo',
      'gratis per il cliente',
      'Il cliente paga una consegna sola per tutto il carrello:',
      'Il ritiro azzera la consegna',
      "In linea d'aria dal negozio: oltre, la cassa rifiuta l'indirizzo. Se il negozio non ha la posizione sulla vetrina o l'indirizzo non si trova sulla mappa, la cassa non può misurare e lo accetta: la distanza va guardata a mano",
      'Le tariffe applicate al checkout, lette dalla configurazione del prodotto. Sola lettura: i valori sono definiti nel codice (fonte unica condivisa client/server).',
      'Messo da parte: non se n’è ancora parlato coi negozi',
      'non attivo',
      'Ogni negozio in più',
      'per la veloce (compresa se c&apos;è già la spesa piccola). Non c&apos;è un massimo: tre negozi sotto i',
      'Per ogni negozio in cui la merce, dopo gli sconti, sta sotto i ${SOGLIA}',
      'per ogni negozio in più,',
      'per ogni negozio sotto i',
      'Questi parametri sono definiti nel codice (',
      'Ritiro in negozio',
      'Spesa piccola',
      'Una fermata in più nello stesso giro',
      'Una sola consegna per tutto il carrello',
      'Una volta sola per tutto il carrello, con la fascia oraria che sceglie il cliente',
      "Una volta sola; compresa se c'è già il supplemento di spesa piccola (+ ${PICCOLA})",
      'Zone & tariffe di consegna',
    ]);
  });
});
