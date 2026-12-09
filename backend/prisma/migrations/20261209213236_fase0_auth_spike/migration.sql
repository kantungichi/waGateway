-- CreateTable
CREATE TABLE "wa_auth_creds" (
    "session_id" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_auth_creds_pkey" PRIMARY KEY ("session_id")
);

-- CreateTable
CREATE TABLE "wa_auth_key" (
    "session_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_auth_key_pkey" PRIMARY KEY ("session_id","type","id")
);

-- CreateTable
CREATE TABLE "spike_message" (
    "id" BIGSERIAL NOT NULL,
    "session_id" TEXT NOT NULL,
    "wa_message_id" TEXT NOT NULL,
    "remote_jid" TEXT NOT NULL,
    "remote_jid_alt" TEXT,
    "participant" TEXT,
    "participant_alt" TEXT,
    "from_me" BOOLEAN NOT NULL,
    "sender_type" TEXT NOT NULL,
    "message_type" TEXT,
    "text" TEXT,
    "mentions_bot" BOOLEAN NOT NULL DEFAULT false,
    "receiver_number" TEXT,
    "media_path" TEXT,
    "media_sha256" TEXT,
    "media_mime" TEXT,
    "ack" INTEGER,
    "raw_message" JSONB,
    "wa_timestamp" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "spike_message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "spike_message_wa_message_id_key" ON "spike_message"("wa_message_id");

-- CreateIndex
CREATE INDEX "spike_message_session_id_remote_jid_idx" ON "spike_message"("session_id", "remote_jid");
