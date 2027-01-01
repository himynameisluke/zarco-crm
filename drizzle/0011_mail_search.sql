-- A shared view now keeps who made it, so "shared" is a column of its own.
-- Until here a shared view was one with nobody's name on it.
ALTER TABLE "saved_views" DROP CONSTRAINT "saved_views_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "saved_views" ADD COLUMN "shared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "saved_views" SET "shared" = true WHERE "user_id" IS NULL;--> statement-breakpoint
-- For searching the text of messages. Where it is installed already it may be
-- in a schema of its own, so look there for the rest of this migration.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
SELECT set_config('search_path', concat_ws(', ', nullif(current_setting('search_path'), ''), quote_ident(n.nspname)), true)
FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm';--> statement-breakpoint
CREATE INDEX "email_messages_text_idx" ON "email_messages" USING gin ((coalesce("from_name", '') || ' ' || "from_email" || ' ' || jsonb_path_query_array("to_recipients" || "cc_recipients", '$[*].*')::text || ' ' || coalesce("body_text", '')) gin_trgm_ops);