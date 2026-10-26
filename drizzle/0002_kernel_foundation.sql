CREATE TABLE "kernel_principals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"label" varchar(150) NOT NULL,
	"kind" varchar(10) DEFAULT 'human' NOT NULL,
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kernel_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"principal_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "kernel_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "kernel_tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(100) NOT NULL,
	"name" varchar(150) NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kernel_tenants_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "kernel_principals" ADD CONSTRAINT "kernel_principals_tenant_id_kernel_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_sessions" ADD CONSTRAINT "kernel_sessions_principal_id_kernel_principals_id_fk" FOREIGN KEY ("principal_id") REFERENCES "public"."kernel_principals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kernel_sessions" ADD CONSTRAINT "kernel_sessions_tenant_id_kernel_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_kernel_principals_tenant" ON "kernel_principals" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_kernel_sessions_principal" ON "kernel_sessions" USING btree ("principal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_kernel_sessions_token_hash" ON "kernel_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_kernel_tenants_slug" ON "kernel_tenants" USING btree ("slug");