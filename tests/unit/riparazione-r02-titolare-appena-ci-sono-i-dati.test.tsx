import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 4/12/2026 — CHI C'È DIETRO SI DICE APPENA I DATI CI SONO, SENZA ASPETTARE LA PARTITA IVA.
 *
 * Il codice di lib/legal/titolare.ts spiegava la riga d'identità con la frase di Nicola sulla
 * partita IVA («la attivo quando raggiungeremo i 5000€») e un «finché non c'è, qui non si stampa
 * niente»: letta così, anche sede e PEC aspettavano la soglia. Sede e PEC sono dovute già oggi
 * (art. 7 d.lgs. 70/2003, art. 49 Codice del Consumo). Questa prova fissa il comportamento: con la
 * sede e la PEC messe e la partita IVA ancora assente, informativa, Termini e piede le dicono
 * tutte e due, accanto alla persona che gestisce, e nessuna pagina presenta il solo marchio come
 * titolare. I dati veri NON sono qui: sono finti e servono solo a vedere che si stampano.
 */

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isLoading: false, isError: true }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {} }) }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isSeller: false, isRider: false, isAuthenticated: false }),
}));
vi.mock('@/components/NewsletterForm', () => ({ default: () => null }));

const VARIABILI = [
  'NOME', 'INDIRIZZO', 'PIVA', 'REA', 'PEC', 'CAPITALE', 'EMAIL_PRIVACY', 'REFERENTE_PRIVACY',
  'EMAIL_DPO', 'EMAIL_RESI', 'EMAIL_RECLAMI', 'EMAIL_LEGALE', 'EMAIL_SICUREZZA', 'EMAIL_SEGNALAZIONI',
].map((v) => `NEXT_PUBLIC_TITOLARE_${v}`);

// Dati finti, con la forma di quelli veri: servono solo a vedere che le pagine li stampano.
const SEDE = 'Via della Prova 7, 29121 Piacenza (PC)';
const PEC = 'prova@pec.esempio.it';

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

function sedeEPecSenzaPartitaIva() {
  for (const v of VARIABILI) vi.stubEnv(v, '');
  vi.stubEnv('NEXT_PUBLIC_TITOLARE_INDIRIZZO', SEDE);
  vi.stubEnv('NEXT_PUBLIC_TITOLARE_PEC', PEC);
  vi.resetModules();
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('l’identità del titolare non aspetta la partita IVA', () => {
  it('titolare(): sede e PEC ci sono, la partita IVA manca e resta l’unico dato mancante', async () => {
    sedeEPecSenzaPartitaIva();
    const mod = await import('@/lib/legal/titolare');
    const t = mod.titolare();
    expect(t.indirizzo).toBe(SEDE);
    expect(t.pec).toBe(PEC);
    expect(t.partitaIva).toBeNull();
    expect(mod.datiObbligatoriMancanti(t)).toEqual(['partita IVA']);
    expect(mod.rigaIdentita(t)).toBe(`Titolare: Nicolae Rotaru · Sede: ${SEDE} · PEC: ${PEC}`);
  });

  it('l’informativa dice la persona, la sede e la PEC', async () => {
    sedeEPecSenzaPartitaIva();
    const { default: PrivacyPage } = await import('@/app/privacy/page');
    const t = testo(renderToStaticMarkup(createElement(PrivacyPage)));
    expect(t).toContain(`Il titolare del trattamento è Nicolae Rotaru, che gestisce MyCity , con sede in ${SEDE}`);
    expect(t).toContain(`PEC: ${PEC}`);
    expect(t).not.toMatch(/Il titolare del trattamento è MyCity\b/);
  });

  it('i Termini dicono la persona, la sede e la PEC, anche nel modulo di recesso', async () => {
    sedeEPecSenzaPartitaIva();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { default: TermsPage } = await import('@/app/terms/page');
    const t = testo(renderToStaticMarkup(createElement(TermsPage)));
    expect(t).toContain(`gestita da Nicolae Rotaru (MyCity) — Sede: ${SEDE} · PEC: ${PEC}`);
    expect(t).toContain(`Destinatario: Nicolae Rotaru (MyCity), ${SEDE}`);
    expect(t).not.toMatch(/gestita da MyCity\b/);
  });

  it('il piede di ogni pagina dice la persona, la sede e la PEC', async () => {
    sedeEPecSenzaPartitaIva();
    const { default: Footer } = await import('@/components/Footer');
    const t = testo(renderToStaticMarkup(createElement(Footer)));
    expect(t).toContain(`Titolare: Nicolae Rotaru · Sede: ${SEDE} · PEC: ${PEC}`);
    expect(t).not.toMatch(/P\.IVA/);
  });
});
