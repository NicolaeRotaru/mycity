import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * IL LINK PUBBLICO DICE COSA C'È QUI SOPRA — ottavo collaudo (B m-2), 10/12/2026.
 *
 * Nel link pubblico del preventivo, la pagina di un servizio «già a posto» diceva sempre «Se vuoi rifarlo o
 * migliorarlo, lo diciamo nel preventivo». Col solo sito del pulsante il preventivo sul sito non diceva niente. Adesso
 * la frase guarda il riquadro dell'offerta con la stessa regola che lo disegna (`proposteMostrate`):
 *  · il riquadro ha qualcosa per questo servizio → «Cosa possiamo aggiungere lo trovi qui sopra.»;
 *  · non ha niente, ed è il sito del pulsante → «È il sito che hai generato… La pagina «Sito web» del tuo pannello
 *    MyCity dice se e quando si può rifare.» (nono collaudo, B m-1: dice dove, non quando; decimo, B m-2: niente
 *    pulsante promesso);
 *  · non ha niente → «Dai tuoi dati risulta a posto: qui non c'è niente da aggiungere.»
 * Il preventivo è quello vero (database finto → leggiPreventivo), poi gli si aggiunge o toglie una proposta.
 */

const stato = vi.hoisted(() => ({ demo: null as unknown, db: null as unknown }));
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseFinto } = await import('@/tests/unit/agenzia/_supabase-finto');
  return { getAdminSupabase: () => supabaseFinto(stato.db as never) };
});
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined } }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND'); }, redirect: () => { throw new Error('NEXT_REDIRECT'); } }));
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('@/lib/agenzia/demo-dal-link', () => ({ leggiDemoDalLink: async () => stato.demo }));

import { leggiPreventivo } from '@/lib/agenzia/leggi-preventivo';
import type { Preventivo } from '@/lib/agenzia/preventivo';
import type { Proposta } from '@/lib/agenzia/offerta-su-misura';
import { GIA_A_POSTO } from '@/lib/agenzia/sito-dal-pulsante-pagina';
import ServizioDemo from '@/app/preventivo/[codice]/(demo)/servizi/[servizio]/page';
import { ID, dbDelNegozio } from './_banco-del-sito-del-pulsante';

const QUI_SOPRA = 'Dai tuoi dati risulta a posto. Cosa possiamo aggiungere lo trovi qui sopra.';
const NIENTE = 'Dai tuoi dati risulta a posto: qui non c’è niente da aggiungere.';
const PRENOTA: Proposta = { id: 'sito-prenota', servizio: 'sito_web', cosa: 'Il pulsante «Prenota» sul sito, collegato al sistema che usi già', perche: 'Abbiamo trovato il tuo link per le prenotazioni.', fonte: 'la tua scheda', daFascia: 'base' } as Proposta;

async function preventivo(sitoDelPulsante: boolean, proposte: (p: Proposta[]) => Proposta[]): Promise<Preventivo> {
  stato.db = dbDelNegozio({ sitoDelPulsante });
  const p = JSON.parse(JSON.stringify((await leggiPreventivo(ID)).preventivo)) as Preventivo;
  // Il sito «già a posto»: col sito del pulsante lo dice il calcolo vero; senza, lo si mette a mano (un sito suo).
  if (sitoDelPulsante) expect(p.giaAPosto, 'controprova: il calcolo vero dice «a posto»').toContain('sito_web');
  else { p.giaAPosto = [...p.giaAPosto, 'sito_web']; p.righe = p.righe.filter((r) => r.id !== 'sito_web'); }
  p.offerta!.proposte = proposte(p.offerta!.proposte.filter((x) => x.servizio !== 'sito_web'));
  return p;
}
async function link(p: Preventivo) {
  stato.demo = { tipo: 'aperto', pc: { sellerId: ID, stato: 'aperto', fasciaScelta: null, nomeAttivita: 'Forno di Prova' }, preventivo: p, scheda: null };
  const el = await ServizioDemo({ params: Promise.resolve({ codice: 'a'.repeat(64), servizio: 'sito-web' }) });
  const html = renderToStaticMarkup(el as never);
  return { html, testo: html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ') };
}

beforeEach(() => { stato.demo = null; });

describe('ottavo collaudo (B m-2): la frase di «Questo ce l’hai già» nel link pubblico', () => {
  it.each([
    ['nessun sito del pulsante, nessuna proposta sul sito', false, (x: Proposta[]) => x, NIENTE],
    ['nessun sito del pulsante, una proposta sul sito', false, (x: Proposta[]) => [...x, PRENOTA], QUI_SOPRA],
    ['il sito del pulsante, nessuna proposta sul sito', true, (x: Proposta[]) => x, `${GIA_A_POSTO.delPulsante} ${GIA_A_POSTO.dalPannello}`],
    ['il sito del pulsante, una proposta sul sito', true, (x: Proposta[]) => [...x, PRENOTA], QUI_SOPRA],
  ])('%s', async (_c, sitoDelPulsante, proposte, frase) => {
    const { html, testo } = await link(await preventivo(sitoDelPulsante, proposte));
    expect(testo).toContain('Questo ce l\'hai già');
    expect(testo).toContain(frase);
    expect(testo).not.toContain('lo diciamo nel preventivo');
    // «Qui sopra» solo se il riquadro dell'offerta qui sopra c'è davvero.
    expect(html.includes('id="offerta-su-misura"'), 'il riquadro dell’offerta e la frase dicono la stessa cosa').toBe(frase === QUI_SOPRA);
    // La strada per rifarlo si legge per intero: una frase vuota farebbe passare il confronto sopra.
    // Nono collaudo (B m-1): dice dove sta il pulsante, non quando si può premere (oggi può essere fermo).
    // Decimo collaudo (B m-2): e non promette un pulsante, che il negozio tornato in attesa lì non ha.
    if (sitoDelPulsante && frase !== QUI_SOPRA) expect(testo).toContain('La pagina «Sito web» del tuo pannello MyCity dice se e quando si può rifare.');
  });

  it('una proposta che si aggiunge solo salendo di una fascia: il riquadro c’è, e la frase dice «qui sopra»', async () => {
    const salendo = { ...PRENOTA, daFascia: 'business' } as Proposta;
    const p = await preventivo(true, (x) => [...x, salendo]);
    p.consigliato = 'base';
    const { html, testo } = await link(p);
    expect(html.includes('id="offerta-su-misura"'), 'controprova: il riquadro la mostra fra le cose «in più»').toBe(true);
    expect(testo).toContain(QUI_SOPRA);
  });

  it('una proposta che nella fascia consigliata non c’è e salendo nemmeno: niente «qui sopra»', async () => {
    const soloPremium = { ...PRENOTA, daFascia: 'premium' } as Proposta;
    const p = await preventivo(false, (x) => [...x, soloPremium]);
    p.consigliato = 'base';
    const { html, testo } = await link(p);
    expect(html.includes('id="offerta-su-misura"')).toBe(testo.includes(QUI_SOPRA));
  });
});
