-- =============================================================================
-- «Sito online» ha una definizione sola (ottavo collaudo del pulsante «Genera il mio sito», A2)
-- =============================================================================
-- Gira con gli altri file del banco (tests/sql/harness/run.sh). Non tocca nessuna tabella.
--
-- La regola vive due volte:
--   · in JavaScript, `haLePagine` (lib/agenzia/sito-del-pulsante-conta.ts), che usano il riquadro e /sito;
--   · nel database, il filtro `sito->pagine->0->>percorso IS NOT NULL` di `haIlSitoDelPulsante`, che usa il preventivo.
-- Se le due forme non dicono la stessa cosa, il preventivo dice «ce l'hai già» e il riquadro «nessun sito».
-- Tutte e due si provano sulla stessa tabella di casi: tests/fixtures/sito-online-casi.json. La forma JavaScript la
-- provano tests/unit/agenzia/ottavo-collaudo-il-codice-la-corsa-e-il-sito-online.test.ts (il riquadro e il
-- preventivo) e tests/unit/agenzia/il-sito-del-cliente-e-online.test.ts (le pagine pubbliche /sito e quelle sul
-- dominio del negozio); qui si prova quella del database. (Nono collaudo, A-8: il nome di prima era di un file mai
-- esistito.)
-- =============================================================================

\set casi `cat "$(git rev-parse --show-toplevel 2>/dev/null || pwd)/tests/fixtures/sito-online-casi.json"`
SELECT set_config('mycity.casi_sito_online', :'casi', false) \gset prova_

DO $prova$
DECLARE
  c      jsonb;
  online boolean;
  n      integer := 0;
BEGIN
  FOR c IN SELECT * FROM jsonb_array_elements(current_setting('mycity.casi_sito_online')::jsonb) LOOP
    online := (c->'sito'->'pagine'->0->>'percorso') IS NOT NULL;
    IF online IS DISTINCT FROM (c->>'online')::boolean THEN
      RAISE EXCEPTION 'ROTTA  sito online: per «%» il database dice %, la tabella dei casi dice %', c->>'caso', online, c->>'online';
    END IF;
    n := n + 1;
  END LOOP;
  IF n < 10 THEN
    RAISE EXCEPTION 'ROTTA  sito online: la tabella dei casi ne ha % (ne servono almeno 10: è stata letta?)', n;
  END IF;
  RAISE INFO 'OK  sito online: il database dice come la tabella in tutti i % casi', n;
END $prova$;
