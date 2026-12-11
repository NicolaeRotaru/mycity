import { indirizzoPubblico } from '@/lib/env';

/**
 * 11/12/2026 — IL SITO SI PRESENTAVA A GOOGLE CON DUE NOMI DIVERSI.
 *
 * I dati strutturati del layout (OnlineStore) dicevano «MyCity Piacenza»,
 * l'anteprima dei link (openGraph siteName) diceva «MyCity», e la home non
 * aveva nessuna etichetta WebSite: Google, per scegliere il nome da mostrare
 * sopra il risultato, legge proprio quell'etichetta sulla home. Senza, il nome
 * lo indovina lui dal titolo o dal dominio («mycity-phi.vercel.app»).
 *
 * Adesso il nome del sito ha UNA casa sola, questo file: il WebSite della home,
 * l'OnlineStore del layout e il siteName di openGraph leggono da qui.
 *  - `NOME_DEL_SITO` è il nome corto, quello che vogliamo vedere sopra il risultato.
 *  - `NOME_DEL_SITO_ESTESO` è la variante con la città, dichiarata come
 *    `alternateName`: è quella che usano i titoli delle pagine.
 *
 * Niente SearchAction (la casella di ricerca dentro il risultato): Google l'ha
 * tolta dai risultati a fine 2024, aggiungerla oggi è markup che non fa niente.
 */
export const NOME_DEL_SITO = 'MyCity';
export const NOME_DEL_SITO_ESTESO = 'MyCity Piacenza';

/** L'indirizzo pubblico del sito: stessa fonte del canonical, mai una copia del ripiego. */
function indirizzoDelSito(url?: string): string {
  return url ?? indirizzoPubblico().url;
}

/** Chi chiama può passare l'indirizzo già calcolato (il layout passa APP_URL). */
type Opzioni = { url?: string };

/**
 * L'etichetta WebSite per la home: è il segnale che Google usa per il nome del sito.
 * Va solo sulla home (app/page.tsx), non in ogni pagina.
 */
export function datiStrutturatiDelSito({ url }: Opzioni = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: NOME_DEL_SITO,
    alternateName: NOME_DEL_SITO_ESTESO,
    url: indirizzoDelSito(url),
    inLanguage: 'it-IT',
  } as const;
}

/**
 * L'etichetta OnlineStore che il layout mette su ogni pagina: chi è il negozio
 * online e dove serve. Stesso nome e stesso indirizzo del WebSite.
 */
export function datiStrutturatiDelNegozioOnline({ url }: Opzioni = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'OnlineStore',
    name: NOME_DEL_SITO,
    alternateName: NOME_DEL_SITO_ESTESO,
    // Senza `url` lo schema descrive un negozio senza indirizzo: Google non sa a
    // quale sito attaccarlo. Stessa fonte del canonical, mai una copia a parte.
    url: indirizzoDelSito(url),
    description: 'Marketplace dei negozi locali di Piacenza con consegna a domicilio.',
    areaServed: {
      '@type': 'City',
      name: 'Piacenza',
      address: { '@type': 'PostalAddress', addressLocality: 'Piacenza', addressRegion: 'PC', addressCountry: 'IT' },
    },
  } as const;
}
