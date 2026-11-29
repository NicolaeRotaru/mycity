/**
 * R08-001 (onda 3) — IL LINK DELLA NUOVA PASSWORD SI APRE DA QUALUNQUE DISPOSITIVO.
 *
 * Il link che Supabase spediva da solo (flusso PKCE, `?code=`) si scambiava solo nel browser che
 * l'aveva chiesto. Ora il server chiede a Supabase il `token_hash` del recupero e lo spedisce con la
 * nostra posta verso /auth/confirm, che lo verifica sul server con `verifyOtp`: nessun cookie del
 * browser di partenza serve più. Qui si chiama la rotta vera con Supabase, Cloudflare e Resend finti.
 *
 * Collaudo dell'onda 3: il freno per email conta solo dopo il controllo anti-robot superato, e il
 * link si prepara DOPO la risposta (stessi tempi con e senza account). I lavori dopo la risposta
 * qui si raccolgono e si fanno girare a mano, per vedere cosa succede prima e dopo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const stato = vi.hoisted(() => ({
  chiave: 'chiave-resend' as string | undefined,
  mittente: 'MyCity <ciao@mycity.test>' as string | undefined,
  segretoAntiRobot: 'segreto' as string | undefined,
  antiRobot: { ok: true } as { ok: true } | { ok: false; reason: string },
  verificheAntiRobot: [] as Array<string | null | undefined>,
  generaLink: [] as Array<{ type: string; email: string }>,
  rispostaLink: { data: { properties: { hashed_token: 'abc123def456abc123def456' } }, error: null } as {
    data: unknown;
    error: unknown;
  },
  email: [] as Array<{ to: string; subject: string; html: string; text?: string }>,
  esitoEmail: { ok: true, id: 'e1' } as { ok: true; id: string } | { ok: false; error: string },
  /** Le chiavi dei freni consultati, in ordine, e quelle chiuse. */
  freni: [] as string[],
  chiusi: new Set<string>(),
  lavori: [] as Array<() => Promise<void>>,
  errori: [] as string[],
}));

vi.mock('@/lib/env', async (originale) => {
  const vero = (await originale()) as { env: Record<string, unknown> };
  return {
    ...vero,
    env: {
      ...vero.env,
      resendKey: () => stato.chiave,
      resendFrom: () => stato.mittente,
      turnstileSecretKey: () => stato.segretoAntiRobot,
      appUrl: () => 'https://mycity.test',
    },
  };
});
vi.mock('@/lib/captcha', () => ({
  verifyTurnstileToken: async (gettone: string | null | undefined) => {
    stato.verificheAntiRobot.push(gettone);
    return stato.antiRobot;
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  getClientIp: () => '203.0.113.7',
  rateLimitAsync: async ({ key }: { key: string }) => {
    stato.freni.push(key);
    const chiuso = [...stato.chiusi].some((p) => key.startsWith(p));
    return { allowed: !chiuso, remaining: chiuso ? 0 : 1, retryAfterSec: 120, limit: 5 };
  },
}));
vi.mock('@/lib/api/dopo-la-risposta', () => ({
  dopoLaRisposta: (lavoro: () => Promise<void>) => { stato.lavori.push(lavoro); },
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: () => undefined, info: () => undefined, error: (m: string) => { stato.errori.push(m); } },
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    auth: {
      admin: {
        generateLink: async (p: { type: string; email: string }) => {
          stato.generaLink.push(p);
          return stato.rispostaLink;
        },
      },
    },
  }),
}));
vi.mock('@/lib/email/client', () => ({
  sendEmail: async (e: { to: string; subject: string; html: string; text?: string }) => {
    stato.email.push(e);
    return stato.esitoEmail;
  },
}));

const { POST } = await import('@/app/api/auth/recupero-password/route');
const { leggiLinkDiConferma } = await import('@/lib/auth/link-email');

function richiesta(corpo: unknown): Request {
  return new Request('https://mycity.test/api/auth/recupero-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
}

async function dopoLaRispostaGirano() {
  const lavori = stato.lavori.splice(0);
  for (const l of lavori) await l();
}

beforeEach(() => {
  stato.chiave = 'chiave-resend';
  stato.mittente = 'MyCity <ciao@mycity.test>';
  stato.segretoAntiRobot = 'segreto';
  stato.antiRobot = { ok: true };
  stato.verificheAntiRobot = [];
  stato.generaLink = [];
  stato.rispostaLink = { data: { properties: { hashed_token: 'abc123def456abc123def456' } }, error: null };
  stato.email = [];
  stato.esitoEmail = { ok: true, id: 'e1' };
  stato.freni = [];
  stato.chiusi = new Set();
  stato.lavori = [];
  stato.errori = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('R08-001 — POST /api/auth/recupero-password', () => {
  it('spedisce (dopo la risposta) un link /auth/confirm col token_hash del recupero', async () => {
    const r = await POST(richiesta({ email: ' Lucia@Esempio.IT ', captchaToken: 'gettone-1' }));
    expect(r.status).toBe(200);
    expect(stato.verificheAntiRobot).toEqual(['gettone-1']);
    expect(stato.generaLink, 'il link si prepara dopo la risposta, non prima').toEqual([]);

    await dopoLaRispostaGirano();
    expect(stato.generaLink).toEqual([{ type: 'recovery', email: 'lucia@esempio.it' }]);
    expect(stato.email).toHaveLength(1);
    const posta = stato.email[0];
    expect(posta.to).toBe('lucia@esempio.it');
    const link = /https:\/\/mycity\.test\/auth\/confirm\?[^\s"<]+/.exec(posta.text ?? '')?.[0];
    expect(link, 'il testo dell’email deve portare il link a /auth/confirm').toBeTruthy();
    const letto = leggiLinkDiConferma(new URL(link!).searchParams);
    expect(letto).toEqual({ valido: true, tokenHash: 'abc123def456abc123def456', tipo: 'recovery', next: '/reset-password' });
    expect(posta.html).toContain('href="https://mycity.test/auth/confirm?token_hash=abc123def456abc123def456&amp;type=recovery');
    expect(posta.html).not.toMatch(/[?&]code=/);
  });

  it('con o senza account la risposta è la stessa, e arriva prima di chiedere a Supabase', async () => {
    const conAccount = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g' }));
    stato.rispostaLink = { data: null, error: Object.assign(new Error('User with this email not found'), { status: 404, code: 'user_not_found' }) };
    const senza = await POST(richiesta({ email: 'nessuno@esempio.it', captchaToken: 'g' }));
    expect([conAccount.status, senza.status]).toEqual([200, 200]);
    expect(await senza.json()).toEqual(await conAccount.json());
    expect(stato.generaLink, 'nessuna domanda a Supabase prima della risposta').toEqual([]);
    stato.rispostaLink = { data: null, error: Object.assign(new Error('User with this email not found'), { status: 404, code: 'user_not_found' }) };
    await dopoLaRispostaGirano();
    expect(stato.email).toHaveLength(0);
    expect(stato.errori, 'un’email senza account non è un guasto').toEqual([]);
  });

  it('il gettone falso non consuma il freno per email (non si chiude fuori la vittima)', async () => {
    stato.antiRobot = { ok: false, reason: 'CAPTCHA non valido' };
    const r = await POST(richiesta({ email: 'vittima@esempio.it', captchaToken: 'falso' }));
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toBe('CAPTCHA non valido');
    expect(stato.freni.filter((k) => k.startsWith('recupero-password-email:')), 'freno per email consumato senza captcha').toEqual([]);
    expect(stato.freni).toEqual(['recupero-password:203.0.113.7']);
    expect(stato.lavori).toEqual([]);
  });

  it('il freno per email conta solo dopo l’anti-robot superato', async () => {
    await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g' }));
    expect(stato.freni).toEqual(['recupero-password:203.0.113.7', 'recupero-password-email:lucia@esempio.it']);
  });

  it('senza la nostra posta chiede il ripiego PRIMA di spendere il gettone anti-robot', async () => {
    stato.chiave = undefined;
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'gettone-1' }));
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe('RECUPERO_DA_SUPABASE');
    expect(stato.verificheAntiRobot, 'il gettone resta buono per Supabase').toEqual([]);
    expect(stato.lavori).toEqual([]);
  });

  it('in produzione senza segreto anti-robot chiede il ripiego, senza verificare', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    stato.segretoAntiRobot = undefined;
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'gettone-1' }));
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe('RECUPERO_DA_SUPABASE');
    expect(stato.verificheAntiRobot).toEqual([]);
  });

  it('troppi link dalla stessa rete o alla stessa casella: 429 coi minuti, niente spedito', async () => {
    stato.chiusi.add('recupero-password:');
    const daRete = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g' }));
    expect(daRete.status).toBe(429);
    expect((await daRete.json()).error.message).toMatch(/Riprova fra 2 minuti/);
    expect(stato.verificheAntiRobot).toEqual([]);

    stato.chiusi = new Set(['recupero-password-email:']);
    const allaCasella = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g' }));
    expect(allaCasella.status).toBe(429);
    expect(stato.lavori).toEqual([]);
  });

  it('se la posta non parte dopo la risposta, resta nei registri come errore', async () => {
    stato.esitoEmail = { ok: false, error: 'resend giù' };
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g' }));
    expect(r.status).toBe(200);
    await dopoLaRispostaGirano();
    expect(stato.errori).toEqual(['[recupero-password] email del link non partita']);
  });

  it('un’email scritta male non arriva a Supabase', async () => {
    const r = await POST(richiesta({ email: 'non-una-email', captchaToken: 'g' }));
    expect(r.status).toBe(400);
    expect(stato.lavori).toEqual([]);
  });
});
