import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Un documento KYC caricato su rete mobile: la connessione cade a metà. Il corpo arriva troncato
 * (o lo stream si rompe mentre si legge) e la lettura lancia. Prima nessuno lo prendeva: la rotta
 * cadeva con un 500 generico e nel registro non restava la riga [kyc]. Adesso risponde 400 con
 * «riprova», lascia la riga nel registro e non scrive niente nel secchio né nel profilo.
 *
 * La rotta vera; finti solo l'autenticazione, il database, il registro e l'audit. L'orologio è finto
 * (il cancello dei 18 anni legge la data di oggi).
 */

const UTENTE = { id: 'rider-1', email: 'r@x.com' };

const stato = vi.hoisted(() => ({
  avvisi: [] as Array<{ msg: string; ctx?: unknown }>,
  errori: [] as string[],
  scrittiNelSecchio: [] as string[],
  aggiornamentiProfilo: [] as unknown[],
}));

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit:
    (_opzioni: unknown, h: (ctx: { user: typeof UTENTE; req: Request }) => unknown) =>
    (req: Request) =>
      h({ user: UTENTE, req }),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (msg: string, ctx?: unknown) => { stato.avvisi.push({ msg, ctx }); },
    error: (msg: unknown) => { stato.errori.push(String(msg)); },
    info: () => undefined,
    debug: () => undefined,
  },
}));

vi.mock('@/lib/audit', () => ({ writeAudit: () => Promise.resolve() }));

vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: { legal_birth_date: '1990-01-01', role: 'rider' }, error: null }),
        }),
      }),
      update: (patch: unknown) => {
        stato.aggiornamentiProfilo.push(patch);
        throw new Error('il profilo non va toccato con un file arrivato a metà');
      },
    }),
    storage: {
      from: () => ({
        upload: (path: string) => {
          stato.scrittiNelSecchio.push(path);
          return Promise.resolve({ error: null });
        },
        remove: () => Promise.resolve({ error: null }),
        createSignedUrl: () => Promise.resolve({ data: null, error: null }),
      }),
    },
  }),
}));

const { POST } = await import('@/app/api/kyc/upload-document/route');
const carica = POST as unknown as (req: Request) => Promise<Response>;

const CONFINE = 'confine-della-prova';
const TIPO = `multipart/form-data; boundary=${CONFINE}`;
/** L'inizio di un caricamento vero: il tipo di documento, poi il file che si interrompe. */
const INIZIO =
  `--${CONFINE}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nrider_license\r\n` +
  `--${CONFINE}\r\nContent-Disposition: form-data; name="file"; filename="patente.jpg"\r\n` +
  'Content-Type: image/jpeg\r\n\r\n\xff\xd8\xff\xe0 la patente arriva solo a metà';

function richiesta(body: BodyInit): Request {
  return new Request('http://localhost/api/kyc/upload-document', {
    method: 'POST',
    headers: { 'content-type': TIPO },
    body,
    duplex: 'half',
  } as RequestInit);
}

async function siAspettaRiprova(r: Response) {
  expect(r.status, 'un file arrivato a metà non è un guasto del server').toBe(400);
  const corpo = (await r.json()) as { error?: { message?: string } };
  expect(corpo.error?.message ?? '').toMatch(/riprova/i);
  expect(stato.avvisi.some((a) => a.msg.startsWith('[kyc]')), 'nel registro manca la riga [kyc]').toBe(true);
  expect(stato.scrittiNelSecchio).toEqual([]);
  expect(stato.aggiornamentiProfilo).toEqual([]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
  stato.avvisi = [];
  stato.errori = [];
  stato.scrittiNelSecchio = [];
  stato.aggiornamentiProfilo = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('un caricamento di documento interrotto a metà dice «riprova», non 500', () => {
  it('corpo multipart troncato (manca la chiusura): 400 con «riprova» e la riga [kyc] nel registro', async () => {
    let risposta: Response | null = null;
    let lanciata: unknown = null;
    try {
      risposta = await carica(richiesta(INIZIO));
    } catch (e) {
      lanciata = e;
    }
    expect(lanciata, 'la rotta è caduta: Next risponderebbe 500 generico').toBeNull();
    await siAspettaRiprova(risposta!);
  });

  it('la connessione cade mentre il corpo si legge: 400 con «riprova» e la riga [kyc] nel registro', async () => {
    const flusso = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(INIZIO));
        c.error(new TypeError('terminated'));
      },
    });
    let risposta: Response | null = null;
    let lanciata: unknown = null;
    try {
      risposta = await carica(richiesta(flusso));
    } catch (e) {
      lanciata = e;
    }
    expect(lanciata, 'la rotta è caduta: Next risponderebbe 500 generico').toBeNull();
    await siAspettaRiprova(risposta!);
  });
});
