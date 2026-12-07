export default String.raw`CREATE TABLE IF NOT EXISTS realtime_event_outbox (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), topic TEXT NOT NULL, room_id TEXT NOT NULL,
 channels JSONB NOT NULL, generation BIGINT NOT NULL DEFAULT 1,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 delivered_at TIMESTAMPTZ, next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 attempts INTEGER NOT NULL DEFAULT 0, lease_until TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS realtime_event_pending_room ON realtime_event_outbox(topic,room_id) WHERE delivered_at IS NULL;
CREATE INDEX IF NOT EXISTS realtime_event_ready ON realtime_event_outbox(next_attempt_at,created_at) WHERE delivered_at IS NULL;
CREATE INDEX IF NOT EXISTS realtime_event_delivered ON realtime_event_outbox(delivered_at) WHERE delivered_at IS NOT NULL;

CREATE OR REPLACE FUNCTION rebuildit_queue_live_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE feature TEXT; room TEXT; targets TEXT[]; person TEXT; source_id TEXT;
BEGIN
 IF TG_TABLE_NAME='live_chat_messages' THEN
  feature:='livechat.message'; room:=NEW.conversation_id::text;
  SELECT visitor_id INTO person FROM live_chat_conversations WHERE id=NEW.conversation_id;
  targets:=ARRAY['g:livechat','v:'||person];
 ELSIF TG_TABLE_NAME='live_chat_conversations' THEN
  IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.assigned_staff_user_id IS NOT DISTINCT FROM NEW.assigned_staff_user_id THEN RETURN NEW; END IF;
  feature:='livechat.updated';room:=NEW.id::text;targets:=ARRAY['g:livechat','v:'||NEW.visitor_id];
 ELSIF TG_TABLE_NAME='live_chat_staff_typing' THEN
  feature:='livechat.typing';room:=NEW.conversation_id::text;
  SELECT visitor_id INTO person FROM live_chat_conversations WHERE id=NEW.conversation_id;
  targets:=ARRAY['g:livechat','v:'||person];
 ELSIF TG_TABLE_NAME='communication_messages' THEN
  IF TG_OP='UPDATE' AND OLD.body IS NOT DISTINCT FROM NEW.body AND OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.attachments_json IS NOT DISTINCT FROM NEW.attachments_json THEN RETURN NEW; END IF;
  feature:='communications.message';room:=NEW.thread_id::text;targets:=ARRAY['c:communications:'||room,'g:communications:'||NEW.inbox_id::text];
 ELSIF TG_TABLE_NAME IN ('communication_notes','communication_call_comments') THEN
  IF NEW.thread_id IS NULL THEN RETURN NEW; END IF;
  feature:='communications.updated';room:=NEW.thread_id::text;
  SELECT inbox_id::text INTO source_id FROM communication_threads WHERE id=NEW.thread_id;
  targets:=ARRAY['c:communications:'||room,'g:communications:'||source_id];
 ELSIF TG_TABLE_NAME='communication_threads' THEN
  IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.assigned_to_user_id IS NOT DISTINCT FROM NEW.assigned_to_user_id THEN RETURN NEW; END IF;
  feature:='communications.updated';room:=NEW.id::text;targets:=ARRAY['c:communications:'||room,'g:communications:'||NEW.inbox_id::text];
 ELSIF TG_TABLE_NAME='ai_messages' THEN
  feature:='ai.updated';room:=NEW.conversation_id;
  SELECT user_id INTO person FROM ai_conversations WHERE id=room;
  targets:=ARRAY['c:ai:'||room,'p:'||person];
 ELSIF TG_TABLE_NAME='ai_agent_runs' THEN
  IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.checkpoint_json IS NOT DISTINCT FROM NEW.checkpoint_json THEN RETURN NEW; END IF;
  feature:='ai.progress';room:=NEW.conversation_id;
  SELECT user_id INTO person FROM ai_conversations WHERE id=room;
  targets:=ARRAY['c:ai:'||room,'p:'||person];
 ELSIF TG_TABLE_NAME='ai_conversations' THEN
  IF TG_OP='UPDATE' AND OLD.state_json IS NOT DISTINCT FROM NEW.state_json AND OLD.title IS NOT DISTINCT FROM NEW.title AND OLD.archived_at IS NOT DISTINCT FROM NEW.archived_at THEN RETURN NEW; END IF;
  feature:='ai.updated';room:=NEW.id;targets:=ARRAY['c:ai:'||room,'p:'||NEW.user_id];
 ELSE RETURN NEW;
 END IF;
 targets:=ARRAY(SELECT DISTINCT value FROM unnest(targets) AS value WHERE value IS NOT NULL);
 INSERT INTO realtime_event_outbox(topic,room_id,channels) VALUES(feature,room,to_jsonb(targets))
 ON CONFLICT (topic,room_id) WHERE delivered_at IS NULL DO UPDATE SET
  channels=EXCLUDED.channels,generation=realtime_event_outbox.generation+1,updated_at=NOW(),next_attempt_at=NOW();
 RETURN NEW;
END $$;
DO $$
DECLARE table_name TEXT;
BEGIN
 FOREACH table_name IN ARRAY ARRAY['live_chat_messages','live_chat_conversations','live_chat_staff_typing','communication_messages','communication_threads','communication_notes','communication_call_comments','ai_messages','ai_agent_runs','ai_conversations'] LOOP
  IF to_regclass('public.'||table_name) IS NOT NULL THEN
   EXECUTE format('DROP TRIGGER IF EXISTS rebuildit_live_change ON %I',table_name);
   EXECUTE format('CREATE TRIGGER rebuildit_live_change AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION rebuildit_queue_live_change()',table_name);
  END IF;
 END LOOP;
END $$;
`;
