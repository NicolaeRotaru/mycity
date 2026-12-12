/**
 * @vitest-environment jsdom
 */
/**
 * R05 — LA PAGINA DEI DOCUMENTI DEL FATTORINO NON GLI MOSTRA IL TESTO DI UN GUASTO DEL SERVER.
 *
 * Collaudo: il caricamento mostrava `e.message` così com'era — col 500 della rotta il fattorino
 * leggeva «Upload fallito (bucket "kyc-docs" esiste?)», senza rete «Failed to fetch» — e la verifica
 * lasciava passare il 502 col testo del fornitore («HTTP 422», l'inglese di Onfido). Qui la pagina
 * vera, con rete e database finti: un 5xx (json o no) e la rete giù danno una frase umana in
 * italiano; un 4xx che la rotta scrive apposta per il fattorino resta com'è.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { accendi, attendi } from './aiuti/schermo';

const stato = vi.hoisted(() => ({ errori: [] as string[], riusciti: [] as string[] }));

const PROFILO = {
  id: 'r-1',
  legal_first_name: 'Luca',
  legal_last_name: 'Bianchi',
  legal_fiscal_code: 'BNCLCU90A01G535X',
  legal_birth_date: '1990-01-01',
  rider_vehicle_type: 'BIKE',
  kyc_id_doc_front_url: 'r-1/id_front-1.jpg',
  kyc_selfie_url: 'r-1/selfie-1.jpg',
};

vi.mock('@/lib/supabase/client', () => {
  const catena = (): Record<string, unknown> => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'update']) q[m] = () => q;
    q.single = async () => ({ data: PROFILO, error: null });
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ error: null }).then(ok, ko);
    return q;
  };
  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: { id: 'r-1' } }, error: null }),
        getSession: async () => ({ data: { session: { access_token: 'gettone', user: { id: 'r-1' } } }, error: null }),
      },
      from: () => catena(),
    },
  };
});
vi.mock('next/navigation', () => {
  const rotta = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, prefetch: () => {} };
  return { useRouter: () => rotta };
});
vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return {
    default: ({ href, children, ...resto }: { href: unknown; children?: unknown } & Record<string, unknown>) =>
      ce('a', { ...resto, href: String(href) }, children as never),
  };
});
vi.mock('next-intl', () => ({ useTranslations: () => (chiave: string) => chiave }));
vi.mock('sonner', () => ({
  toast: { error: (m: string) => stato.errori.push(m), success: (m: string) => stato.riusciti.push(m) },
}));

import RiderOnboardingPage from '@/app/rider/onboarding/page';

type Risposta = () => Promise<Response>;
const json = (status: number, corpo: unknown): Risposta => async () =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const html = (status: number): Risposta => async () =>
  new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', { status, headers: { 'content-type': 'text/html' } });
const reteGiu: Risposta = async () => { throw new TypeError('Failed to fetch'); };
const dellaRotta = (status: number, code: string, message: string) => json(status, { ok: false, error: { code, message } });

/** Parole che il fattorino non deve mai leggere: il testo del server, del fornitore, del browser. */
const DA_PROGRAMMATORE = /bucket|kyc-docs|Upload fallito|HTTP \d|Onfido|applicant|provider|Failed to fetch|Unexpected token|Bad Gateway|<html/i;

let schermo: ReturnType<typeof accendi> | null = null;

async function pagina(rotte: Record<string, Risposta>) {
  vi.stubGlobal('fetch', vi.fn(async (indirizzo: unknown) => {
    const url = String(indirizzo);
    for (const [pezzo, risposta] of Object.entries(rotte)) if (url.includes(pezzo)) return risposta();
    return json(404, {})();
  }));
  schermo = accendi(RiderOnboardingPage);
  await attendi();
  await attendi();
  return schermo.radice;
}

async function carica(radice: HTMLElement) {
  const campo = radice.querySelector('input[type="file"]') as HTMLInputElement;
  expect(campo.disabled, 'controprova: con la data di nascita salvata si carica').toBe(false);
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'documento.jpg', { type: 'image/jpeg' });
  Object.defineProperty(campo, 'files', { value: [file], configurable: true });
  await act(async () => { campo.dispatchEvent(new Event('change', { bubbles: true })); });
  await attendi();
}

async function avviaLaVerifica(radice: HTMLElement) {
  const bottone = [...radice.querySelectorAll('button')].find((b) => b.textContent === 'saveAndStart') as HTMLButtonElement;
  expect(bottone.disabled, 'controprova: in bici con documento e selfie si può avviare').toBe(false);
  await act(async () => { bottone.click(); });
  await attendi();
  await attendi();
}

function ultimoErrore(): string {
  expect(stato.errori.length, 'nessun avviso di errore').toBeGreaterThan(0);
  return stato.errori[stato.errori.length - 1];
}

beforeEach(() => {
  stato.errori = [];
  stato.riusciti = [];
});
afterEach(() => {
  schermo?.smonta();
  schermo = null;
  vi.unstubAllGlobals();
});

describe('caricamento di un documento: un guasto del server si dice in italiano', () => {
  // «Caricamento non riuscito» è la frase che la pagina usa già (e che un'altra prova fissa).
  const GUASTI: Array<[string, Risposta, string]> = [
    ['500 json della rotta (secchio che manca)', dellaRotta(500, 'INTERNAL', 'Upload fallito (bucket "kyc-docs" esiste?)'), 'Caricamento non riuscito'],
    ['500 json della rotta (documento non salvato)', dellaRotta(500, 'INTERNAL', 'Documento non salvato. Riprova.'), 'Caricamento non riuscito'],
    ['502 html della piattaforma', html(502), 'Caricamento non riuscito'],
    ['rete giù', reteGiu, 'Problema di connessione. Controlla la rete e riprova.'],
  ];
  for (const [nome, risposta, attesa] of GUASTI) {
    it(`${nome}: il fattorino legge una frase umana, non il testo del server`, async () => {
      await carica(await pagina({ '/api/kyc/upload-document': risposta }));
      const frase = ultimoErrore();
      expect(frase).not.toMatch(DA_PROGRAMMATORE);
      expect(frase).toBe(attesa);
      expect(stato.riusciti).toEqual([]);
    });
  }

  it('un 4xx scritto per il fattorino resta com\'è (documento non valido, formato)', async () => {
    for (const frase of [
      'Il file non è del formato che dichiara. Carica un JPG, PNG, WEBP o PDF vero.',
      'Formato non supportato (JPG/PNG/WEBP/PDF)',
    ]) {
      const radice = await pagina({ '/api/kyc/upload-document': dellaRotta(400, 'INVALID_REQUEST', frase) });
      await carica(radice);
      expect(ultimoErrore()).toBe(frase);
      schermo?.smonta();
      schermo = null;
    }
  });

  it('controprova: un caricamento riuscito non dà errori', async () => {
    await carica(await pagina({ '/api/kyc/upload-document': json(200, { url: 'https://firmato.example/x', path: 'p', kind: 'id_front' }) }));
    expect(stato.errori).toEqual([]);
    expect(stato.riusciti).toHaveLength(1);
  });
});

describe('avvio della verifica: un guasto del server o del fornitore si dice in italiano', () => {
  const ANAGRAFICA = { '/api/rider/anagrafica': json(200, { ok: true }) };
  const GUASTI: Array<[string, Risposta]> = [
    ['502 json col codice del fornitore', dellaRotta(502, 'BAD_GATEWAY', 'HTTP 422')],
    ['502 json col messaggio di Onfido in inglese', dellaRotta(502, 'BAD_GATEWAY', 'Onfido: applicant could not be created')],
    ['500 json della rotta', dellaRotta(500, 'INTERNAL', 'Impossibile generare gli URL firmati dei documenti.')],
    ['502 html della piattaforma', html(502)],
    ['rete giù', reteGiu],
  ];
  for (const [nome, risposta] of GUASTI) {
    it(`${nome}: il fattorino legge una frase umana, non il testo del server`, async () => {
      await avviaLaVerifica(await pagina({ ...ANAGRAFICA, '/api/kyc/start-check': risposta }));
      const frase = ultimoErrore();
      expect(frase).not.toMatch(DA_PROGRAMMATORE);
      expect(frase).not.toMatch(/URL firmati/);
      expect(frase).toMatch(/riprova/i);
    });
  }

  it('un 4xx scritto per il fattorino resta com\'è (manca il selfie)', async () => {
    await avviaLaVerifica(await pagina({
      ...ANAGRAFICA,
      '/api/kyc/start-check': dellaRotta(400, 'INVALID_REQUEST', 'Carica prima un selfie per la verifica.'),
    }));
    expect(ultimoErrore()).toBe('Carica prima un selfie per la verifica.');
  });

  it('controprova: una verifica avviata non dà errori', async () => {
    await avviaLaVerifica(await pagina({ ...ANAGRAFICA, '/api/kyc/start-check': json(200, { status: 'PENDING' }) }));
    expect(stato.errori).toEqual([]);
    expect(stato.riusciti).toContain('Documenti inviati: li stiamo verificando');
  });
});
