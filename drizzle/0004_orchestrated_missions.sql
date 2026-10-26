CREATE TABLE "kernel_orchestrated_missions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"principal_id" uuid NOT NULL,
	"correlation_id" varchar(64) NOT NULL,
	"goal" text NOT NULL,
	"state" varchar(20) DEFAULT 'pending' NOT NULL,
	"declaration" jsonb NOT NULL,
	"report" jsonb,
	"error" jsonb,
	"idempotency_key" varchar(200),
	"contract_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kernel_orchestrated_missions" ADD CONSTRAINT "kernel_orchestrated_missions_tenant_id_kernel_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_orchestrated_missions" ADD CONSTRAINT "kernel_orchestrated_missions_principal_id_kernel_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "public"."kernel_principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_orch_missions_tenant_state" ON "kernel_orchestrated_missions" USING btree ("tenant_id","state");--> statement-breakpoint
CREATE INDEX "idx_orch_missions_correlation" ON "kernel_orchestrated_missions" USING btree ("correlation_id");--> statement-breakpoint
CREATE INDEX "idx_orch_missions_created" ON "kernel_orchestrated_missions" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_orch_missions_tenant_key" ON "kernel_orchestrated_missions" USING btree ("tenant_id","idempotency_key");
