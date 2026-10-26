CREATE TABLE "kernel_mission_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mission_id" uuid NOT NULL,
	"type" varchar(20) NOT NULL,
	"from_state" varchar(20),
	"to_state" varchar(20) NOT NULL,
	"correlation_id" varchar(64) NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kernel_missions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"principal_id" uuid NOT NULL,
	"correlation_id" varchar(64) NOT NULL,
	"contract_version" integer DEFAULT 1 NOT NULL,
	"request" text NOT NULL,
	"state" varchar(20) DEFAULT 'queued' NOT NULL,
	"idempotency_key" varchar(200),
	"result" jsonb,
	"error" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "kernel_mission_events" ADD CONSTRAINT "kernel_mission_events_mission_id_kernel_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."kernel_missions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_missions" ADD CONSTRAINT "kernel_missions_tenant_id_kernel_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_missions" ADD CONSTRAINT "kernel_missions_principal_id_kernel_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "public"."kernel_principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_kernel_mission_events_mission" ON "kernel_mission_events" USING btree ("mission_id","at");--> statement-breakpoint
CREATE INDEX "idx_kernel_missions_tenant_state" ON "kernel_missions" USING btree ("tenant_id","state");--> statement-breakpoint
CREATE INDEX "idx_kernel_missions_correlation" ON "kernel_missions" USING btree ("correlation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_kernel_missions_tenant_key" ON "kernel_missions" USING btree ("tenant_id","idempotency_key");