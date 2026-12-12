// AUTO-GENERATO da scripts/gen-db-types.mjs — NON modificare a mano.
// Fonte: migrations/*.sql. Rigenerare con: node scripts/gen-db-types.mjs
// Sostituto offline di `supabase gen types` (no DB access richiesto).
// CAVEAT: riflette le migrations, non modifiche manuali via dashboard.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      abandoned_carts: {
        Row: {
          user_id: string;
          cart_data: Json;
          cart_total: number;
          last_activity: string;
          recovery_email_sent_at: string | null;
          recovered: boolean;
          recovered_at: string | null;
        };
        Insert: {
          user_id: string;
          cart_data: Json;
          cart_total?: number;
          last_activity?: string;
          recovery_email_sent_at?: string | null;
          recovered?: boolean;
          recovered_at?: string | null;
        };
        Update: {
          user_id?: string;
          cart_data?: Json;
          cart_total?: number;
          last_activity?: string;
          recovery_email_sent_at?: string | null;
          recovered?: boolean;
          recovered_at?: string | null;
        };
        Relationships: [];
      };
      abbonamenti_servizi: {
        Row: {
          id: string;
          seller_id: string;
          fascia: string;
          canone_centesimi: number;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          stato: string;
          rinnovo_il: string | null;
          creato_il: string;
          aggiornato_il: string;
          origine: string;
        };
        Insert: {
          id?: string;
          seller_id: string;
          fascia: string;
          canone_centesimi: number;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          stato: string;
          rinnovo_il?: string | null;
          creato_il?: string;
          aggiornato_il?: string;
          origine?: string;
        };
        Update: {
          id?: string;
          seller_id?: string;
          fascia?: string;
          canone_centesimi?: number;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          stato?: string;
          rinnovo_il?: string | null;
          creato_il?: string;
          aggiornato_il?: string;
          origine?: string;
        };
        Relationships: [];
      };
      achievements: {
        Row: {
          id: string;
          title: string;
          description: string;
          icon: string;
          points_reward: number;
          tier: string;
          target_role: string | null;
          sort_order: number;
        };
        Insert: {
          id: string;
          title: string;
          description: string;
          icon: string;
          points_reward?: number;
          tier?: string;
          target_role?: string | null;
          sort_order?: number;
        };
        Update: {
          id?: string;
          title?: string;
          description?: string;
          icon?: string;
          points_reward?: number;
          tier?: string;
          target_role?: string | null;
          sort_order?: number;
        };
        Relationships: [];
      };
      activity_events: {
        Row: {
          id: string;
          category: string;
          event_type: string;
          action: string | null;
          summary: string | null;
          actor_id: string | null;
          user_id: string | null;
          anon_id: string | null;
          session_id: string | null;
          target_table: string | null;
          target_id: string | null;
          path: string | null;
          referrer: string | null;
          ip: string | null;
          user_agent: string | null;
          device_type: string | null;
          browser: string | null;
          os: string | null;
          country: string | null;
          city: string | null;
          is_bot: boolean;
          metadata: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          category: string;
          event_type: string;
          action?: string | null;
          summary?: string | null;
          actor_id?: string | null;
          user_id?: string | null;
          anon_id?: string | null;
          session_id?: string | null;
          target_table?: string | null;
          target_id?: string | null;
          path?: string | null;
          referrer?: string | null;
          ip?: string | null;
          user_agent?: string | null;
          device_type?: string | null;
          browser?: string | null;
          os?: string | null;
          country?: string | null;
          city?: string | null;
          is_bot?: boolean;
          metadata?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          category?: string;
          event_type?: string;
          action?: string | null;
          summary?: string | null;
          actor_id?: string | null;
          user_id?: string | null;
          anon_id?: string | null;
          session_id?: string | null;
          target_table?: string | null;
          target_id?: string | null;
          path?: string | null;
          referrer?: string | null;
          ip?: string | null;
          user_agent?: string | null;
          device_type?: string | null;
          browser?: string | null;
          os?: string | null;
          country?: string | null;
          city?: string | null;
          is_bot?: boolean;
          metadata?: Json | null;
          created_at?: string;
        };
        Relationships: [];
      };
      agenti: {
        Row: {
          user_id: string;
          email: string;
          invito_id: string | null;
          attivo: boolean;
          creato_il: string;
          sospeso_il: string | null;
        };
        Insert: {
          user_id: string;
          email: string;
          invito_id?: string | null;
          attivo?: boolean;
          creato_il?: string;
          sospeso_il?: string | null;
        };
        Update: {
          user_id?: string;
          email?: string;
          invito_id?: string | null;
          attivo?: boolean;
          creato_il?: string;
          sospeso_il?: string | null;
        };
        Relationships: [];
      };
      ai_spend_daily: {
        Row: {
          giorno: string;
          cents: number;
          updated_at: string;
        };
        Insert: {
          giorno: string;
          cents?: number;
          updated_at?: string;
        };
        Update: {
          giorno?: string;
          cents?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      analisi_negozi: {
        Row: {
          id_attivita: string;
          sito: Json | null;
          sito_il: string | null;
          sito_tentato_il: string | null;
          canali: Json | null;
          canali_il: string | null;
          canali_richiesti_il: string | null;
          aggiornata_il: string;
        };
        Insert: {
          id_attivita: string;
          sito?: Json | null;
          sito_il?: string | null;
          sito_tentato_il?: string | null;
          canali?: Json | null;
          canali_il?: string | null;
          canali_richiesti_il?: string | null;
          aggiornata_il?: string;
        };
        Update: {
          id_attivita?: string;
          sito?: Json | null;
          sito_il?: string | null;
          sito_tentato_il?: string | null;
          canali?: Json | null;
          canali_il?: string | null;
          canali_richiesti_il?: string | null;
          aggiornata_il?: string;
        };
        Relationships: [];
      };
      attivita_archiviate: {
        Row: {
          id: string;
          id_attivita: string;
          archiviata_il: string;
          archiviata_da: string | null;
          motivo: string;
          nota: string | null;
          accesso_bloccato_prima: boolean;
          contanti_fermati: Json;
          riaperta_il: string | null;
          riaperta_da: string | null;
          persona_tolta_il: string | null;
        };
        Insert: {
          id?: string;
          id_attivita: string;
          archiviata_il?: string;
          archiviata_da?: string | null;
          motivo: string;
          nota?: string | null;
          accesso_bloccato_prima?: boolean;
          contanti_fermati?: Json;
          riaperta_il?: string | null;
          riaperta_da?: string | null;
          persona_tolta_il?: string | null;
        };
        Update: {
          id?: string;
          id_attivita?: string;
          archiviata_il?: string;
          archiviata_da?: string | null;
          motivo?: string;
          nota?: string | null;
          accesso_bloccato_prima?: boolean;
          contanti_fermati?: Json;
          riaperta_il?: string | null;
          riaperta_da?: string | null;
          persona_tolta_il?: string | null;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          actor_id: string | null;
          action: string;
          target_table: string | null;
          target_id: string | null;
          metadata: Json | null;
          ip: string | null;
          user_agent: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id?: string | null;
          action: string;
          target_table?: string | null;
          target_id?: string | null;
          metadata?: Json | null;
          ip?: string | null;
          user_agent?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          actor_id?: string | null;
          action?: string;
          target_table?: string | null;
          target_id?: string | null;
          metadata?: Json | null;
          ip?: string | null;
          user_agent?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      bozze_sito: {
        Row: {
          id_attivita: string;
          bozza: Json;
          origine: string;
          ricevuta_il: string;
        };
        Insert: {
          id_attivita: string;
          bozza: Json;
          origine?: string;
          ricevuta_il?: string;
        };
        Update: {
          id_attivita?: string;
          bozza?: Json;
          origine?: string;
          ricevuta_il?: string;
        };
        Relationships: [];
      };
      cashback_campaigns: {
        Row: {
          id: string;
          name: string;
          description: string | null;
          trigger_event: string;
          target_category_id: string | null;
          bonus_points: number;
          valid_hours: number;
          starts_at: string;
          ends_at: string;
          min_order_cents: number;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          trigger_event: string;
          target_category_id?: string | null;
          bonus_points?: number;
          valid_hours?: number;
          starts_at?: string;
          ends_at?: string;
          min_order_cents?: number;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
          trigger_event?: string;
          target_category_id?: string | null;
          bonus_points?: number;
          valid_hours?: number;
          starts_at?: string;
          ends_at?: string;
          min_order_cents?: number;
          status?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      cashback_redemptions: {
        Row: {
          campaign_id: string;
          user_id: string;
          order_id: string | null;
          points_awarded: number;
          awarded_at: string;
        };
        Insert: {
          campaign_id: string;
          user_id: string;
          order_id?: string | null;
          points_awarded: number;
          awarded_at?: string;
        };
        Update: {
          campaign_id?: string;
          user_id?: string;
          order_id?: string | null;
          points_awarded?: number;
          awarded_at?: string;
        };
        Relationships: [];
      };
      catalog_ai_jobs: {
        Row: {
          id: string;
          seller_id: string;
          operation: string;
          status: string;
          batch_id: string | null;
          target_lang: string | null;
          total: number;
          results: Json;
          error: string | null;
          created_at: string;
          updated_at: string;
          applicazione_finita_il: string | null;
        };
        Insert: {
          id?: string;
          seller_id: string;
          operation: string;
          status?: string;
          batch_id?: string | null;
          target_lang?: string | null;
          total?: number;
          results?: Json;
          error?: string | null;
          created_at?: string;
          updated_at?: string;
          applicazione_finita_il?: string | null;
        };
        Update: {
          id?: string;
          seller_id?: string;
          operation?: string;
          status?: string;
          batch_id?: string | null;
          target_lang?: string | null;
          total?: number;
          results?: Json;
          error?: string | null;
          created_at?: string;
          updated_at?: string;
          applicazione_finita_il?: string | null;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          slug: string;
          name: string;
          parent_id: string | null;
          icon: string | null;
          created_at: string | null;
          sort_order: number;
          featured: boolean;
          image_url: string | null;
          richiede_dichiarazioni_alimentari: boolean;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          parent_id?: string | null;
          icon?: string | null;
          created_at?: string | null;
          sort_order?: number;
          featured?: boolean;
          image_url?: string | null;
          richiede_dichiarazioni_alimentari?: boolean;
        };
        Update: {
          id?: string;
          slug?: string;
          name?: string;
          parent_id?: string | null;
          icon?: string | null;
          created_at?: string | null;
          sort_order?: number;
          featured?: boolean;
          image_url?: string | null;
          richiede_dichiarazioni_alimentari?: boolean;
        };
        Relationships: [];
      };
      clienti_da_visitare: {
        Row: {
          osm: string;
          nome: string;
          tipo: string | null;
          segmento: string | null;
          indirizzo: string | null;
          telefono: string | null;
          sito: string | null;
          lat: number | null;
          lon: number | null;
          distanza_m: number | null;
          punteggio: number | null;
          perche: string | null;
          offerta: string | null;
          mappa: string | null;
          dossier: string | null;
          settimana: string | null;
          in_fila: boolean;
          visto_il: string;
          creato_il: string;
          prenotata_da: string | null;
          prenotata_il: string | null;
          stato: string;
          stato_da: string | null;
          stato_il: string | null;
        };
        Insert: {
          osm: string;
          nome: string;
          tipo?: string | null;
          segmento?: string | null;
          indirizzo?: string | null;
          telefono?: string | null;
          sito?: string | null;
          lat?: number | null;
          lon?: number | null;
          distanza_m?: number | null;
          punteggio?: number | null;
          perche?: string | null;
          offerta?: string | null;
          mappa?: string | null;
          dossier?: string | null;
          settimana?: string | null;
          in_fila?: boolean;
          visto_il?: string;
          creato_il?: string;
          prenotata_da?: string | null;
          prenotata_il?: string | null;
          stato?: string;
          stato_da?: string | null;
          stato_il?: string | null;
        };
        Update: {
          osm?: string;
          nome?: string;
          tipo?: string | null;
          segmento?: string | null;
          indirizzo?: string | null;
          telefono?: string | null;
          sito?: string | null;
          lat?: number | null;
          lon?: number | null;
          distanza_m?: number | null;
          punteggio?: number | null;
          perche?: string | null;
          offerta?: string | null;
          mappa?: string | null;
          dossier?: string | null;
          settimana?: string | null;
          in_fila?: boolean;
          visto_il?: string;
          creato_il?: string;
          prenotata_da?: string | null;
          prenotata_il?: string | null;
          stato?: string;
          stato_da?: string | null;
          stato_il?: string | null;
        };
        Relationships: [];
      };
      cms_pages: {
        Row: {
          slug: string;
          title: string;
          sections: Json;
          status: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          slug: string;
          title?: string;
          sections?: Json;
          status?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          slug?: string;
          title?: string;
          sections?: Json;
          status?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      cod_checkout_attempts: {
        Row: {
          chiave: string;
          user_id: string;
          order_ids: Json;
          created_at: string;
        };
        Insert: {
          chiave: string;
          user_id: string;
          order_ids?: Json;
          created_at?: string;
        };
        Update: {
          chiave?: string;
          user_id?: string;
          order_ids?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      cod_reconciliations: {
        Row: {
          id: string;
          rider_id: string;
          for_date: string;
          expected_cents: number;
          collected_cents: number;
          delta_cents: number | null;
          status: string;
          notes: string | null;
          reviewed_by: string | null;
          reviewed_at: string | null;
          created_at: string | null;
          remitted_at: string | null;
          remitted_by: string | null;
        };
        Insert: {
          id?: string;
          rider_id: string;
          for_date: string;
          expected_cents?: number;
          collected_cents?: number;
          delta_cents?: number | null;
          status?: string;
          notes?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string | null;
          remitted_at?: string | null;
          remitted_by?: string | null;
        };
        Update: {
          id?: string;
          rider_id?: string;
          for_date?: string;
          expected_cents?: number;
          collected_cents?: number;
          delta_cents?: number | null;
          status?: string;
          notes?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string | null;
          remitted_at?: string | null;
          remitted_by?: string | null;
        };
        Relationships: [];
      };
      collaboratori_del_negozio: {
        Row: {
          id: string;
          seller_id: string;
          email: string;
          collaboratore_id: string | null;
          stato: string;
          invitato_il: string;
          accettato_il: string | null;
        };
        Insert: {
          id?: string;
          seller_id: string;
          email: string;
          collaboratore_id?: string | null;
          stato?: string;
          invitato_il?: string;
          accettato_il?: string | null;
        };
        Update: {
          id?: string;
          seller_id?: string;
          email?: string;
          collaboratore_id?: string | null;
          stato?: string;
          invitato_il?: string;
          accettato_il?: string | null;
        };
        Relationships: [];
      };
      consent_log: {
        Row: {
          id: string;
          user_id: string | null;
          anon_id: string | null;
          categoria: string;
          valore: boolean;
          versione_testo: string | null;
          ip: string | null;
          user_agent: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          anon_id?: string | null;
          categoria: string;
          valore: boolean;
          versione_testo?: string | null;
          ip?: string | null;
          user_agent?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          anon_id?: string | null;
          categoria?: string;
          valore?: boolean;
          versione_testo?: string | null;
          ip?: string | null;
          user_agent?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      contact_messages: {
        Row: {
          id: string;
          name: string;
          email: string;
          subject: string;
          message: string;
          status: string;
          user_id: string | null;
          admin_notes: string | null;
          handled_by: string | null;
          handled_at: string | null;
          ip: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          email: string;
          subject?: string;
          message: string;
          status?: string;
          user_id?: string | null;
          admin_notes?: string | null;
          handled_by?: string | null;
          handled_at?: string | null;
          ip?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          email?: string;
          subject?: string;
          message?: string;
          status?: string;
          user_id?: string | null;
          admin_notes?: string | null;
          handled_by?: string | null;
          handled_at?: string | null;
          ip?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      conversations: {
        Row: {
          id: string;
          buyer_id: string | null;
          seller_id: string | null;
          last_message_at: string;
          last_message_preview: string | null;
          buyer_unread_count: number;
          seller_unread_count: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          buyer_id?: string | null;
          seller_id?: string | null;
          last_message_at?: string;
          last_message_preview?: string | null;
          buyer_unread_count?: number;
          seller_unread_count?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          buyer_id?: string | null;
          seller_id?: string | null;
          last_message_at?: string;
          last_message_preview?: string | null;
          buyer_unread_count?: number;
          seller_unread_count?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      coupon_redemptions: {
        Row: {
          id: string;
          coupon_id: string;
          user_id: string;
          claimed_at: string;
          released_at: string | null;
        };
        Insert: {
          id?: string;
          coupon_id: string;
          user_id: string;
          claimed_at?: string;
          released_at?: string | null;
        };
        Update: {
          id?: string;
          coupon_id?: string;
          user_id?: string;
          claimed_at?: string;
          released_at?: string | null;
        };
        Relationships: [];
      };
      coupons: {
        Row: {
          id: string;
          code: string;
          type: string;
          value: number;
          min_subtotal: number | null;
          max_uses: number | null;
          uses_count: number | null;
          first_order_only: boolean | null;
          expires_at: string | null;
          active: boolean | null;
          description: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          code: string;
          type: string;
          value?: number;
          min_subtotal?: number | null;
          max_uses?: number | null;
          uses_count?: number | null;
          first_order_only?: boolean | null;
          expires_at?: string | null;
          active?: boolean | null;
          description?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          code?: string;
          type?: string;
          value?: number;
          min_subtotal?: number | null;
          max_uses?: number | null;
          uses_count?: number | null;
          first_order_only?: boolean | null;
          expires_at?: string | null;
          active?: boolean | null;
          description?: string | null;
          created_at?: string | null;
        };
        Relationships: [];
      };
      cron_heartbeats: {
        Row: {
          name: string;
          last_run_at: string;
        };
        Insert: {
          name: string;
          last_run_at?: string;
        };
        Update: {
          name?: string;
          last_run_at?: string;
        };
        Relationships: [];
      };
      daily_drops: {
        Row: {
          id: string;
          product_id: string;
          drop_date: string;
          discount_percent: number;
          original_price: number;
          drop_price: number;
          headline: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          drop_date: string;
          discount_percent: number;
          original_price: number;
          drop_price: number;
          headline?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          product_id?: string;
          drop_date?: string;
          discount_percent?: number;
          original_price?: number;
          drop_price?: number;
          headline?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      daily_stories: {
        Row: {
          id: string;
          seller_id: string;
          feature_date: string;
          title: string;
          body: string;
          image_url: string | null;
          cta_label: string | null;
          cta_url: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          seller_id: string;
          feature_date: string;
          title: string;
          body: string;
          image_url?: string | null;
          cta_label?: string | null;
          cta_url?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          seller_id?: string;
          feature_date?: string;
          title?: string;
          body?: string;
          image_url?: string | null;
          cta_label?: string | null;
          cta_url?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      debiti_dei_negozi: {
        Row: {
          id: string;
          seller_id: string;
          order_id: string;
          chiave: string;
          importo_cents: number;
          motivo: string;
          created_at: string;
          saldato_il: string | null;
        };
        Insert: {
          id?: string;
          seller_id: string;
          order_id: string;
          chiave: string;
          importo_cents: number;
          motivo: string;
          created_at?: string;
          saldato_il?: string | null;
        };
        Update: {
          id?: string;
          seller_id?: string;
          order_id?: string;
          chiave?: string;
          importo_cents?: number;
          motivo?: string;
          created_at?: string;
          saldato_il?: string | null;
        };
        Relationships: [];
      };
      disputes: {
        Row: {
          id: string;
          order_id: string;
          opener_id: string | null;
          against_id: string | null;
          reason: string;
          description: string;
          status: string;
          resolution_notes: string | null;
          resolved_by: string | null;
          resolved_at: string | null;
          refund_cents: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          opener_id?: string | null;
          against_id?: string | null;
          reason: string;
          description: string;
          status?: string;
          resolution_notes?: string | null;
          resolved_by?: string | null;
          resolved_at?: string | null;
          refund_cents?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          order_id?: string;
          opener_id?: string | null;
          against_id?: string | null;
          reason?: string;
          description?: string;
          status?: string;
          resolution_notes?: string | null;
          resolved_by?: string | null;
          resolved_at?: string | null;
          refund_cents?: number | null;
          created_at?: string;
        };
        Relationships: [];
      };
      email_queue: {
        Row: {
          id: string;
          user_id: string;
          template: string;
          send_at: string;
          sent_at: string | null;
          cancelled_at: string | null;
          metadata: Json | null;
          created_at: string;
          claimed_at: string | null;
          attempts: number;
          last_error: string | null;
          scade_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          template: string;
          send_at: string;
          sent_at?: string | null;
          cancelled_at?: string | null;
          metadata?: Json | null;
          created_at?: string;
          claimed_at?: string | null;
          attempts?: number;
          last_error?: string | null;
          scade_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          template?: string;
          send_at?: string;
          sent_at?: string | null;
          cancelled_at?: string | null;
          metadata?: Json | null;
          created_at?: string;
          claimed_at?: string | null;
          attempts?: number;
          last_error?: string | null;
          scade_at?: string | null;
        };
        Relationships: [];
      };
      event_rsvps: {
        Row: {
          user_id: string;
          event_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          event_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          event_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      favorites: {
        Row: {
          user_id: string;
          product_id: string;
          created_at: string | null;
        };
        Insert: {
          user_id: string;
          product_id: string;
          created_at?: string | null;
        };
        Update: {
          user_id?: string;
          product_id?: string;
          created_at?: string | null;
        };
        Relationships: [];
      };
      follows: {
        Row: {
          user_id: string;
          store_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          store_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          store_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      gift_card_in_attesa: {
        Row: {
          id: string;
          buyer_id: string;
          chiave: string;
          amount_cents: number;
          recipient_name: string | null;
          recipient_email: string | null;
          message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          buyer_id: string;
          chiave: string;
          amount_cents: number;
          recipient_name?: string | null;
          recipient_email?: string | null;
          message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          buyer_id?: string;
          chiave?: string;
          amount_cents?: number;
          recipient_name?: string | null;
          recipient_email?: string | null;
          message?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      gift_card_pending_voids: {
        Row: {
          stripe_payment_intent: string;
          void_reason: string;
          created_at: string;
        };
        Insert: {
          stripe_payment_intent: string;
          void_reason: string;
          created_at?: string;
        };
        Update: {
          stripe_payment_intent?: string;
          void_reason?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      gift_cards: {
        Row: {
          code: string;
          amount_cents: number;
          balance_cents: number;
          buyer_id: string | null;
          recipient_email: string | null;
          recipient_name: string | null;
          message: string | null;
          redeemed_by: string | null;
          redeemed_at: string | null;
          expires_at: string;
          created_at: string;
          stripe_session_id: string | null;
          stripe_payment_intent: string | null;
          voided_at: string | null;
          void_reason: string | null;
          voided_cents: number | null;
        };
        Insert: {
          code: string;
          amount_cents: number;
          balance_cents: number;
          buyer_id?: string | null;
          recipient_email?: string | null;
          recipient_name?: string | null;
          message?: string | null;
          redeemed_by?: string | null;
          redeemed_at?: string | null;
          expires_at?: string;
          created_at?: string;
          stripe_session_id?: string | null;
          stripe_payment_intent?: string | null;
          voided_at?: string | null;
          void_reason?: string | null;
          voided_cents?: number | null;
        };
        Update: {
          code?: string;
          amount_cents?: number;
          balance_cents?: number;
          buyer_id?: string | null;
          recipient_email?: string | null;
          recipient_name?: string | null;
          message?: string | null;
          redeemed_by?: string | null;
          redeemed_at?: string | null;
          expires_at?: string;
          created_at?: string;
          stripe_session_id?: string | null;
          stripe_payment_intent?: string | null;
          voided_at?: string | null;
          void_reason?: string | null;
          voided_cents?: number | null;
        };
        Relationships: [];
      };
      group_orders: {
        Row: {
          id: string;
          product_id: string;
          seller_id: string;
          organizer_id: string;
          title: string | null;
          target_quantity: number;
          current_quantity: number;
          discount_percent: number;
          unit_price: number;
          discounted_price: number;
          deadline: string;
          status: string;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          product_id: string;
          seller_id: string;
          organizer_id: string;
          title?: string | null;
          target_quantity: number;
          current_quantity?: number;
          discount_percent: number;
          unit_price: number;
          discounted_price: number;
          deadline: string;
          status?: string;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          product_id?: string;
          seller_id?: string;
          organizer_id?: string;
          title?: string | null;
          target_quantity?: number;
          current_quantity?: number;
          discount_percent?: number;
          unit_price?: number;
          discounted_price?: number;
          deadline?: string;
          status?: string;
          created_at?: string | null;
        };
        Relationships: [];
      };
      group_participants: {
        Row: {
          id: string;
          group_order_id: string;
          user_id: string;
          quantity: number;
          joined_at: string | null;
        };
        Insert: {
          id?: string;
          group_order_id: string;
          user_id: string;
          quantity?: number;
          joined_at?: string | null;
        };
        Update: {
          id?: string;
          group_order_id?: string;
          user_id?: string;
          quantity?: number;
          joined_at?: string | null;
        };
        Relationships: [];
      };
      inviti_agente: {
        Row: {
          id: string;
          codice_hash: string;
          nota: string | null;
          creato_da: string | null;
          creato_il: string;
          scade_il: string;
          usi_max: number;
          usi: number;
          ritirato_il: string | null;
        };
        Insert: {
          id?: string;
          codice_hash: string;
          nota?: string | null;
          creato_da?: string | null;
          creato_il?: string;
          scade_il: string;
          usi_max?: number;
          usi?: number;
          ritirato_il?: string | null;
        };
        Update: {
          id?: string;
          codice_hash?: string;
          nota?: string | null;
          creato_da?: string | null;
          creato_il?: string;
          scade_il?: string;
          usi_max?: number;
          usi?: number;
          ritirato_il?: string | null;
        };
        Relationships: [];
      };
      kyc_file_da_togliere: {
        Row: {
          id: number;
          profilo: string;
          percorsi: string[];
          messo_at: string;
        };
        Insert: {
          id: number;
          profilo: string;
          percorsi: string[];
          messo_at?: string;
        };
        Update: {
          id?: number;
          profilo?: string;
          percorsi?: string[];
          messo_at?: string;
        };
        Relationships: [];
      };
      loyalty_accounts: {
        Row: {
          user_id: string;
          points_balance: number;
          lifetime_earned: number;
          tier: string;
          streak_days: number;
          last_visit_date: string | null;
          longest_streak: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          points_balance?: number;
          lifetime_earned?: number;
          tier?: string;
          streak_days?: number;
          last_visit_date?: string | null;
          longest_streak?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          points_balance?: number;
          lifetime_earned?: number;
          tier?: string;
          streak_days?: number;
          last_visit_date?: string | null;
          longest_streak?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      loyalty_transactions: {
        Row: {
          id: string;
          user_id: string;
          delta: number;
          reason: string;
          order_id: string | null;
          metadata: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          delta: number;
          reason: string;
          order_id?: string | null;
          metadata?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          delta?: number;
          reason?: string;
          order_id?: string | null;
          metadata?: Json | null;
          created_at?: string;
        };
        Relationships: [];
      };
      marketplace_events: {
        Row: {
          id: string;
          title: string;
          description: string;
          cover_image_url: string | null;
          starts_at: string;
          ends_at: string;
          discount_percent: number | null;
          sponsor_seller_id: string | null;
          cta_label: string | null;
          cta_url: string | null;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          description: string;
          cover_image_url?: string | null;
          starts_at: string;
          ends_at: string;
          discount_percent?: number | null;
          sponsor_seller_id?: string | null;
          cta_label?: string | null;
          cta_url?: string | null;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          description?: string;
          cover_image_url?: string | null;
          starts_at?: string;
          ends_at?: string;
          discount_percent?: number | null;
          sponsor_seller_id?: string | null;
          cta_label?: string | null;
          cta_url?: string | null;
          status?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          sender_id: string;
          body: string;
          read_at: string | null;
          created_at: string;
          edited_at: string | null;
          body_original: string | null;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          sender_id: string;
          body: string;
          read_at?: string | null;
          created_at?: string;
          edited_at?: string | null;
          body_original?: string | null;
        };
        Update: {
          id?: string;
          conversation_id?: string;
          sender_id?: string;
          body?: string;
          read_at?: string | null;
          created_at?: string;
          edited_at?: string | null;
          body_original?: string | null;
        };
        Relationships: [];
      };
      messaggi_ritocco_sito: {
        Row: {
          id: number;
          ritocco_id: number;
          seller_id: string;
          chi: string;
          testo: string;
          scritto_il: string;
          REFERENCES: Json | null;
        };
        Insert: {
          id: number;
          ritocco_id: number;
          seller_id: string;
          chi: string;
          testo: string;
          scritto_il?: string;
          REFERENCES?: Json | null;
        };
        Update: {
          id?: number;
          ritocco_id?: number;
          seller_id?: string;
          chi?: string;
          testo?: string;
          scritto_il?: string;
          REFERENCES?: Json | null;
        };
        Relationships: [];
      };
      newsletter_subscribers: {
        Row: {
          id: string;
          email: string;
          user_id: string | null;
          city: string | null;
          active: boolean | null;
          created_at: string | null;
          confirm_token: string | null;
          confirmed_at: string | null;
          consent_ip: string | null;
          consent_source: string | null;
          consent_text_version: string | null;
          unsubscribed_at: string | null;
        };
        Insert: {
          id?: string;
          email: string;
          user_id?: string | null;
          city?: string | null;
          active?: boolean | null;
          created_at?: string | null;
          confirm_token?: string | null;
          confirmed_at?: string | null;
          consent_ip?: string | null;
          consent_source?: string | null;
          consent_text_version?: string | null;
          unsubscribed_at?: string | null;
        };
        Update: {
          id?: string;
          email?: string;
          user_id?: string | null;
          city?: string | null;
          active?: boolean | null;
          created_at?: string | null;
          confirm_token?: string | null;
          confirmed_at?: string | null;
          consent_ip?: string | null;
          consent_source?: string | null;
          consent_text_version?: string | null;
          unsubscribed_at?: string | null;
        };
        Relationships: [];
      };
      note_sui_clienti: {
        Row: {
          seller_id: string;
          cliente_id: string;
          nota: string;
          aggiornato_il: string;
        };
        Insert: {
          seller_id: string;
          cliente_id: string;
          nota?: string;
          aggiornato_il?: string;
        };
        Update: {
          seller_id?: string;
          cliente_id?: string;
          nota?: string;
          aggiornato_il?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          body: string | null;
          link: string | null;
          is_read: boolean | null;
          created_at: string | null;
          pushed_at: string | null;
          category: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          body?: string | null;
          link?: string | null;
          is_read?: boolean | null;
          created_at?: string | null;
          pushed_at?: string | null;
          category?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          body?: string | null;
          link?: string | null;
          is_read?: boolean | null;
          created_at?: string | null;
          pushed_at?: string | null;
          category?: string;
        };
        Relationships: [];
      };
      numeri_del_negozio_dichiarati: {
        Row: {
          seller_id: string;
          incasso_annuo_euro: number | null;
          linea_mbps: number | null;
          persone_che_lavorano: number | null;
          aggiornato_il: string;
        };
        Insert: {
          seller_id: string;
          incasso_annuo_euro?: number | null;
          linea_mbps?: number | null;
          persone_che_lavorano?: number | null;
          aggiornato_il?: string;
        };
        Update: {
          seller_id?: string;
          incasso_annuo_euro?: number | null;
          linea_mbps?: number | null;
          persone_che_lavorano?: number | null;
          aggiornato_il?: string;
        };
        Relationships: [];
      };
      operational_alert_log: {
        Row: {
          alert_key: string;
          last_sent_at: string;
        };
        Insert: {
          alert_key: string;
          last_sent_at?: string;
        };
        Update: {
          alert_key?: string;
          last_sent_at?: string;
        };
        Relationships: [];
      };
      order_delivery_codes: {
        Row: {
          order_id: string;
          code: string;
          verified_at: string | null;
          created_at: string | null;
          attempts: number;
          locked_until: string | null;
        };
        Insert: {
          order_id: string;
          code: string;
          verified_at?: string | null;
          created_at?: string | null;
          attempts?: number;
          locked_until?: string | null;
        };
        Update: {
          order_id?: string;
          code?: string;
          verified_at?: string | null;
          created_at?: string | null;
          attempts?: number;
          locked_until?: string | null;
        };
        Relationships: [];
      };
      order_items: {
        Row: {
          id: string;
          order_id: string | null;
          product_id: string | null;
          quantity: number;
          unit_price: number;
          variant_id: string | null;
          variant_label: string | null;
          product_name: string | null;
          product_image: string | null;
          recesso_all_acquisto: Json | null;
        };
        Insert: {
          id?: string;
          order_id?: string | null;
          product_id?: string | null;
          quantity: number;
          unit_price: number;
          variant_id?: string | null;
          variant_label?: string | null;
          product_name?: string | null;
          product_image?: string | null;
          recesso_all_acquisto?: Json | null;
        };
        Update: {
          id?: string;
          order_id?: string | null;
          product_id?: string | null;
          quantity?: number;
          unit_price?: number;
          variant_id?: string | null;
          variant_label?: string | null;
          product_name?: string | null;
          product_image?: string | null;
          recesso_all_acquisto?: Json | null;
        };
        Relationships: [];
      };
      order_pickup_codes: {
        Row: {
          order_id: string;
          code: string;
          verified_at: string | null;
          created_at: string | null;
          attempts: number;
          locked_until: string | null;
        };
        Insert: {
          order_id: string;
          code: string;
          verified_at?: string | null;
          created_at?: string | null;
          attempts?: number;
          locked_until?: string | null;
        };
        Update: {
          order_id?: string;
          code?: string;
          verified_at?: string | null;
          created_at?: string | null;
          attempts?: number;
          locked_until?: string | null;
        };
        Relationships: [];
      };
      orders: {
        Row: {
          id: string;
          user_id: string | null;
          total_price: number;
          payment_status: string | null;
          delivery_status: string | null;
          created_at: string | null;
          seller_id: string | null;
          rider_id: string | null;
          delivery_full_name: string | null;
          delivery_phone: string | null;
          delivery_address: string | null;
          delivery_city: string | null;
          delivery_zip: string | null;
          delivery_notes: string | null;
          delivery_lat: number | null;
          delivery_lng: number | null;
          shipping_cost: number;
          rider_lat: number | null;
          rider_lng: number | null;
          rider_position_updated_at: string | null;
          accepted_at: string | null;
          ready_at: string | null;
          picked_up_at: string | null;
          delivered_at: string | null;
          canceled_at: string | null;
          coupon_code: string | null;
          discount_amount: number | null;
          pickup_in_store: boolean | null;
          stripe_session_id: string | null;
          stripe_payment_intent: string | null;
          stripe_charge_id: string | null;
          stripe_transfer_id: string | null;
          stripe_refund_id: string | null;
          payment_method: string | null;
          application_fee_cents: number | null;
          seller_payout_cents: number | null;
          payout_status: string | null;
          payout_at: string | null;
          cash_collected_cents: number | null;
          cash_photo_url: string | null;
          cash_signature_url: string | null;
          cash_confirmed_at: string | null;
          cash_collected_by: string | null;
          delivery_photo_url: string | null;
          delivery_signature_url: string | null;
          stripe_transfer_group: string | null;
          stripe_reversal_id: string | null;
          dispute_status: string | null;
          disputed_at: string | null;
          rider_payout_status: string | null;
          rider_transfer_id: string | null;
          rider_payout_at: string | null;
          refunded_amount_cents: number;
          wallet_applied_cents: number;
          delivery_fee_cents: number;
          delivery_slot: string | null;
          rider_fee_cents: number | null;
          seller_payout_reversed_cents: number;
          rider_payout_reversed_cents: number;
          reversal_error: string | null;
          internal_dispute_status: string | null;
          gross_total_cents: number | null;
          payout_tentativo: number;
          rider_payout_tentativo: number;
          dispute_seller_reversed_cents: number;
          dispute_rider_reversed_cents: number;
          payout_claimed_at: string | null;
          rider_payout_claimed_at: string | null;
          stock_restored_at: string | null;
          coupon_released_at: string | null;
          cod_cart_key: string | null;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          total_price: number;
          payment_status?: string | null;
          delivery_status?: string | null;
          created_at?: string | null;
          seller_id?: string | null;
          rider_id?: string | null;
          delivery_full_name?: string | null;
          delivery_phone?: string | null;
          delivery_address?: string | null;
          delivery_city?: string | null;
          delivery_zip?: string | null;
          delivery_notes?: string | null;
          delivery_lat?: number | null;
          delivery_lng?: number | null;
          shipping_cost?: number;
          rider_lat?: number | null;
          rider_lng?: number | null;
          rider_position_updated_at?: string | null;
          accepted_at?: string | null;
          ready_at?: string | null;
          picked_up_at?: string | null;
          delivered_at?: string | null;
          canceled_at?: string | null;
          coupon_code?: string | null;
          discount_amount?: number | null;
          pickup_in_store?: boolean | null;
          stripe_session_id?: string | null;
          stripe_payment_intent?: string | null;
          stripe_charge_id?: string | null;
          stripe_transfer_id?: string | null;
          stripe_refund_id?: string | null;
          payment_method?: string | null;
          application_fee_cents?: number | null;
          seller_payout_cents?: number | null;
          payout_status?: string | null;
          payout_at?: string | null;
          cash_collected_cents?: number | null;
          cash_photo_url?: string | null;
          cash_signature_url?: string | null;
          cash_confirmed_at?: string | null;
          cash_collected_by?: string | null;
          delivery_photo_url?: string | null;
          delivery_signature_url?: string | null;
          stripe_transfer_group?: string | null;
          stripe_reversal_id?: string | null;
          dispute_status?: string | null;
          disputed_at?: string | null;
          rider_payout_status?: string | null;
          rider_transfer_id?: string | null;
          rider_payout_at?: string | null;
          refunded_amount_cents?: number;
          wallet_applied_cents?: number;
          delivery_fee_cents?: number;
          delivery_slot?: string | null;
          rider_fee_cents?: number | null;
          seller_payout_reversed_cents?: number;
          rider_payout_reversed_cents?: number;
          reversal_error?: string | null;
          internal_dispute_status?: string | null;
          gross_total_cents?: number | null;
          payout_tentativo?: number;
          rider_payout_tentativo?: number;
          dispute_seller_reversed_cents?: number;
          dispute_rider_reversed_cents?: number;
          payout_claimed_at?: string | null;
          rider_payout_claimed_at?: string | null;
          stock_restored_at?: string | null;
          coupon_released_at?: string | null;
          cod_cart_key?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          total_price?: number;
          payment_status?: string | null;
          delivery_status?: string | null;
          created_at?: string | null;
          seller_id?: string | null;
          rider_id?: string | null;
          delivery_full_name?: string | null;
          delivery_phone?: string | null;
          delivery_address?: string | null;
          delivery_city?: string | null;
          delivery_zip?: string | null;
          delivery_notes?: string | null;
          delivery_lat?: number | null;
          delivery_lng?: number | null;
          shipping_cost?: number;
          rider_lat?: number | null;
          rider_lng?: number | null;
          rider_position_updated_at?: string | null;
          accepted_at?: string | null;
          ready_at?: string | null;
          picked_up_at?: string | null;
          delivered_at?: string | null;
          canceled_at?: string | null;
          coupon_code?: string | null;
          discount_amount?: number | null;
          pickup_in_store?: boolean | null;
          stripe_session_id?: string | null;
          stripe_payment_intent?: string | null;
          stripe_charge_id?: string | null;
          stripe_transfer_id?: string | null;
          stripe_refund_id?: string | null;
          payment_method?: string | null;
          application_fee_cents?: number | null;
          seller_payout_cents?: number | null;
          payout_status?: string | null;
          payout_at?: string | null;
          cash_collected_cents?: number | null;
          cash_photo_url?: string | null;
          cash_signature_url?: string | null;
          cash_confirmed_at?: string | null;
          cash_collected_by?: string | null;
          delivery_photo_url?: string | null;
          delivery_signature_url?: string | null;
          stripe_transfer_group?: string | null;
          stripe_reversal_id?: string | null;
          dispute_status?: string | null;
          disputed_at?: string | null;
          rider_payout_status?: string | null;
          rider_transfer_id?: string | null;
          rider_payout_at?: string | null;
          refunded_amount_cents?: number;
          wallet_applied_cents?: number;
          delivery_fee_cents?: number;
          delivery_slot?: string | null;
          rider_fee_cents?: number | null;
          seller_payout_reversed_cents?: number;
          rider_payout_reversed_cents?: number;
          reversal_error?: string | null;
          internal_dispute_status?: string | null;
          gross_total_cents?: number | null;
          payout_tentativo?: number;
          rider_payout_tentativo?: number;
          dispute_seller_reversed_cents?: number;
          dispute_rider_reversed_cents?: number;
          payout_claimed_at?: string | null;
          rider_payout_claimed_at?: string | null;
          stock_restored_at?: string | null;
          coupon_released_at?: string | null;
          cod_cart_key?: string | null;
        };
        Relationships: [];
      };
      ordini_sdg: {
        Row: {
          id: string;
          seller_id: string;
          nome_attivita: string;
          dati_attivita: Json;
          fascia: string;
          canone_centesimi: number | null;
          primo_mese_centesimi: number | null;
          visita_il: string | null;
          agente_email: string | null;
          lavoro: string | null;
          accettato_il: string | null;
          piano: Json;
          piano_origine: string;
          piano_completo_stato: string;
          lavoro_piano: string | null;
          piano_completo_errore: string | null;
          piano_completo_il: string | null;
          creato_il: string;
          aggiornato_il: string;
          sito: Json | null;
          sito_stato: string;
          lavoro_sito: string | null;
          sito_errore: string | null;
          sito_il: string | null;
          analisi: Json | null;
          analisi_stato: string;
          lavoro_analisi: string | null;
          analisi_errore: string | null;
          analisi_il: string | null;
          sito_dominio: string | null;
        };
        Insert: {
          id?: string;
          seller_id: string;
          nome_attivita: string;
          dati_attivita?: Json;
          fascia: string;
          canone_centesimi?: number | null;
          primo_mese_centesimi?: number | null;
          visita_il?: string | null;
          agente_email?: string | null;
          lavoro?: string | null;
          accettato_il?: string | null;
          piano: Json;
          piano_origine?: string;
          piano_completo_stato?: string;
          lavoro_piano?: string | null;
          piano_completo_errore?: string | null;
          piano_completo_il?: string | null;
          creato_il?: string;
          aggiornato_il?: string;
          sito?: Json | null;
          sito_stato?: string;
          lavoro_sito?: string | null;
          sito_errore?: string | null;
          sito_il?: string | null;
          analisi?: Json | null;
          analisi_stato?: string;
          lavoro_analisi?: string | null;
          analisi_errore?: string | null;
          analisi_il?: string | null;
          sito_dominio?: string | null;
        };
        Update: {
          id?: string;
          seller_id?: string;
          nome_attivita?: string;
          dati_attivita?: Json;
          fascia?: string;
          canone_centesimi?: number | null;
          primo_mese_centesimi?: number | null;
          visita_il?: string | null;
          agente_email?: string | null;
          lavoro?: string | null;
          accettato_il?: string | null;
          piano?: Json;
          piano_origine?: string;
          piano_completo_stato?: string;
          lavoro_piano?: string | null;
          piano_completo_errore?: string | null;
          piano_completo_il?: string | null;
          creato_il?: string;
          aggiornato_il?: string;
          sito?: Json | null;
          sito_stato?: string;
          lavoro_sito?: string | null;
          sito_errore?: string | null;
          sito_il?: string | null;
          analisi?: Json | null;
          analisi_stato?: string;
          lavoro_analisi?: string | null;
          analisi_errore?: string | null;
          analisi_il?: string | null;
          sito_dominio?: string | null;
        };
        Relationships: [];
      };
      payment_attempts: {
        Row: {
          id: string;
          payment_intent_id: string;
          pending_checkout_id: string | null;
          user_id: string | null;
          amount_cents: number | null;
          status: string;
          decline_code: string | null;
          error_code: string | null;
          network_status: string | null;
          three_d_secure: string | null;
          created_at: string;
          stripe_event_id: string | null;
        };
        Insert: {
          id?: string;
          payment_intent_id: string;
          pending_checkout_id?: string | null;
          user_id?: string | null;
          amount_cents?: number | null;
          status: string;
          decline_code?: string | null;
          error_code?: string | null;
          network_status?: string | null;
          three_d_secure?: string | null;
          created_at?: string;
          stripe_event_id?: string | null;
        };
        Update: {
          id?: string;
          payment_intent_id?: string;
          pending_checkout_id?: string | null;
          user_id?: string | null;
          amount_cents?: number | null;
          status?: string;
          decline_code?: string | null;
          error_code?: string | null;
          network_status?: string | null;
          three_d_secure?: string | null;
          created_at?: string;
          stripe_event_id?: string | null;
        };
        Relationships: [];
      };
      pending_checkouts: {
        Row: {
          id: string;
          buyer_id: string;
          stripe_session_id: string | null;
          stripe_payment_intent: string | null;
          total_cents: number;
          currency: string;
          groups: Json;
          coupon_code: string | null;
          delivery: Json;
          pickup_in_store: boolean;
          status: string;
          created_at: string;
          expires_at: string;
          processed_at: string | null;
        };
        Insert: {
          id?: string;
          buyer_id: string;
          stripe_session_id?: string | null;
          stripe_payment_intent?: string | null;
          total_cents: number;
          currency?: string;
          groups: Json;
          coupon_code?: string | null;
          delivery: Json;
          pickup_in_store?: boolean;
          status?: string;
          created_at?: string;
          expires_at?: string;
          processed_at?: string | null;
        };
        Update: {
          id?: string;
          buyer_id?: string;
          stripe_session_id?: string | null;
          stripe_payment_intent?: string | null;
          total_cents?: number;
          currency?: string;
          groups?: Json;
          coupon_code?: string | null;
          delivery?: Json;
          pickup_in_store?: boolean;
          status?: string;
          created_at?: string;
          expires_at?: string;
          processed_at?: string | null;
        };
        Relationships: [];
      };
      prenotazioni_dei_rimborsi: {
        Row: {
          order_id: string;
          chiave: string;
          centesimi: number;
          preso_il: string;
        };
        Insert: {
          order_id: string;
          chiave: string;
          centesimi: number;
          preso_il?: string;
        };
        Update: {
          order_id?: string;
          chiave?: string;
          centesimi?: number;
          preso_il?: string;
        };
        Relationships: [];
      };
      preventivi_con_codice: {
        Row: {
          seller_id: string;
          codice: string;
          stato: string;
          fascia_scelta: string | null;
          creato_il: string;
          accettato_il: string | null;
          condizioni_accettate_il: string | null;
          visita_il: string | null;
          lavoro: string | null;
          agente_email: string | null;
          servizi_scelti: string[] | null;
          nota_agente: string | null;
          prodotti_stimati: string | null;
          giorni_disponibili: string[] | null;
          momenti_disponibili: string[] | null;
        };
        Insert: {
          seller_id: string;
          codice: string;
          stato?: string;
          fascia_scelta?: string | null;
          creato_il?: string;
          accettato_il?: string | null;
          condizioni_accettate_il?: string | null;
          visita_il?: string | null;
          lavoro?: string | null;
          agente_email?: string | null;
          servizi_scelti?: string[] | null;
          nota_agente?: string | null;
          prodotti_stimati?: string | null;
          giorni_disponibili?: string[] | null;
          momenti_disponibili?: string[] | null;
        };
        Update: {
          seller_id?: string;
          codice?: string;
          stato?: string;
          fascia_scelta?: string | null;
          creato_il?: string;
          accettato_il?: string | null;
          condizioni_accettate_il?: string | null;
          visita_il?: string | null;
          lavoro?: string | null;
          agente_email?: string | null;
          servizi_scelti?: string[] | null;
          nota_agente?: string | null;
          prodotti_stimati?: string | null;
          giorni_disponibili?: string[] | null;
          momenti_disponibili?: string[] | null;
        };
        Relationships: [];
      };
      product_list_items: {
        Row: {
          list_id: string;
          product_id: string;
          sort_order: number;
          note: string | null;
          added_at: string;
        };
        Insert: {
          list_id: string;
          product_id: string;
          sort_order?: number;
          note?: string | null;
          added_at?: string;
        };
        Update: {
          list_id?: string;
          product_id?: string;
          sort_order?: number;
          note?: string | null;
          added_at?: string;
        };
        Relationships: [];
      };
      product_lists: {
        Row: {
          id: string;
          owner_id: string;
          title: string;
          description: string | null;
          cover_emoji: string | null;
          is_public: boolean;
          is_featured: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          title: string;
          description?: string | null;
          cover_emoji?: string | null;
          is_public?: boolean;
          is_featured?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          title?: string;
          description?: string | null;
          cover_emoji?: string | null;
          is_public?: boolean;
          is_featured?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      product_questions: {
        Row: {
          id: string;
          product_id: string;
          author_id: string;
          question: string;
          answer: string | null;
          answered_by: string | null;
          answered_at: string | null;
          is_public: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          author_id: string;
          question: string;
          answer?: string | null;
          answered_by?: string | null;
          answered_at?: string | null;
          is_public?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          product_id?: string;
          author_id?: string;
          question?: string;
          answer?: string | null;
          answered_by?: string | null;
          answered_at?: string | null;
          is_public?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      product_variants: {
        Row: {
          id: string;
          product_id: string;
          options: Json;
          label: string;
          stock: number;
          position: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          options?: Json;
          label?: string;
          stock?: number;
          position?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          product_id?: string;
          options?: Json;
          label?: string;
          stock?: number;
          position?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      product_views: {
        Row: {
          id: number;
          product_id: string;
          user_id: string | null;
          viewed_at: string;
          view_fingerprint: string | null;
        };
        Insert: {
          id: number;
          product_id: string;
          user_id?: string | null;
          viewed_at?: string;
          view_fingerprint?: string | null;
        };
        Update: {
          id?: number;
          product_id?: string;
          user_id?: string | null;
          viewed_at?: string;
          view_fingerprint?: string | null;
        };
        Relationships: [];
      };
      product_views_daily: {
        Row: {
          product_id: string;
          giorno: string;
          visite: number;
        };
        Insert: {
          product_id: string;
          giorno: string;
          visite?: number;
        };
        Update: {
          product_id?: string;
          giorno?: string;
          visite?: number;
        };
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          name: string;
          description: string | null;
          price: number;
          images: Json | null;
          seller_id: string | null;
          status: string | null;
          created_at: string | null;
          category_id: string | null;
          stock: number | null;
          attributes: Json | null;
          search_tsv: Json | null;
          unit: string | null;
          compare_at_price: number | null;
          condition: string | null;
          tags: string[];
          express_enabled: boolean | null;
          has_variants: boolean;
          external_source_url: string | null;
          external_marketplace: string | null;
          external_data: Json | null;
          external_synced_at: string | null;
          external_sync_status: string;
          non_recedibile: boolean;
          tipo: string;
          durata_minuti: number | null;
          dove_servizio: string | null;
          tolto_dallo_staff_at: string | null;
          external_sync_error_at: string | null;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          price: number;
          images?: Json | null;
          seller_id?: string | null;
          status?: string | null;
          created_at?: string | null;
          category_id?: string | null;
          stock?: number | null;
          attributes?: Json | null;
          search_tsv?: Json | null;
          unit?: string | null;
          compare_at_price?: number | null;
          condition?: string | null;
          tags?: string[];
          express_enabled?: boolean | null;
          has_variants?: boolean;
          external_source_url?: string | null;
          external_marketplace?: string | null;
          external_data?: Json | null;
          external_synced_at?: string | null;
          external_sync_status?: string;
          non_recedibile?: boolean;
          tipo?: string;
          durata_minuti?: number | null;
          dove_servizio?: string | null;
          tolto_dallo_staff_at?: string | null;
          external_sync_error_at?: string | null;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
          price?: number;
          images?: Json | null;
          seller_id?: string | null;
          status?: string | null;
          created_at?: string | null;
          category_id?: string | null;
          stock?: number | null;
          attributes?: Json | null;
          search_tsv?: Json | null;
          unit?: string | null;
          compare_at_price?: number | null;
          condition?: string | null;
          tags?: string[];
          express_enabled?: boolean | null;
          has_variants?: boolean;
          external_source_url?: string | null;
          external_marketplace?: string | null;
          external_data?: Json | null;
          external_synced_at?: string | null;
          external_sync_status?: string;
          non_recedibile?: boolean;
          tipo?: string;
          durata_minuti?: number | null;
          dove_servizio?: string | null;
          tolto_dallo_staff_at?: string | null;
          external_sync_error_at?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          role: string | null;
          is_approved: boolean | null;
          store_name: string | null;
          store_lat: number | null;
          store_lng: number | null;
          store_phone: string | null;
          created_at: string | null;
          full_name: string | null;
          phone: string | null;
          address: string | null;
          city: string | null;
          zip: string | null;
          store_address: string | null;
          store_logo: string | null;
          store_hours: Json | null;
          referral_code: string | null;
          referred_by: string | null;
          store_media: Json | null;
          store_description: string | null;
          legal_first_name: string | null;
          legal_last_name: string | null;
          legal_fiscal_code: string | null;
          legal_birth_date: string | null;
          legal_residence_addr: string | null;
          legal_residence_city: string | null;
          legal_residence_zip: string | null;
          business_legal_name: string | null;
          business_vat_number: string | null;
          business_form: string | null;
          business_address: string | null;
          business_city: string | null;
          business_zip: string | null;
          business_pec: string | null;
          business_sdi: string | null;
          approval_status: string | null;
          approval_requested_at: string | null;
          approved_at: string | null;
          approved_by: string | null;
          rejection_reason: string | null;
          tos_accepted_at: string | null;
          privacy_accepted_at: string | null;
          data_accuracy_confirmed_at: string | null;
          billing_iban: string | null;
          billing_card_last4: string | null;
          subscription_status: string | null;
          subscription_renews_at: string | null;
          stripe_account_id: string | null;
          stripe_charges_enabled: boolean | null;
          stripe_payouts_enabled: boolean | null;
          stripe_details_submitted: boolean | null;
          kyc_id_doc_front_url: string | null;
          kyc_id_doc_back_url: string | null;
          kyc_selfie_url: string | null;
          kyc_provider_check_id: string | null;
          kyc_provider_status: string | null;
          kyc_provider_checked_at: string | null;
          rider_vehicle_type: string | null;
          rider_vehicle_plate: string | null;
          rider_license_url: string | null;
          rider_license_expires_on: string | null;
          rider_insurance_url: string | null;
          rider_insurance_expires_on: string | null;
          rider_haccp_url: string | null;
          rider_haccp_expires_on: string | null;
          account_type: string | null;
          public_profile_enabled: boolean;
          public_handle: string | null;
          public_bio: string | null;
          public_avatar_url: string | null;
          deletion_requested_at: string | null;
          store_customization: Json;
          rider_is_online: boolean;
          rider_schedule: Json | null;
          rider_zones: string[];
          notif_order_updates: boolean;
          notif_promos: boolean;
          notif_groups: boolean;
          notif_newsletter: boolean;
          email_marketing: boolean;
          offers_express: boolean;
          store_site: Json;
          wallet_balance_cents: number;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          founded_year: number | null;
          rejected_at: string | null;
          business_type: string | null;
          business_type_detail: string | null;
          visibile_senza_abbonamento: boolean;
          kyc_id_doc_expires_on: string | null;
          deletion_processing_at: string | null;
          su_mycity: boolean | null;
          portatore: string | null;
        };
        Insert: {
          id: string;
          role?: string | null;
          is_approved?: boolean | null;
          store_name?: string | null;
          store_lat?: number | null;
          store_lng?: number | null;
          store_phone?: string | null;
          created_at?: string | null;
          full_name?: string | null;
          phone?: string | null;
          address?: string | null;
          city?: string | null;
          zip?: string | null;
          store_address?: string | null;
          store_logo?: string | null;
          store_hours?: Json | null;
          referral_code?: string | null;
          referred_by?: string | null;
          store_media?: Json | null;
          store_description?: string | null;
          legal_first_name?: string | null;
          legal_last_name?: string | null;
          legal_fiscal_code?: string | null;
          legal_birth_date?: string | null;
          legal_residence_addr?: string | null;
          legal_residence_city?: string | null;
          legal_residence_zip?: string | null;
          business_legal_name?: string | null;
          business_vat_number?: string | null;
          business_form?: string | null;
          business_address?: string | null;
          business_city?: string | null;
          business_zip?: string | null;
          business_pec?: string | null;
          business_sdi?: string | null;
          approval_status?: string | null;
          approval_requested_at?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          rejection_reason?: string | null;
          tos_accepted_at?: string | null;
          privacy_accepted_at?: string | null;
          data_accuracy_confirmed_at?: string | null;
          billing_iban?: string | null;
          billing_card_last4?: string | null;
          subscription_status?: string | null;
          subscription_renews_at?: string | null;
          stripe_account_id?: string | null;
          stripe_charges_enabled?: boolean | null;
          stripe_payouts_enabled?: boolean | null;
          stripe_details_submitted?: boolean | null;
          kyc_id_doc_front_url?: string | null;
          kyc_id_doc_back_url?: string | null;
          kyc_selfie_url?: string | null;
          kyc_provider_check_id?: string | null;
          kyc_provider_status?: string | null;
          kyc_provider_checked_at?: string | null;
          rider_vehicle_type?: string | null;
          rider_vehicle_plate?: string | null;
          rider_license_url?: string | null;
          rider_license_expires_on?: string | null;
          rider_insurance_url?: string | null;
          rider_insurance_expires_on?: string | null;
          rider_haccp_url?: string | null;
          rider_haccp_expires_on?: string | null;
          account_type?: string | null;
          public_profile_enabled?: boolean;
          public_handle?: string | null;
          public_bio?: string | null;
          public_avatar_url?: string | null;
          deletion_requested_at?: string | null;
          store_customization?: Json;
          rider_is_online?: boolean;
          rider_schedule?: Json | null;
          rider_zones?: string[];
          notif_order_updates?: boolean;
          notif_promos?: boolean;
          notif_groups?: boolean;
          notif_newsletter?: boolean;
          email_marketing?: boolean;
          offers_express?: boolean;
          store_site?: Json;
          wallet_balance_cents?: number;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          founded_year?: number | null;
          rejected_at?: string | null;
          business_type?: string | null;
          business_type_detail?: string | null;
          visibile_senza_abbonamento?: boolean;
          kyc_id_doc_expires_on?: string | null;
          deletion_processing_at?: string | null;
          su_mycity?: boolean | null;
          portatore?: string | null;
        };
        Update: {
          id?: string;
          role?: string | null;
          is_approved?: boolean | null;
          store_name?: string | null;
          store_lat?: number | null;
          store_lng?: number | null;
          store_phone?: string | null;
          created_at?: string | null;
          full_name?: string | null;
          phone?: string | null;
          address?: string | null;
          city?: string | null;
          zip?: string | null;
          store_address?: string | null;
          store_logo?: string | null;
          store_hours?: Json | null;
          referral_code?: string | null;
          referred_by?: string | null;
          store_media?: Json | null;
          store_description?: string | null;
          legal_first_name?: string | null;
          legal_last_name?: string | null;
          legal_fiscal_code?: string | null;
          legal_birth_date?: string | null;
          legal_residence_addr?: string | null;
          legal_residence_city?: string | null;
          legal_residence_zip?: string | null;
          business_legal_name?: string | null;
          business_vat_number?: string | null;
          business_form?: string | null;
          business_address?: string | null;
          business_city?: string | null;
          business_zip?: string | null;
          business_pec?: string | null;
          business_sdi?: string | null;
          approval_status?: string | null;
          approval_requested_at?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          rejection_reason?: string | null;
          tos_accepted_at?: string | null;
          privacy_accepted_at?: string | null;
          data_accuracy_confirmed_at?: string | null;
          billing_iban?: string | null;
          billing_card_last4?: string | null;
          subscription_status?: string | null;
          subscription_renews_at?: string | null;
          stripe_account_id?: string | null;
          stripe_charges_enabled?: boolean | null;
          stripe_payouts_enabled?: boolean | null;
          stripe_details_submitted?: boolean | null;
          kyc_id_doc_front_url?: string | null;
          kyc_id_doc_back_url?: string | null;
          kyc_selfie_url?: string | null;
          kyc_provider_check_id?: string | null;
          kyc_provider_status?: string | null;
          kyc_provider_checked_at?: string | null;
          rider_vehicle_type?: string | null;
          rider_vehicle_plate?: string | null;
          rider_license_url?: string | null;
          rider_license_expires_on?: string | null;
          rider_insurance_url?: string | null;
          rider_insurance_expires_on?: string | null;
          rider_haccp_url?: string | null;
          rider_haccp_expires_on?: string | null;
          account_type?: string | null;
          public_profile_enabled?: boolean;
          public_handle?: string | null;
          public_bio?: string | null;
          public_avatar_url?: string | null;
          deletion_requested_at?: string | null;
          store_customization?: Json;
          rider_is_online?: boolean;
          rider_schedule?: Json | null;
          rider_zones?: string[];
          notif_order_updates?: boolean;
          notif_promos?: boolean;
          notif_groups?: boolean;
          notif_newsletter?: boolean;
          email_marketing?: boolean;
          offers_express?: boolean;
          store_site?: Json;
          wallet_balance_cents?: number;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          founded_year?: number | null;
          rejected_at?: string | null;
          business_type?: string | null;
          business_type_detail?: string | null;
          visibile_senza_abbonamento?: boolean;
          kyc_id_doc_expires_on?: string | null;
          deletion_processing_at?: string | null;
          su_mycity?: boolean | null;
          portatore?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          user_agent?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      recently_viewed: {
        Row: {
          user_id: string;
          product_id: string;
          viewed_at: string;
        };
        Insert: {
          user_id: string;
          product_id: string;
          viewed_at?: string;
        };
        Update: {
          user_id?: string;
          product_id?: string;
          viewed_at?: string;
        };
        Relationships: [];
      };
      referrals: {
        Row: {
          id: string;
          referrer_id: string;
          referred_id: string | null;
          reward_amount: number;
          rewarded: boolean | null;
          rewarded_at: string | null;
          created_at: string | null;
          code: string | null;
          referred_email: string | null;
          status: string | null;
          bonus_awarded: boolean | null;
          converted_at: string | null;
        };
        Insert: {
          id?: string;
          referrer_id: string;
          referred_id?: string | null;
          reward_amount?: number;
          rewarded?: boolean | null;
          rewarded_at?: string | null;
          created_at?: string | null;
          code?: string | null;
          referred_email?: string | null;
          status?: string | null;
          bonus_awarded?: boolean | null;
          converted_at?: string | null;
        };
        Update: {
          id?: string;
          referrer_id?: string;
          referred_id?: string | null;
          reward_amount?: number;
          rewarded?: boolean | null;
          rewarded_at?: string | null;
          created_at?: string | null;
          code?: string | null;
          referred_email?: string | null;
          status?: string | null;
          bonus_awarded?: boolean | null;
          converted_at?: string | null;
        };
        Relationships: [];
      };
      returns: {
        Row: {
          id: string;
          order_id: string;
          order_item_id: string | null;
          buyer_id: string | null;
          seller_id: string | null;
          reason: string;
          notes: string | null;
          photo_urls: Json | null;
          status: string;
          refund_amount_cents: number | null;
          refund_id: string | null;
          return_label_url: string | null;
          tracking_number: string | null;
          created_at: string | null;
          decided_at: string | null;
          decided_by: string | null;
          refunded_at: string | null;
          decision_notes: string | null;
        };
        Insert: {
          id?: string;
          order_id: string;
          order_item_id?: string | null;
          buyer_id?: string | null;
          seller_id?: string | null;
          reason: string;
          notes?: string | null;
          photo_urls?: Json | null;
          status?: string;
          refund_amount_cents?: number | null;
          refund_id?: string | null;
          return_label_url?: string | null;
          tracking_number?: string | null;
          created_at?: string | null;
          decided_at?: string | null;
          decided_by?: string | null;
          refunded_at?: string | null;
          decision_notes?: string | null;
        };
        Update: {
          id?: string;
          order_id?: string;
          order_item_id?: string | null;
          buyer_id?: string | null;
          seller_id?: string | null;
          reason?: string;
          notes?: string | null;
          photo_urls?: Json | null;
          status?: string;
          refund_amount_cents?: number | null;
          refund_id?: string | null;
          return_label_url?: string | null;
          tracking_number?: string | null;
          created_at?: string | null;
          decided_at?: string | null;
          decided_by?: string | null;
          refunded_at?: string | null;
          decision_notes?: string | null;
        };
        Relationships: [];
      };
      review_helpful: {
        Row: {
          review_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          review_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          review_id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      reviews: {
        Row: {
          id: string;
          product_id: string | null;
          user_id: string | null;
          rating: number;
          comment: string | null;
          created_at: string | null;
          photo_urls: string[] | null;
          verified_purchase: boolean | null;
          nascosta_il: string | null;
          nascosta_da: string | null;
          motivo_nascosta: string | null;
        };
        Insert: {
          id?: string;
          product_id?: string | null;
          user_id?: string | null;
          rating: number;
          comment?: string | null;
          created_at?: string | null;
          photo_urls?: string[] | null;
          verified_purchase?: boolean | null;
          nascosta_il?: string | null;
          nascosta_da?: string | null;
          motivo_nascosta?: string | null;
        };
        Update: {
          id?: string;
          product_id?: string | null;
          user_id?: string | null;
          rating?: number;
          comment?: string | null;
          created_at?: string | null;
          photo_urls?: string[] | null;
          verified_purchase?: boolean | null;
          nascosta_il?: string | null;
          nascosta_da?: string | null;
          motivo_nascosta?: string | null;
        };
        Relationships: [];
      };
      richieste_negozi: {
        Row: {
          id: string;
          seller_id: string;
          testo: string;
          stato: string;
          proposta: Json | null;
          prima: Json | null;
          nota_ad: string | null;
          nota_nicola: string | null;
          esito: Json | null;
          creata_il: string;
          proposta_il: string | null;
          decisa_il: string | null;
          decisa_da: string | null;
        };
        Insert: {
          id?: string;
          seller_id: string;
          testo: string;
          stato?: string;
          proposta?: Json | null;
          prima?: Json | null;
          nota_ad?: string | null;
          nota_nicola?: string | null;
          esito?: Json | null;
          creata_il?: string;
          proposta_il?: string | null;
          decisa_il?: string | null;
          decisa_da?: string | null;
        };
        Update: {
          id?: string;
          seller_id?: string;
          testo?: string;
          stato?: string;
          proposta?: Json | null;
          prima?: Json | null;
          nota_ad?: string | null;
          nota_nicola?: string | null;
          esito?: Json | null;
          creata_il?: string;
          proposta_il?: string | null;
          decisa_il?: string | null;
          decisa_da?: string | null;
        };
        Relationships: [];
      };
      richieste_sito_dal_pulsante: {
        Row: {
          id: number;
          seller_id: string;
          lavoro: string;
          abbonato: boolean;
          chiesta_il: string;
          giorno: string | null;
          stato: string;
          motivo: string | null;
        };
        Insert: {
          id: number;
          seller_id: string;
          lavoro: string;
          abbonato: boolean;
          chiesta_il?: string;
          giorno?: string | null;
          stato?: string;
          motivo?: string | null;
        };
        Update: {
          id?: number;
          seller_id?: string;
          lavoro?: string;
          abbonato?: boolean;
          chiesta_il?: string;
          giorno?: string | null;
          stato?: string;
          motivo?: string | null;
        };
        Relationships: [];
      };
      rider_reviews: {
        Row: {
          id: string;
          rider_id: string;
          user_id: string;
          order_id: string;
          rating: number;
          comment: string | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          rider_id: string;
          user_id: string;
          order_id: string;
          rating: number;
          comment?: string | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          rider_id?: string;
          user_id?: string;
          order_id?: string;
          rating?: number;
          comment?: string | null;
          created_at?: string | null;
        };
        Relationships: [];
      };
      rider_sos_events: {
        Row: {
          id: string;
          rider_id: string;
          order_id: string | null;
          lat: number | null;
          lng: number | null;
          triggered_at: string;
          resolved_at: string | null;
          resolution_note: string | null;
          handled_by: string | null;
        };
        Insert: {
          id?: string;
          rider_id: string;
          order_id?: string | null;
          lat?: number | null;
          lng?: number | null;
          triggered_at?: string;
          resolved_at?: string | null;
          resolution_note?: string | null;
          handled_by?: string | null;
        };
        Update: {
          id?: string;
          rider_id?: string;
          order_id?: string | null;
          lat?: number | null;
          lng?: number | null;
          triggered_at?: string;
          resolved_at?: string | null;
          resolution_note?: string | null;
          handled_by?: string | null;
        };
        Relationships: [];
      };
      ritocchi_sito_dal_pulsante: {
        Row: {
          id: number;
          seller_id: string;
          lavoro: string;
          lavoro_ad: string;
          pezzo: string;
          stato: string;
          domande: number;
          creato_il: string;
          aggiornato_il: string;
        };
        Insert: {
          id: number;
          seller_id: string;
          lavoro: string;
          lavoro_ad: string;
          pezzo: string;
          stato?: string;
          domande?: number;
          creato_il?: string;
          aggiornato_il?: string;
        };
        Update: {
          id?: number;
          seller_id?: string;
          lavoro?: string;
          lavoro_ad?: string;
          pezzo?: string;
          stato?: string;
          domande?: number;
          creato_il?: string;
          aggiornato_il?: string;
        };
        Relationships: [];
      };
      schede_clienti: {
        Row: {
          id_attivita: string;
          scheda: Json;
          origine: string;
          ricevuta_il: string;
          aggiornata_il: string;
        };
        Insert: {
          id_attivita: string;
          scheda: Json;
          origine?: string;
          ricevuta_il?: string;
          aggiornata_il?: string;
        };
        Update: {
          id_attivita?: string;
          scheda?: Json;
          origine?: string;
          ricevuta_il?: string;
          aggiornata_il?: string;
        };
        Relationships: [];
      };
      schede_dalle_foto: {
        Row: {
          id: string;
          product_id: string;
          seller_id: string;
          stato: string;
          proposta: Json | null;
          bozza_iniziale: Json | null;
          nota: string | null;
          creata_il: string;
          proposta_il: string | null;
          decisa_il: string | null;
          decisa_da: string | null;
        };
        Insert: {
          id?: string;
          product_id: string;
          seller_id: string;
          stato?: string;
          proposta?: Json | null;
          bozza_iniziale?: Json | null;
          nota?: string | null;
          creata_il?: string;
          proposta_il?: string | null;
          decisa_il?: string | null;
          decisa_da?: string | null;
        };
        Update: {
          id?: string;
          product_id?: string;
          seller_id?: string;
          stato?: string;
          proposta?: Json | null;
          bozza_iniziale?: Json | null;
          nota?: string | null;
          creata_il?: string;
          proposta_il?: string | null;
          decisa_il?: string | null;
          decisa_da?: string | null;
        };
        Relationships: [];
      };
      segnalazioni: {
        Row: {
          id: string;
          tipo: string;
          oggetto_id: string;
          motivo: string;
          dettaglio: string | null;
          segnalante_id: string | null;
          email_contatto: string | null;
          stato: string;
          esito_motivato: string | null;
          deciso_da: string | null;
          deciso_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tipo: string;
          oggetto_id: string;
          motivo: string;
          dettaglio?: string | null;
          segnalante_id?: string | null;
          email_contatto?: string | null;
          stato?: string;
          esito_motivato?: string | null;
          deciso_da?: string | null;
          deciso_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tipo?: string;
          oggetto_id?: string;
          motivo?: string;
          dettaglio?: string | null;
          segnalante_id?: string | null;
          email_contatto?: string | null;
          stato?: string;
          esito_motivato?: string | null;
          deciso_da?: string | null;
          deciso_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      seller_promotions: {
        Row: {
          id: string;
          seller_id: string;
          title: string;
          discount_percent: number;
          scope: string;
          category_id: string | null;
          product_ids: string[] | null;
          starts_at: string;
          ends_at: string;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          seller_id: string;
          title: string;
          discount_percent: number;
          scope: string;
          category_id?: string | null;
          product_ids?: string[] | null;
          starts_at?: string;
          ends_at: string;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          seller_id?: string;
          title?: string;
          discount_percent?: number;
          scope?: string;
          category_id?: string | null;
          product_ids?: string[] | null;
          starts_at?: string;
          ends_at?: string;
          status?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      seller_stories: {
        Row: {
          id: string;
          seller_id: string;
          image_url: string;
          caption: string | null;
          link_url: string | null;
          expires_at: string;
          view_count: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          seller_id: string;
          image_url: string;
          caption?: string | null;
          link_url?: string | null;
          expires_at?: string;
          view_count?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          seller_id?: string;
          image_url?: string;
          caption?: string | null;
          link_url?: string | null;
          expires_at?: string;
          view_count?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      seller_story_views: {
        Row: {
          story_id: string;
          user_id: string;
          viewed_at: string;
        };
        Insert: {
          story_id: string;
          user_id: string;
          viewed_at?: string;
        };
        Update: {
          story_id?: string;
          user_id?: string;
          viewed_at?: string;
        };
        Relationships: [];
      };
      shop_of_month: {
        Row: {
          id: string;
          seller_id: string;
          month: string;
          cover_image_url: string | null;
          headline: string | null;
          story: string | null;
          discount_code: string | null;
          discount_percent: number | null;
          selected_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          seller_id: string;
          month: string;
          cover_image_url?: string | null;
          headline?: string | null;
          story?: string | null;
          discount_code?: string | null;
          discount_percent?: number | null;
          selected_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          seller_id?: string;
          month?: string;
          cover_image_url?: string | null;
          headline?: string | null;
          story?: string | null;
          discount_code?: string | null;
          discount_percent?: number | null;
          selected_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      shop_of_month_votes: {
        Row: {
          id: string;
          voter_id: string;
          seller_id: string;
          month: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          voter_id: string;
          seller_id: string;
          month: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          voter_id?: string;
          seller_id?: string;
          month?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      site_settings: {
        Row: {
          id: number;
          home_site: Json;
          branding: Json;
          updated_at: string;
          updated_by: string | null;
          agenzia: Json;
        };
        Insert: {
          id?: number;
          home_site?: Json;
          branding?: Json;
          updated_at?: string;
          updated_by?: string | null;
          agenzia?: Json;
        };
        Update: {
          id?: number;
          home_site?: Json;
          branding?: Json;
          updated_at?: string;
          updated_by?: string | null;
          agenzia?: Json;
        };
        Relationships: [];
      };
      siti_dal_pulsante: {
        Row: {
          seller_id: string;
          nome_attivita: string;
          nome_richiesto: string | null;
          fascia: string;
          sito: Json | null;
          sito_stato: string;
          lavoro_sito: string | null;
          sito_errore: string | null;
          sito_il: string | null;
          creato_il: string;
          aggiornato_il: string;
        };
        Insert: {
          seller_id: string;
          nome_attivita: string;
          nome_richiesto?: string | null;
          fascia: string;
          sito?: Json | null;
          sito_stato?: string;
          lavoro_sito?: string | null;
          sito_errore?: string | null;
          sito_il?: string | null;
          creato_il?: string;
          aggiornato_il?: string;
        };
        Update: {
          seller_id?: string;
          nome_attivita?: string;
          nome_richiesto?: string | null;
          fascia?: string;
          sito?: Json | null;
          sito_stato?: string;
          lavoro_sito?: string | null;
          sito_errore?: string | null;
          sito_il?: string | null;
          creato_il?: string;
          aggiornato_il?: string;
        };
        Relationships: [];
      };
      siti_dal_pulsante_archivio: {
        Row: {
          id: number;
          seller_id: string;
          nome_attivita: string;
          sito: Json;
          online_dal: string | null;
          archiviato_il: string;
        };
        Insert: {
          id: number;
          seller_id: string;
          nome_attivita: string;
          sito: Json;
          online_dal?: string | null;
          archiviato_il?: string;
        };
        Update: {
          id?: number;
          seller_id?: string;
          nome_attivita?: string;
          sito?: Json;
          online_dal?: string | null;
          archiviato_il?: string;
        };
        Relationships: [];
      };
      sponsored_listings: {
        Row: {
          id: string;
          product_id: string | null;
          seller_id: string;
          placement: string;
          category_slug: string | null;
          start_date: string;
          end_date: string;
          daily_budget_cents: number;
          spent_cents: number;
          impressions: number;
          clicks: number;
          status: string;
          created_at: string;
          stripe_session_id: string | null;
        };
        Insert: {
          id?: string;
          product_id?: string | null;
          seller_id: string;
          placement: string;
          category_slug?: string | null;
          start_date: string;
          end_date: string;
          daily_budget_cents?: number;
          spent_cents?: number;
          impressions?: number;
          clicks?: number;
          status?: string;
          created_at?: string;
          stripe_session_id?: string | null;
        };
        Update: {
          id?: string;
          product_id?: string | null;
          seller_id?: string;
          placement?: string;
          category_slug?: string | null;
          start_date?: string;
          end_date?: string;
          daily_budget_cents?: number;
          spent_cents?: number;
          impressions?: number;
          clicks?: number;
          status?: string;
          created_at?: string;
          stripe_session_id?: string | null;
        };
        Relationships: [];
      };
      sponsored_tracking_rate: {
        Row: {
          campaign_id: string;
          kind: string;
          minuto: string;
          conteggio: number;
          chiamante: string;
        };
        Insert: {
          campaign_id: string;
          kind: string;
          minuto: string;
          conteggio?: number;
          chiamante?: string;
        };
        Update: {
          campaign_id?: string;
          kind?: string;
          minuto?: string;
          conteggio?: number;
          chiamante?: string;
        };
        Relationships: [];
      };
      store_reviews: {
        Row: {
          id: string;
          store_id: string;
          user_id: string;
          order_id: string;
          rating: number;
          comment: string | null;
          created_at: string | null;
          seller_reply: string | null;
          seller_reply_at: string | null;
          photo_urls: string[];
          helpful_count: number;
          nascosta_il: string | null;
          nascosta_da: string | null;
          motivo_nascosta: string | null;
        };
        Insert: {
          id?: string;
          store_id: string;
          user_id: string;
          order_id: string;
          rating: number;
          comment?: string | null;
          created_at?: string | null;
          seller_reply?: string | null;
          seller_reply_at?: string | null;
          photo_urls?: string[];
          helpful_count?: number;
          nascosta_il?: string | null;
          nascosta_da?: string | null;
          motivo_nascosta?: string | null;
        };
        Update: {
          id?: string;
          store_id?: string;
          user_id?: string;
          order_id?: string;
          rating?: number;
          comment?: string | null;
          created_at?: string | null;
          seller_reply?: string | null;
          seller_reply_at?: string | null;
          photo_urls?: string[];
          helpful_count?: number;
          nascosta_il?: string | null;
          nascosta_da?: string | null;
          motivo_nascosta?: string | null;
        };
        Relationships: [];
      };
      stripe_event_log: {
        Row: {
          event_id: string;
          type: string;
          processed_at: string | null;
          processed: boolean;
          claimed_at: string | null;
        };
        Insert: {
          event_id: string;
          type: string;
          processed_at?: string | null;
          processed?: boolean;
          claimed_at?: string | null;
        };
        Update: {
          event_id?: string;
          type?: string;
          processed_at?: string | null;
          processed?: boolean;
          claimed_at?: string | null;
        };
        Relationships: [];
      };
      strumenti_usati_dal_negozio: {
        Row: {
          seller_id: string;
          strumento: string;
          usi: number;
          primo_uso: string;
          ultimo_uso: string;
        };
        Insert: {
          seller_id: string;
          strumento: string;
          usi?: number;
          primo_uso?: string;
          ultimo_uso?: string;
        };
        Update: {
          seller_id?: string;
          strumento?: string;
          usi?: number;
          primo_uso?: string;
          ultimo_uso?: string;
        };
        Relationships: [];
      };
      subscription_orders: {
        Row: {
          id: string;
          user_id: string;
          seller_id: string;
          items: Json;
          total_cents: number;
          frequency: string;
          weekday: number | null;
          delivery_time: string | null;
          delivery_address: Json | null;
          payment_method: string;
          status: string;
          next_delivery_at: string | null;
          last_delivery_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          seller_id: string;
          items: Json;
          total_cents: number;
          frequency: string;
          weekday?: number | null;
          delivery_time?: string | null;
          delivery_address?: Json | null;
          payment_method?: string;
          status?: string;
          next_delivery_at?: string | null;
          last_delivery_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          seller_id?: string;
          items?: Json;
          total_cents?: number;
          frequency?: string;
          weekday?: number | null;
          delivery_time?: string | null;
          delivery_address?: Json | null;
          payment_method?: string;
          status?: string;
          next_delivery_at?: string | null;
          last_delivery_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      user_achievements: {
        Row: {
          user_id: string;
          achievement_id: string;
          unlocked_at: string;
        };
        Insert: {
          user_id: string;
          achievement_id: string;
          unlocked_at?: string;
        };
        Update: {
          user_id?: string;
          achievement_id?: string;
          unlocked_at?: string;
        };
        Relationships: [];
      };
      user_addresses: {
        Row: {
          id: string;
          user_id: string;
          label: string;
          full_name: string;
          phone: string;
          address: string;
          city: string;
          zip: string;
          notes: string | null;
          lat: number | null;
          lng: number | null;
          is_default: boolean | null;
          created_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          label: string;
          full_name: string;
          phone: string;
          address: string;
          city: string;
          zip: string;
          notes?: string | null;
          lat?: number | null;
          lng?: number | null;
          is_default?: boolean | null;
          created_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          label?: string;
          full_name?: string;
          phone?: string;
          address?: string;
          city?: string;
          zip?: string;
          notes?: string | null;
          lat?: number | null;
          lng?: number | null;
          is_default?: boolean | null;
          created_at?: string | null;
        };
        Relationships: [];
      };
      user_carts: {
        Row: {
          user_id: string;
          items: Json;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          items?: Json;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          items?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      vendite_al_banco: {
        Row: {
          seller_id: string;
          giorno: string;
          origine: string;
          totale_cents: number;
          scontrini: number | null;
          aggiornato_il: string;
        };
        Insert: {
          seller_id: string;
          giorno: string;
          origine?: string;
          totale_cents: number;
          scontrini?: number | null;
          aggiornato_il?: string;
        };
        Update: {
          seller_id?: string;
          giorno?: string;
          origine?: string;
          totale_cents?: number;
          scontrini?: number | null;
          aggiornato_il?: string;
        };
        Relationships: [];
      };
      wallet_ledger: {
        Row: {
          id: string;
          user_id: string;
          delta_cents: number;
          reason: string;
          ref: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          delta_cents: number;
          reason: string;
          ref?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          delta_cents?: number;
          reason?: string;
          ref?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      zone_code_uses: {
        Row: {
          id: string;
          code: string;
          user_id: string;
          order_id: string | null;
          used_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          user_id: string;
          order_id?: string | null;
          used_at?: string;
        };
        Update: {
          id?: string;
          code?: string;
          user_id?: string;
          order_id?: string | null;
          used_at?: string;
        };
        Relationships: [];
      };
      zone_codes: {
        Row: {
          id: string;
          code: string;
          zone_name: string;
          zip: string;
          city: string;
          discount_percent: number;
          min_order_cents: number;
          max_uses_per_user: number;
          expires_at: string | null;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          zone_name: string;
          zip: string;
          city?: string;
          discount_percent: number;
          min_order_cents?: number;
          max_uses_per_user?: number;
          expires_at?: string | null;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          code?: string;
          zone_name?: string;
          zip?: string;
          city?: string;
          discount_percent?: number;
          min_order_cents?: number;
          max_uses_per_user?: number;
          expires_at?: string | null;
          status?: string;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      documenti_iscrizione_a_meta: {
        Row: {
          profilo: string | null;
          file: Json | null;
          caricati_at: Json | null;
        };
        Relationships: [];
      };
      live_activity_public: {
        Row: {
          created_at: string | null;
          delivery_status: string | null;
          delivery_city: string | null;
          store_name: string | null;
        };
        Relationships: [];
      };
      nomi_pubblici: {
        Row: {
          id: string | null;
          nome: string | null;
        };
        Relationships: [];
      };
      ordini_disponibili_rider: {
        Row: {
          id: string | null;
          seller_id: string | null;
          store_name: string | null;
          store_address: string | null;
          store_lat: number | null;
          store_lng: number | null;
          delivery_city: string | null;
          delivery_zip: string | null;
          delivery_status: string | null;
          payment_method: string | null;
          total_price: number | null;
          shipping_cost: number | null;
          rider_fee_cents: number | null;
          delivery_slot: string | null;
          created_at: string | null;
          articoli: number | null;
          carrello: string | null;
        };
        Relationships: [];
      };
      referral_leaderboard: {
        Row: {
          user_id: string | null;
          full_name: string | null;
          store_name: string | null;
          total_referrals: number | null;
          converted_referrals: number | null;
          month: string | null;
        };
        Relationships: [];
      };
      rider_consegne_storico: {
        Row: {
          id: string | null;
          rider_id: string | null;
          delivered_at: string | null;
          delivery_status: string | null;
          payment_method: string | null;
          shipping_cost: number | null;
          rider_fee_cents: number | null;
          total_price: number | null;
          delivery_city: string | null;
          rider_payout_status: string | null;
        };
        Relationships: [];
      };
      rider_reviews_ricevute: {
        Row: {
          id: string | null;
          rider_id: string | null;
          rating: number | null;
          comment: string | null;
          created_at: string | null;
          autore_nome: string | null;
        };
        Relationships: [];
      };
      seller_public_profiles: {
        Row: {
          id: string | null;
          store_name: string | null;
          store_address: string | null;
          store_lat: number | null;
          store_lng: number | null;
          store_phone: string | null;
          store_logo: string | null;
          store_hours: Json | null;
          store_media: Json | null;
          store_description: string | null;
          store_customization: Json | null;
          store_site: Json | null;
          offers_express: boolean | null;
          founded_year: number | null;
          is_approved: boolean | null;
          stripe_charges_enabled: boolean | null;
          stripe_payouts_enabled: boolean | null;
          role: string | null;
          created_at: string | null;
          business_legal_name: string | null;
          business_form: string | null;
          business_vat_number: string | null;
          business_address: string | null;
          business_city: string | null;
          business_zip: string | null;
        };
        Relationships: [];
      };
      shop_of_month_leaderboard: {
        Row: {
          seller_id: string | null;
          store_name: string | null;
          store_logo: string | null;
          month: Json | null;
          vote_count: number | null;
        };
        Relationships: [];
      };
      sponsored_active_public: {
        Row: {
          id: string | null;
          product_id: string | null;
          placement: string | null;
          category_slug: string | null;
          start_date: string | null;
          end_date: string | null;
        };
        Relationships: [];
      };
    };
    Functions: { [key: string]: never };
    Enums: { [key: string]: never };
    CompositeTypes: { [key: string]: never };
  };
}
