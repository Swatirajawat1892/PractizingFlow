CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"prefix" varchar(12) NOT NULL,
	"hashed_key" varchar(255) NOT NULL,
	"scope" varchar(20) DEFAULT 'read_only' NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"created_by" varchar(255) NOT NULL,
	"expires_at" timestamp,
	"last_used_at" timestamp,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"rotated_from" uuid,
	"rotation_grace_until" timestamp,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "api_keys_prefix_unique" UNIQUE("prefix")
);
--> statement-breakpoint
CREATE TABLE "carc" (
	"carc_code" varchar(10) PRIMARY KEY NOT NULL,
	"description" varchar(1000) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"added_date" timestamp DEFAULT now(),
	"source_version" varchar(50)
);
--> statement-breakpoint
CREATE TABLE "carc_group_rule" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "carc_group_rule_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"group_code" varchar(2) NOT NULL,
	"carc_code" varchar(10) NOT NULL,
	"status" varchar(30) NOT NULL,
	"category" varchar(100),
	"hint" varchar(1000),
	"source_version" varchar(50),
	"added_date" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "carc_rarc_action" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "carc_rarc_action_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"carc_code" varchar(10) NOT NULL,
	"rarc_code" varchar(20) NOT NULL,
	"action_order" smallint NOT NULL,
	"action_text" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"added_date" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "carc_rarc_link" (
	"carc_code" varchar(10) NOT NULL,
	"rarc_code" varchar(20) NOT NULL,
	"is_denial" boolean DEFAULT false NOT NULL,
	"requires_zero_payment" boolean DEFAULT false NOT NULL,
	"category" varchar(100),
	"notes" text,
	"added_date" timestamp DEFAULT now(),
	"updated_date" timestamp,
	CONSTRAINT "carc_rarc_link_carc_code_rarc_code_pk" PRIMARY KEY("carc_code","rarc_code")
);
--> statement-breakpoint
CREATE TABLE "carc_rarc_llm_cache" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "carc_rarc_llm_cache_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"carc_code" varchar(10) NOT NULL,
	"rarc_code" varchar(20) NOT NULL,
	"llm_model" varchar(100) NOT NULL,
	"llm_response" text NOT NULL,
	"response_hash" varchar(64),
	"token_usage" integer,
	"response_time_ms" integer,
	"is_preferred" boolean DEFAULT false NOT NULL,
	"cached_date" timestamp DEFAULT now(),
	"last_used_date" timestamp,
	"usage_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "charges_report_data" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "charges_report_data_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"charge_id" integer,
	"charge_post_date" date,
	"dos_date" date,
	"cpt_code" varchar(10),
	"description" varchar(200),
	"charge_amount" numeric(19, 4),
	"payment" numeric(19, 4),
	"adjustment" numeric(19, 4),
	"due_amount" numeric(19, 4),
	"aging" varchar(35),
	"aging_text" varchar(35),
	"adjustment_code" varchar(100),
	"denial" varchar(50),
	"insurance_company_id" integer,
	"insurance_company_name" varchar(200),
	"company_type" varchar(200),
	"perforing_provider_id" integer,
	"perforing_provider_name" varchar(200),
	"payment_received" varchar(50),
	"claim_id" integer,
	"claim_sent_date" date,
	"claim_status" varchar(50),
	"performing_facility_id" integer,
	"performing_facility_name" varchar(100),
	"created_date" timestamp,
	"denial_amount" numeric(19, 4),
	"due_by" varchar(50),
	"claim_sent" varchar(10),
	"payment_post_date" varchar(30),
	"remit_date" varchar(30),
	"invoice_id" integer,
	"patient_case_id" integer,
	"patient_id" integer,
	"billing_id" varchar(20),
	"first_name" varchar(100),
	"last_name" varchar(100),
	"dob" date,
	"patient_uid" varchar(50),
	"performing_provider_uid" varchar(50),
	"patient_case_uid" varchar(50),
	"invoice_uid" varchar(50),
	"patient_name" varchar(200),
	"accession_number" varchar(50),
	"aging_by_post_date" varchar(50),
	"aging_by_post_date_text" varchar(50),
	"fee_amount" numeric(19, 4),
	"reason_code_description" varchar(2000),
	"write_off_amount" numeric(19, 4),
	"write_off_reason_code" varchar(2000),
	"patient_payment" numeric(19, 4),
	"cogs" numeric(19, 4),
	"bill_provider_id" integer,
	"bill_provider_name" varchar(200),
	"bill_facility_id" integer,
	"bill_facility_name" varchar(200),
	"supervising_provider_id" integer,
	"supervising_provider_name" varchar(200),
	"orderring_provider_id" integer,
	"orderring_provider_name" varchar(200),
	"mod1" varchar(5),
	"mod2" varchar(5),
	"mod3" varchar(5),
	"mod4" varchar(5),
	"icd1" varchar(10),
	"icd2" varchar(10),
	"icd3" varchar(10),
	"icd4" varchar(10),
	"qty" integer,
	"roll_up_qty" integer,
	"roll_up_accessions" varchar(200),
	"is_roll_up" varchar(10),
	"deleted" varchar(10),
	"roll_up_ref_accession" varchar(20),
	"reason_code1" varchar(20),
	"reason_code2" varchar(20),
	"reason_code3" varchar(20),
	"reason_code4" varchar(20),
	"remark_code1" varchar(20),
	"remark_code2" varchar(20),
	"remark_code3" varchar(20),
	"remark_code4" varchar(20),
	"remark_codes" varchar(200),
	"primary_insurance_company_id" integer,
	"primary_policy_no" varchar(20),
	"primary_policy_holder_name" varchar(200),
	"primary_policy_holder_dob" varchar(20),
	"primary_policy_holder_relation" varchar(20),
	"primary_insurance_company_name" varchar(200),
	"primary_company_type" varchar(50),
	"secondary_insurance_company_id" integer,
	"secondary_policy_no" varchar(20),
	"secondary_policy_holder_name" varchar(200),
	"secondary_policy_holder_dob" varchar(20),
	"secondary_policy_holder_relation" varchar(20),
	"secondary_insurance_company_name" varchar(200),
	"secondary_company_type" varchar(50),
	"date_30" date,
	"date_60" date,
	"date_90" date,
	"date_120" date,
	"pos" varchar(10),
	"authorization_number" varchar(100),
	"patient_phone" varchar(20),
	"patient_ssn" varchar(20),
	"performing_qualification" varchar(200),
	"orderring_qualification" varchar(200),
	"ref_dcotor_id" integer,
	"ref_dcotor_name" varchar(100),
	"charge_uid" uuid,
	"note_category_name" varchar(200),
	"charge_note" varchar(2000),
	"charge_note_date" timestamp,
	"is_billable" boolean,
	"non_billable_comments" varchar(500),
	"emr_billing_id" varchar(20),
	"patient_account_number" varchar(100),
	"icn_number" varchar(100),
	"patient_account_number_secondary" varchar(100),
	"icn_number_secondary" varchar(100),
	"assigned_to" varchar(100),
	"assigned_by" varchar(100),
	"assigned_date" date,
	"in_write_off_queue" boolean,
	"write_off_request_reason_code" varchar(500),
	"write_off_request_reason_code_desc" varchar(2000),
	"write_off_request_comment" varchar(500),
	"write_off_request_status" varchar(50),
	"write_off_request_date" timestamp,
	"write_off_request_by" varchar(50),
	"write_off_request_modified_date" timestamp,
	"primary_sent_date" date,
	"secondary_sent_date" date,
	"is_rejected" boolean,
	"rejected_pin" varchar(200),
	"performing_professional_abbreviation" varchar(100),
	"patient_statement_count" integer,
	"primary_prior_authorization_number" varchar(50),
	"secondary_prior_authorization_number" varchar(50),
	"charge_primary_company_id" integer,
	"charge_secondary_company_id" integer,
	"charge_tertiary_company_id" integer,
	"charge_primary_company_name" varchar(100),
	"charge_secondary_company_name" varchar(100),
	"charge_tertiary_company_name" varchar(100),
	"charge_primary_company_type" varchar(30),
	"charge_secondary_company_type" varchar(30),
	"charge_tertiary_company_type" varchar(30),
	"is_medicaid_charge" boolean,
	"review_needed" boolean,
	"review_comments" varchar(1000),
	"remark1_desc" varchar(500),
	"remark2_desc" varchar(500),
	"remark3_desc" varchar(500),
	"remark4_desc" varchar(500),
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "denial_llm_history" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "denial_llm_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"charge_id" integer NOT NULL,
	"carc_code" varchar(10) NOT NULL,
	"rarc_code" varchar(20) NOT NULL,
	"llm_model" varchar(100),
	"used_static_actions" boolean DEFAULT false NOT NULL,
	"used_llm_actions" boolean DEFAULT false NOT NULL,
	"processed_date" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "denial_rule" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "denial_rule_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"carc_code" varchar(10) NOT NULL,
	"rarc_code" varchar(20),
	"group_code" varchar(2),
	"is_denial" boolean DEFAULT true NOT NULL,
	"category" varchar(100),
	"priority" smallint DEFAULT 0,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"added_date" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	"updated_by" varchar(100)
);
--> statement-breakpoint
CREATE TABLE "llm_settings" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "llm_settings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"provider" varchar(50) DEFAULT 'openai' NOT NULL,
	"model" varchar(100) DEFAULT 'gpt-4o-mini' NOT NULL,
	"temperature" numeric(3, 2) DEFAULT '0.7',
	"max_tokens" integer DEFAULT 1000,
	"system_prompt" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now(),
	"updated_by" varchar(100)
);
--> statement-breakpoint
CREATE TABLE "rarc" (
	"rarc_code" varchar(20) PRIMARY KEY NOT NULL,
	"description" varchar(1000) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"added_date" timestamp DEFAULT now(),
	"source_version" varchar(50)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"sid" varchar PRIMARY KEY NOT NULL,
	"sess" jsonb NOT NULL,
	"expire" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar,
	"password_hash" varchar(255),
	"first_name" varchar,
	"last_name" varchar,
	"profile_image_url" varchar,
	"role" varchar DEFAULT 'Viewer',
	"department" varchar,
	"phone" varchar,
	"is_active" boolean DEFAULT true,
	"is_approved" boolean DEFAULT false,
	"must_change_password" boolean DEFAULT false,
	"is_locked" boolean DEFAULT false,
	"locked_at" timestamp,
	"locked_by" varchar,
	"login_attempts" integer DEFAULT 0,
	"last_login_at" timestamp,
	"password_reset_token" varchar(255),
	"password_reset_expires" timestamp,
	"notes" text,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carc_group_rule" ADD CONSTRAINT "carc_group_rule_carc_code_carc_carc_code_fk" FOREIGN KEY ("carc_code") REFERENCES "public"."carc"("carc_code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carc_rarc_link" ADD CONSTRAINT "carc_rarc_link_carc_code_carc_carc_code_fk" FOREIGN KEY ("carc_code") REFERENCES "public"."carc"("carc_code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carc_rarc_link" ADD CONSTRAINT "carc_rarc_link_rarc_code_rarc_rarc_code_fk" FOREIGN KEY ("rarc_code") REFERENCES "public"."rarc"("rarc_code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "denial_llm_history" ADD CONSTRAINT "denial_llm_history_charge_id_charges_report_data_id_fk" FOREIGN KEY ("charge_id") REFERENCES "public"."charges_report_data"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_api_keys_prefix_status" ON "api_keys" USING btree ("prefix","status");--> statement-breakpoint
CREATE INDEX "idx_api_keys_user" ON "api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_api_keys_status" ON "api_keys" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_group_rule_codes" ON "carc_group_rule" USING btree ("group_code","carc_code");--> statement-breakpoint
CREATE INDEX "idx_carc_rarc_action_pair" ON "carc_rarc_action" USING btree ("carc_code","rarc_code");--> statement-breakpoint
CREATE INDEX "idx_llm_cache_codes" ON "carc_rarc_llm_cache" USING btree ("carc_code","rarc_code");--> statement-breakpoint
CREATE INDEX "idx_llm_cache_usage" ON "carc_rarc_llm_cache" USING btree ("last_used_date","usage_count");--> statement-breakpoint
CREATE INDEX "idx_denial_history_charge" ON "denial_llm_history" USING btree ("charge_id");--> statement-breakpoint
CREATE INDEX "idx_denial_rule_carc" ON "denial_rule" USING btree ("carc_code");--> statement-breakpoint
CREATE INDEX "idx_denial_rule_rarc" ON "denial_rule" USING btree ("rarc_code");--> statement-breakpoint
CREATE INDEX "idx_denial_rule_group" ON "denial_rule" USING btree ("group_code");--> statement-breakpoint
CREATE INDEX "IDX_session_expire" ON "sessions" USING btree ("expire");