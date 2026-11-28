import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * 28/11/2026 (onda 3, R02-001) — IL SITO NON DICE CHI C'È DIETRO: I SEGNAPOSTO CHE PASSAVANO.
 *
 * Sede, partita IVA, PEC e REA del titolare li dà solo Nicola (variabili NEXT_PUBLIC_TITOLARE_*,
 * lette in un posto solo: lib/legal/titolare.ts). Finché mancano, le pagine non li stampano. Ma
 * una variabile riempita con un segnaposto che il filtro non conosceva («N/A», «-», «TODO»,
 * «in attesa», «IT 000 000 000 00») passava per un dato vero e finiva stampata al cliente; e il
 * marchio con una forma di società attaccata («MyCity S.r.l.», «MyCity Società Cooperativa»,
 * «S.r.l. MyCity») diventava il titolare del trattamento senza nessuna partita IVA, togliendo la
 * persona che risponde.
 *
 * La prova disegna le pagine vere (informativa, Termini, piede) e legge il testo.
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
];

const testo = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

function conLeVariabili(valori: Partial<Record<(typeof VARIABILI)[number], string>>) {
  for (const v of VARIABILI) vi.stubEnv(`NEXT_PUBLIC_TITOLARE_${v}`, '');
  for (const [k, v] of Object.entries(valori)) vi.stubEnv(`NEXT_PUBLIC_TITOLARE_${k}`, v as string);
  vi.resetModules();
}

async function informativa(): Promise<string> {
  const { default: PrivacyPage } = await import('@/app/privacy/page');
  return testo(renderToStaticMarkup(createElement(PrivacyPage)));
}

async function fraseDelTitolare(): Promise<string> {
  const m = (await informativa()).match(/Il titolare del trattamento è (.+?)\s*\.\s+Contatti del Titolare/);
  expect(m, 'la pagina deve avere la frase sul titolare').not.toBeNull();
  return (m as RegExpMatchArray)[1].replace(/\s+,/g, ',').trim();
}

async function termini(): Promise<string> {
  const { default: TermsPage } = await import('@/app/terms/page');
  return testo(renderToStaticMarkup(createElement(TermsPage)));
}

async function piede(): Promise<string> {
  const { default: Footer } = await import('@/components/Footer');
  return testo(renderToStaticMarkup(createElement(Footer)));
}

async function dati() {
  const { titolare } = await import('@/lib/legal/titolare');
  return titolare();
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** Una partita IVA con la forma giusta (e la cifra di controllo giusta): solo per la controprova. */
const PIVA_CON_LA_FORMA_GIUSTA = 'IT01234567897';

describe('R02-001 · una partita IVA segnaposto non si stampa', () => {
  for (const segnaposto of ['N/A', 'n.d.', '-', '—', 'TODO', 'in attesa', 'IT 000 000 000 00', '000.000.000.00', '11111111111', 'IT 0123', 'non ancora attiva']) {
    it(`con NEXT_PUBLIC_TITOLARE_PIVA=«${segnaposto}» nessuna pagina scrive una partita IVA`, async () => {
      conLeVariabili({ PIVA: segnaposto });
      expect((await dati()).partitaIva).toBeNull();
      expect(await informativa()).not.toMatch(/P\.IVA/);
      expect(await piede()).not.toMatch(/P\.IVA/);
      const { datiObbligatoriMancanti, titolare } = await import('@/lib/legal/titolare');
      expect(datiObbligatoriMancanti(titolare())).toContain('partita IVA');
    });
  }

  it('controprova: una partita IVA con la forma giusta si stampa, anche scritta con gli spazi', async () => {
    conLeVariabili({ PIVA: 'IT 01234 567 897' });
    expect((await dati()).partitaIva).toBe('IT 01234 567 897');
    expect(await informativa()).toMatch(/P\.IVA IT 01234 567 897/);
  });

  it('controprova: il codice fiscale della ditta individuale vale come la partita IVA', async () => {
    conLeVariabili({ PIVA: 'BNCMRA80A01G535X' });
    expect((await dati()).partitaIva).toBe('BNCMRA80A01G535X');
  });
});

describe('R02-001 · il marchio con una forma di società non è un titolare senza partita IVA', () => {
  const nomi = [
    'MyCity S.r.l.', 'MyCity SRLS', 'MyCity Società Cooperativa', 'MyCity Società a r.l.',
    'MyCity Italia S.r.l.', 'S.r.l. MyCity', 'MyCity Ltd', 'MyCity SA', 'MyCity Marketplace',
    'mycity-marketplace.com',
  ];
  for (const nome of nomi) {
    it(`con NEXT_PUBLIC_TITOLARE_NOME=«${nome}» e nessuna partita IVA l’informativa nomina la persona che gestisce`, async () => {
      conLeVariabili({ NOME: nome });
      const chi = await fraseDelTitolare();
      expect(chi, `«Il titolare del trattamento è ${chi}»: una società che non esiste`).toContain('Nicolae Rotaru');
      expect(await piede()).toMatch(/Titolare: Nicolae Rotaru/);
      expect(await termini()).toMatch(/gestita da Nicolae Rotaru \(MyCity\)/);
    });
  }

  it('anche con una partita IVA segnaposto («N/A») il marchio resta un marchio', async () => {
    conLeVariabili({ NOME: 'MyCity S.r.l.', PIVA: 'N/A' });
    const t = await dati();
    expect(t.denominazione).toBe('MyCity');
    expect(t.gestore).toBe('Nicolae Rotaru');
  });

  it('controprova: con una partita IVA con la forma giusta la società si nomina da sola', async () => {
    conLeVariabili({ NOME: 'MyCity S.r.l.', PIVA: PIVA_CON_LA_FORMA_GIUSTA });
    expect(await fraseDelTitolare()).toBe(`MyCity S.r.l., P.IVA ${PIVA_CON_LA_FORMA_GIUSTA}`);
  });

  it('controprova: un nome senza il marchio vale anche senza partita IVA', async () => {
    conLeVariabili({ NOME: 'Ditta Prova di Mario Bianchi' });
    expect(await fraseDelTitolare()).toBe('Ditta Prova di Mario Bianchi');
  });
});

describe('R02-001 · PEC, REA, sede, capitale e caselle storte non si stampano', () => {
  for (const pec of ['-', 'N/A', 'nessuna', 'da inserire', 'mycity@pec']) {
    it(`con NEXT_PUBLIC_TITOLARE_PEC=«${pec}» non c’è una riga PEC`, async () => {
      conLeVariabili({ PEC: pec });
      expect((await dati()).pec).toBeNull();
      expect(await informativa()).not.toMatch(/PEC:/);
      expect(await piede()).not.toMatch(/PEC:/);
    });
  }

  it('un REA di zeri o senza numero non si stampa; uno vero sì', async () => {
    conLeVariabili({ REA: 'PC-000000' });
    expect((await dati()).rea).toBeNull();
    conLeVariabili({ REA: 'in attesa' });
    expect((await dati()).rea).toBeNull();
    conLeVariabili({ REA: 'PC-123456' });
    expect((await dati()).rea).toBe('PC-123456');
  });

  it('una sede senza numero (né civico né CAP) o segnaposto non si stampa; una vera sì', async () => {
    for (const sede of ['TODO', 'da inserire', '-', 'Piacenza']) {
      conLeVariabili({ INDIRIZZO: sede });
      expect((await dati()).indirizzo, sede).toBeNull();
      expect(await informativa(), sede).not.toMatch(/con sede in/);
    }
    conLeVariabili({ INDIRIZZO: 'Via Roma 3, 29121 Piacenza (PC)' });
    expect(await informativa()).toMatch(/con sede in Via Roma 3, 29121 Piacenza \(PC\)/);
  });

  it('un capitale di zero non si stampa', async () => {
    conLeVariabili({ CAPITALE: '0 €' });
    expect((await dati()).capitale).toBeNull();
    conLeVariabili({ CAPITALE: '10.000 € i.v.' });
    expect((await dati()).capitale).toBe('10.000 € i.v.');
  });

  it('una casella della privacy senza dominio non diventa un mailto: si resta al modulo dei contatti', async () => {
    conLeVariabili({ EMAIL_PRIVACY: 'privacy' });
    const t = await dati();
    expect(t.emailPrivacyConfigurata).toBe(false);
    expect(await informativa()).not.toMatch(/mailto:privacy"/);
  });

  it('le caselle di resi e reclami scritte male non compaiono nei Termini', async () => {
    conLeVariabili({ EMAIL_RESI: 'TODO', EMAIL_RECLAMI: '-' });
    const t = await dati();
    expect(t.emailResi).toBeNull();
    expect(t.emailReclami).toBeNull();
    expect(await termini()).not.toMatch(/TODO/);
  });

  it('un referente privacy segnaposto non finisce nella cookie policy', async () => {
    conLeVariabili({ REFERENTE_PRIVACY: 'Nome Cognome' });
    expect((await dati()).referentePrivacy).toBe('Nicolae Rotaru');
  });
});
