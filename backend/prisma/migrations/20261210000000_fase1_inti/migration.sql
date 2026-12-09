-- CreateEnum
CREATE TYPE "sender_type" AS ENUM ('contact', 'ai', 'human_web', 'human_phone');

-- DropTable
DROP TABLE "spike_message";

-- CreateTable
CREATE TABLE "admin_user" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "totp_secret" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_session" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_session" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "linked_number" TEXT,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "status_detail" TEXT,
    "last_seen_at" TIMESTAMP(3),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "ai_enabled" BOOLEAN NOT NULL DEFAULT true,
    "persona_id" INTEGER,
    "active_hours" JSONB,
    "school_connection_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact" (
    "id" SERIAL NOT NULL,
    "session_id" TEXT NOT NULL,
    "phone_jid" TEXT NOT NULL,
    "lid" TEXT,
    "name" TEXT,
    "push_name" TEXT,
    "role" TEXT,
    "notes" TEXT,
    "access_level" TEXT NOT NULL DEFAULT 'none',
    "trusted" BOOLEAN NOT NULL DEFAULT false,
    "allowlisted" BOOLEAN NOT NULL DEFAULT false,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat" (
    "id" SERIAL NOT NULL,
    "session_id" TEXT NOT NULL,
    "remote_jid" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "contact_id" INTEGER,
    "title" TEXT,
    "allowlisted" BOOLEAN NOT NULL DEFAULT false,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "ai_paused_until" TIMESTAMP(3),
    "ai_paused_indefinitely" BOOLEAN NOT NULL DEFAULT false,
    "pause_minutes" INTEGER,
    "needs_human" BOOLEAN NOT NULL DEFAULT false,
    "needs_human_reason" TEXT,
    "last_message_at" TIMESTAMP(3),
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message" (
    "id" BIGSERIAL NOT NULL,
    "chat_id" INTEGER NOT NULL,
    "wa_message_id" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "sender_type" "sender_type" NOT NULL,
    "participant" TEXT,
    "participant_alt" TEXT,
    "receiver_number" TEXT,
    "message_type" TEXT,
    "text" TEXT,
    "mentions_bot" BOOLEAN NOT NULL DEFAULT false,
    "reply_to_wa_id" TEXT,
    "ack" INTEGER,
    "persona_name" TEXT,
    "raw" JSONB,
    "wa_timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media" (
    "id" BIGSERIAL NOT NULL,
    "message_id" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "mime" TEXT,
    "file_name" TEXT,
    "size" INTEGER,
    "sha256" TEXT,
    "path" TEXT,
    "sha256_hd" TEXT,
    "path_hd" TEXT,
    "size_hd" INTEGER,
    "wa_message_id_hd" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_orphan" (
    "wa_message_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "parent_wa_message_id" TEXT NOT NULL,
    "sha256" TEXT,
    "path" TEXT,
    "size" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_orphan_pkey" PRIMARY KEY ("wa_message_id")
);

-- CreateTable
CREATE TABLE "persona" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "persona_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "persona_version" (
    "id" SERIAL NOT NULL,
    "persona_id" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persona_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "type" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "description" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "llm_call_log" (
    "id" BIGSERIAL NOT NULL,
    "session_id" TEXT NOT NULL,
    "chat_id" INTEGER,
    "message_id" BIGINT,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_call_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_user_email_key" ON "admin_user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "admin_session_token_hash_key" ON "admin_session"("token_hash");

-- CreateIndex
CREATE INDEX "contact_session_id_lid_idx" ON "contact"("session_id", "lid");

-- CreateIndex
CREATE UNIQUE INDEX "contact_session_id_phone_jid_key" ON "contact"("session_id", "phone_jid");

-- CreateIndex
CREATE INDEX "chat_session_id_last_message_at_idx" ON "chat"("session_id", "last_message_at");

-- CreateIndex
CREATE UNIQUE INDEX "chat_session_id_remote_jid_key" ON "chat"("session_id", "remote_jid");

-- CreateIndex
CREATE UNIQUE INDEX "message_wa_message_id_key" ON "message"("wa_message_id");

-- CreateIndex
CREATE INDEX "message_chat_id_wa_timestamp_idx" ON "message"("chat_id", "wa_timestamp");

-- CreateIndex
CREATE INDEX "message_chat_id_sender_type_wa_timestamp_idx" ON "message"("chat_id", "sender_type", "wa_timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "media_message_id_key" ON "media"("message_id");

-- CreateIndex
CREATE INDEX "media_sha256_idx" ON "media"("sha256");

-- CreateIndex
CREATE INDEX "media_sha256_hd_idx" ON "media"("sha256_hd");

-- CreateIndex
CREATE INDEX "media_orphan_parent_wa_message_id_idx" ON "media_orphan"("parent_wa_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "persona_version_persona_id_version_key" ON "persona_version"("persona_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "llm_call_log_message_id_key" ON "llm_call_log"("message_id");

-- CreateIndex
CREATE INDEX "llm_call_log_created_at_idx" ON "llm_call_log"("created_at");

-- CreateIndex
CREATE INDEX "llm_call_log_session_id_created_at_idx" ON "llm_call_log"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "llm_call_log_chat_id_created_at_idx" ON "llm_call_log"("chat_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "audit_log"("created_at");

-- AddForeignKey
ALTER TABLE "admin_session" ADD CONSTRAINT "admin_session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_session" ADD CONSTRAINT "wa_session_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "persona"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact" ADD CONSTRAINT "contact_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "wa_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "wa_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message" ADD CONSTRAINT "message_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media" ADD CONSTRAINT "media_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "persona_version" ADD CONSTRAINT "persona_version_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "persona"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_call_log" ADD CONSTRAINT "llm_call_log_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

