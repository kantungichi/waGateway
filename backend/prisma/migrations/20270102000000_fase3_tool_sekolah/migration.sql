-- CreateTable
CREATE TABLE "school_connection" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "username_enc" TEXT NOT NULL,
    "password_enc" TEXT NOT NULL,
    "token_enc" TEXT,
    "token_expires_at" TIMESTAMP(3),
    "guide" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "school_connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_action" (
    "id" SERIAL NOT NULL,
    "ref" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "chat_id" INTEGER NOT NULL,
    "connection_id" INTEGER,
    "tool" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "media_id" BIGINT,
    "media_sha256" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'pending',
    "approver" TEXT,
    "channel" TEXT,
    "result" JSONB,
    "error" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pending_action_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "school_connection_name_key" ON "school_connection"("name");

-- CreateIndex
CREATE UNIQUE INDEX "pending_action_ref_key" ON "pending_action"("ref");

-- CreateIndex
CREATE INDEX "pending_action_status_expires_at_idx" ON "pending_action"("status", "expires_at");

-- CreateIndex
CREATE INDEX "pending_action_session_id_code_idx" ON "pending_action"("session_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "wa_session_school_connection_id_key" ON "wa_session"("school_connection_id");

-- AddForeignKey
ALTER TABLE "wa_session" ADD CONSTRAINT "wa_session_school_connection_id_fkey" FOREIGN KEY ("school_connection_id") REFERENCES "school_connection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_action" ADD CONSTRAINT "pending_action_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_action" ADD CONSTRAINT "pending_action_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "school_connection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

