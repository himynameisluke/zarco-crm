DROP INDEX "suggested_contacts_email_idx";--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "private_addresses" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "suggested_contacts_email_idx" ON "suggested_contacts" USING btree ("mailbox_id","email");