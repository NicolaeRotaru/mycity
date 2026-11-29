import { DOMINIO_MYCITY } from '@/lib/contatti-pubblici';

/**
 * La pagina «Questo sito non c'è» dei siti dei clienti. Sta da sola perché la usa anche il portiere (middleware.ts),
 * che non può caricare niente che parli col database.
 */
export const PAGINA_SITO_NON_TROVATO = `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Sito non trovato</title><style>body{margin:0;font:1rem/1.6 system-ui,sans-serif;background:#FBF7F2;color:#2C2A28;display:grid;place-items:center;min-height:100vh;padding:21px;text-align:center}a{color:#C0492C}</style></head><body><main><h1>Questo sito non c'è</h1><p>L'indirizzo è sbagliato, oppure il sito non è ancora pronto.</p><p><a href="https://${DOMINIO_MYCITY}/">Vai a MyCity</a></p></main></body></html>`;

export const INTESTAZIONI_NON_TROVATO = { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } as const;
