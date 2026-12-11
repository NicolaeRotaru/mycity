import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 11/12/2026 (t-acb868) — LA FILA DELLE ATTIVITA' DA VISITARE NON AVEVA UN'INFORMATIVA.
 *
 * Il flusso 16 prende da OpenStreetMap le attivita' entro 5 km da un negozio iscritto e il sito
 * le mostra agli agenti sul telefono (lib/agenti/clienti.ts, tabella clienti_da_visitare: 671
 * attivita' l'11/12). Chi ha quelle attivita' non ci ha dato i dati: l'art. 14 GDPR vuole che la
 * pagina dica da dove li prendiamo (14.2.f) e chi li riceve (14.1.e). La pagina non lo diceva:
 * OpenStreetMap compariva solo come fornitore delle mappe, e gli agenti non comparivano mai.
 *
 * La prova disegna la pagina vera e legge il testo che vede chi la apre.
 */

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isLoading: false, isError: true }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {} }) }));
vi.mock('next/image', () => ({ default: () => null }));

const TITOLO = '10. Le attività che andiamo a trovare';

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

async function pagina(): Promise<string> {
  vi.resetModules();
  const { default: PrivacyPage } = await import('@/app/privacy/page');
  return renderToStaticMarkup(createElement(PrivacyPage));
}

/** Il testo della sezione: dal suo titolo alla fine della sua <section>. */
async function sezione(): Promise<{ html: string; testo: string }> {
  const html = await pagina();
  const inizio = html.indexOf(TITOLO);
  expect(inizio, `la pagina privacy non ha la sezione «${TITOLO}»`).toBeGreaterThan(-1);
  const fine = html.indexOf('</section>', inizio);
  const pezzo = html.slice(inizio, fine > -1 ? fine : undefined);
  return { html: pezzo, testo: testo(pezzo) };
}

/** Il testo di un blocco della sezione: dal suo titolo in grassetto al prossimo. */
function blocco(t: string, titolo: string): string {
  const inizio = t.indexOf(titolo);
  expect(inizio, `manca il blocco «${titolo}»`).toBeGreaterThan(-1);
  const resto = t.slice(inizio + titolo.length);
  const prossimo = resto.search(/(Da dove prendiamo i dati\.|Quali dati\.|Perché, e su quale base\.|Niente messaggi automatici\.|Chi li riceve\.|Quanto li teniamo\.|Come dirci di no\.)/);
  return prossimo > -1 ? resto.slice(0, prossimo) : resto;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('informativa · le attività che andiamo a trovare (art. 14 GDPR)', () => {
  it('la sezione c’è ed è nell’indice della pagina', async () => {
    const html = await pagina();
    expect(html).toContain('id="attivita-da-visitare"');
    expect(html, 'l’indice deve portare alla sezione').toContain('href="#attivita-da-visitare"');
  });

  it('dice che la FONTE delle attività è OpenStreetMap, con la licenza e l’attribuzione', async () => {
    const { testo: t } = await sezione();
    const fonte = blocco(t, 'Da dove prendiamo i dati.');
    expect(fonte).toMatch(/OpenStreetMap/);
    expect(fonte).toMatch(/ODbL/);
    expect(fonte).toMatch(/© OpenStreetMap contributors/);
    expect(t).toMatch(/art\. 14 GDPR/);
  });

  it('dice CHI riceve la fila: gli agenti, l’amministratore e i fornitori già in elenco', async () => {
    const { testo: t } = await sezione();
    const chi = blocco(t, 'Chi li riceve.');
    expect(chi).toMatch(/agenti di MyCity/);
    expect(chi).toMatch(/sul telefono/);
    expect(chi).toMatch(/amministratore/);
    for (const fornitore of ['Supabase', 'Vercel', 'Anthropic']) expect(chi).toContain(fornitore);
  });

  it('ogni fornitore nominato nella sezione 10 è anche nell’elenco dei fornitori della sezione 4', async () => {
    const html = await pagina();
    const t = testo(html);
    const inizio4 = t.indexOf('4. Destinatari dei dati');
    const inizio5 = t.indexOf('5. Diritti');
    expect(inizio4).toBeGreaterThan(-1);
    const sezione4 = t.slice(inizio4, inizio5);
    const chi = blocco((await sezione()).testo, 'Chi li riceve.');
    for (const fornitore of chi.match(/Supabase|Vercel|Anthropic|Resend|Cloudflare|Stripe|PostHog|Upstash|Sentry/g) ?? []) {
      expect(sezione4, `«${fornitore}» è nella sezione 10 ma non fra i fornitori della sezione 4`).toContain(fornitore);
    }
  });

  it('dice la base giuridica, che non ci sono messaggi automatici e come opporsi', async () => {
    const { testo: t } = await sezione();
    expect(blocco(t, 'Perché, e su quale base.')).toMatch(/legittimo interesse.*art\. 6\.1\.f/);
    expect(blocco(t, 'Niente messaggi automatici.')).toMatch(/primo contatto è sempre una persona/);
    const no = blocco(t, 'Come dirci di no.');
    expect(no).toMatch(/art\. 21/);
    expect(no).toMatch(/cancellarli \(artt\. 15, 16 e 17 GDPR\)/);
  });

  it('sulla conservazione non inventa una durata: dice che le attività si spengono e che il massimo non è fissato', async () => {
    const { testo: t } = await sezione();
    const quanto = blocco(t, 'Quanto li teniamo.');
    expect(quanto).toMatch(/spenta/);
    expect(quanto).toMatch(/non l'abbiamo ancora fissato/);
    expect(quanto, 'una durata in mesi o anni qui sarebbe inventata: il codice non la applica').not.toMatch(/\d+\s*(mesi|anni|giorni)/);
  });

  it('i recapiti sono quelli già nella pagina (sezioni 1 e 5), non un modulo nuovo', async () => {
    const { html } = await sezione();
    expect(html).toContain('href="#titolare"');
    expect(html).toContain('href="#diritti"');
    expect(html).not.toContain('href="/contact"');
  });
});
