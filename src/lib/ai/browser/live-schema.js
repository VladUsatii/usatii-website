export async function ensureBrowserLiveTriggers(database) {
  await database.transaction((sql) => [
    sql`SELECT pg_advisory_xact_lock(8182469)`,
    sql`CREATE OR REPLACE FUNCTION rebuildit_queue_browser_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE room text;
      BEGIN
        IF TG_TABLE_NAME = 'ai_browser_sessions' THEN
          IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) - ARRAY['updated_at','last_heartbeat_at','expires_at'])
            = (to_jsonb(NEW) - ARRAY['updated_at','last_heartbeat_at','expires_at']) THEN
            RETURN NEW;
          END IF;
          room := NEW.id::text;
        ELSE
          room := NEW.session_id::text;
        END IF;
        -- Reuse the relay's AI topic with a separate, session-scoped channel.
        INSERT INTO realtime_event_outbox(topic,room_id,channels)
        VALUES ('ai.updated', 'bidops:' || room, jsonb_build_array('c:bidops:' || room))
        ON CONFLICT (topic,room_id) WHERE delivered_at IS NULL DO UPDATE SET
          generation=realtime_event_outbox.generation+1,updated_at=NOW(),next_attempt_at=NOW();
        RETURN NEW;
      END $$`,
    sql`DO $$
      DECLARE table_name text;
      BEGIN
        FOREACH table_name IN ARRAY ARRAY['ai_browser_sessions','ai_browser_events','ai_browser_artifacts','ai_browser_approvals','ai_browser_auth_requests'] LOOP
          EXECUTE format('DROP TRIGGER IF EXISTS rebuildit_browser_live ON %I',table_name);
          EXECUTE format('CREATE TRIGGER rebuildit_browser_live AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION rebuildit_queue_browser_change()',table_name);
        END LOOP;
      END $$`,
  ]);
}
