-- CreateIndex
CREATE INDEX "AuditLog_targetId_action_sequence_idx" ON "AuditLog"("targetId", "action", "sequence");
