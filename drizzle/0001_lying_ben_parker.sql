CREATE INDEX "checks_watch_ran_idx" ON "checks" USING btree ("watch_id","ran_at");--> statement-breakpoint
CREATE INDEX "evidence_check_idx" ON "evidence" USING btree ("check_id");--> statement-breakpoint
CREATE INDEX "watches_user_created_idx" ON "watches" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "watches_user_status_idx" ON "watches" USING btree ("user_id","status");