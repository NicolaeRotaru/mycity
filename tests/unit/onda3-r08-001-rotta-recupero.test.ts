/**
 * R08-001 (onda 3) — IL LINK DELLA NUOVA PASSWORD SI APRE DA QUALUNQUE DISPOSITIVO.
 *
 * Il link che Supabase spediva da solo (flusso PKCE, `?code=`) si scambiava solo nel browser che
 * l'aveva chiesto. Ora il server chiede a Supabase il `token_hash` del recupero e lo spedisce con la
 * nostra posta verso /auth/confirm, che lo verifica sul server con `verifyOtp`: nessun cookie del
 * browser di partenza serve più. Qui si chiama la rotta vera con Supabase, Cloudflare e Resend finti.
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
  freno: true,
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
  rateLimitAsync: async () => ({ allowed: stato.freno, remaining: stato.freno ? 1 : 0, retryAfterSec: 120, limit: 5 }),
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
  stato.freno = true;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('R08-001 — POST /api/auth/recupero-password', () => {
  it('spedisce un link /auth/confirm col token_hash del recupero: si apre da qualunque dispositivo', async () => {
    const r = await POST(richiesta({ email: ' Lucia@Esempio.IT ', captchaToken: 'gettone-1' }));
    expect(r.status).toBe(200);
    expect(stato.verificheAntiRobot).toEqual(['gettone-1']);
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

  it('a un’email senza account risponde come alle altre, senza spedire niente', async () => {
    stato.rispostaLink = { data: null, error: Object.assign(new Error('User with this email not found'), { status: 404, code: 'user_not_found' }) };
    const r = await POST(richiesta({ email: 'nessuno@esempio.it', captchaToken: 'g' }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(stato.email).toHaveLength(0);
  });

  it('senza la nostra posta chiede il ripiego PRIMA di spendere il gettone anti-robot', async () => {
    stato.chiave = undefined;
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'gettone-1' }));
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe('RECUPERO_DA_SUPABASE');
    expect(stato.verificheAntiRobot, 'il gettone resta buono per Supabase').toEqual([]);
    expect(stato.generaLink).toEqual([]);
  });

  it('in produzione senza segreto anti-robot chiede il ripiego, senza verificare', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    stato.segretoAntiRobot = undefined;
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'gettone-1' }));
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe('RECUPERO_DA_SUPABASE');
    expect(stato.verificheAntiRobot).toEqual([]);
  });

  it('un gettone anti-robot rifiutato ferma tutto, col motivo', async () => {
    stato.antiRobot = { ok: false, reason: 'CAPTCHA non valido' };
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'falso' }));
    expect(r.status).toBe(400);
    expect((await r.json()).error.message).toBe('CAPTCHA non valido');
    expect(stato.generaLink).toEqual([]);
  });

  it('troppi link chiesti: 429 con i minuti da aspettare, senza spedire', async () => {
    stato.freno = false;
    const r = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g' }));
    expect(r.status).toBe(429);
    expect((await r.json()).error.message).toMatch(/Riprova fra 2 minuti/);
    expect(stato.email).toHaveLength(0);
  });

  it('se la posta non parte si ripiega su Supabase; col CAPTCHA di Supabase acceso si dice di riprovare', async () => {
    stato.esitoEmail = { ok: false, error: 'resend giù' };
    const r1 = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g1' }));
    expect(r1.status).toBe(503);
    expect((await r1.json()).error.code).toBe('RECUPERO_DA_SUPABASE');

    vi.stubEnv('CAPTCHA_SU_SUPABASE_ACCESO', 'true');
    const r2 = await POST(richiesta({ email: 'lucia@esempio.it', captchaToken: 'g2' }));
    expect(r2.status).toBe(502);
    const corpo = await r2.json();
    expect(corpo.error.code).not.toBe('RECUPERO_DA_SUPABASE');
    expect(corpo.error.message).toMatch(/Riprova fra qualche minuto/);
  });

  it('un’email scritta male non arriva a Supabase', async () => {
    const r = await POST(richiesta({ email: 'non-una-email', captchaToken: 'g' }));
    expect(r.status).toBe(400);
    expect(stato.generaLink).toEqual([]);
  });
});
