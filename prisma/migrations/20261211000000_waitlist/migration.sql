ALTER TABLE "Reservation" ADD COLUMN "queuedAt" TIMESTAMP(3);
CREATE INDEX "Reservation_slotId_status_queuedAt_idx" ON "Reservation"("slotId", "status", "queuedAt");
