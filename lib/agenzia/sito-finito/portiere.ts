import { NextResponse, type NextRequest } from 'next/server';
import { percorsoDelSitoSulSuoIndirizzo } from './dominio';
import { INTESTAZIONI_NON_TROVATO, PAGINA_SITO_NON_TROVATO } from './non-trovato';

/**
 * 29/11/2026 — Cosa risponde l'indirizzo tutto suo di un cliente (raquel-cafe.vercel.app), nel portiere:
 *  - i caratteri e i disegni del sito (`/siti/…`) passano così come sono;
 *  - la home e le pagine di un pezzo solo (`/il-locale`) vanno alla rotta del sito, `/sito-del-dominio/…`;
 *  - tutto il resto del marketplace (carrello, accesso, admin, vetrine) lì non esiste: «Questo sito non c'è».
 * Le rotte `/api/` e i file di Next (`/_next/`) il portiere non li vede (vedi `config.matcher` in middleware.ts).
 */
export function portaDelSitoCliente(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith('/siti/')) return NextResponse.next();
  const percorso = percorsoDelSitoSulSuoIndirizzo(pathname);
  if (percorso === null) return new NextResponse(PAGINA_SITO_NON_TROVATO, { status: 404, headers: INTESTAZIONI_NON_TROVATO });
  const dove = req.nextUrl.clone();
  dove.pathname = `/sito-del-dominio${percorso === '/' ? '' : percorso}`;
  return NextResponse.rewrite(dove);
}
