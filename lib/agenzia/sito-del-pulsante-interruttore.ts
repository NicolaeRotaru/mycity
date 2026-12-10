/**
 * L'INTERRUTTORE: IL SITO DEL PULSANTE CONTA COME SITO DEL NEGOZIO? — ottavo collaudo, 10/12/2026.
 *
 * Il pulsante «Genera il mio sito» (migrazione 999zt) mette online un sito del negozio. In attesa di Nicola quel sito
 * conta come sito del negozio dappertutto: pagina «Sito web», link pubblico del preventivo, «La tua attività su 12
 * voci», Analisi, offerta su misura. Conta anche quando il negozio ne scrive l'indirizzo in «I tuoi canali».
 *
 * Se Nicola dice di no, qui `true` diventa `false`, e basta questa riga. Ogni schermata torna a guardare solo il
 * sito del negozio. Il riquadro del pulsante continua a dire «Il tuo sito è online», perché è vero.
 *
 * Sta in un file da solo perché le prove possano spegnerlo davvero. Tutti lo leggono da qui, anche le funzioni di
 * lib/agenzia/sito-del-pulsante-conta.ts: spento qui, è spento per tutti.
 */
export const IL_SITO_DEL_PULSANTE_CONTA = true;
