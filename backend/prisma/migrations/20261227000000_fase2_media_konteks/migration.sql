-- Pencarian teks (FR-C5). pg_trgm adalah ekstensi tepercaya: cukup pemilik database, tanpa superuser.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- AlterTable
ALTER TABLE "chat" ADD COLUMN     "persona_id" INTEGER,
ADD COLUMN     "summary" TEXT,
ADD COLUMN     "summary_at" TIMESTAMP(3),
ADD COLUMN     "summary_until_id" BIGINT;

-- AlterTable
ALTER TABLE "llm_call_log" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'reply';

-- AlterTable
ALTER TABLE "message" ADD COLUMN     "reactions" JSONB;

-- CreateIndex
CREATE INDEX "message_text_trgm_idx" ON "message" USING GIN ("text" gin_trgm_ops);

-- AddForeignKey
ALTER TABLE "chat" ADD CONSTRAINT "chat_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "persona"("id") ON DELETE SET NULL ON UPDATE CASCADE;

