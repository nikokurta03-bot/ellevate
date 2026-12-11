import { Prisma, PrismaClient } from '@prisma/client';
import { canMakeReservation, canCancelReservation, bookingDeadlineLabel, trainingStart } from './booking-time';

import { lockDay } from './schedule-db';

export class BookingError extends Error {
    constructor(message: string, public status = 400) { super(message); }
}

const details = {
    user: { select: { id: true, firstName: true, lastName: true, email: true } },
    slot: true,
} satisfies Prisma.ReservationInclude;

// All writers of active reservations lock the same slot row. ReadCommitted ensures
// count/status queries after waiting on the lock see the preceding writer's commit.
const transactionOptions = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10000, timeout: 10000 };

export async function bookTraining(db: PrismaClient, userId: number, slotId: number, now?: Date, actor?: { userId: number; role: string }) {
    return db.$transaction(async tx => {
        const initial = await tx.trainingSlot.findUnique({ where: { id: slotId }, select: { date: true } });
        if (!initial) throw new BookingError('Termin nije pronađen', 404);
        await lockDay(tx, initial.date);
        const day = await tx.scheduleDay.findUnique({ where: { date: initial.date } });
        if (day?.isClosed) throw new BookingError('Dan je zatvoren za treninge');
        const locked = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "TrainingSlot" WHERE "id" = ${slotId} FOR UPDATE`;
        if (!locked.length) throw new BookingError('Termin nije pronađen', 404);
        const slot = await tx.trainingSlot.findUniqueOrThrow({ where: { id: slotId } });
        const isAdmin = actor?.role === 'admin' && (await tx.user.findUnique({ where: { id: actor.userId }, select: { role: true } }))?.role === 'admin';
        if (actor && !isAdmin && actor.userId !== userId) throw new BookingError('Možete kreirati rezervacije samo za sebe', 403);
        const instant = now ?? new Date();
        if (instant.getTime() >= trainingStart(slot.date, slot.startTime).getTime() - 30 * 60_000) {
            throw new BookingError('Popis je zaključen 30 minuta prije treninga');
        }
        const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
        if (!user) throw new BookingError('Korisnik nije pronađen', 404);
        const existing = await tx.reservation.findUnique({ where: { userId_slotId: { userId, slotId } } });
        if ((existing?.status === 'active' || existing?.status === 'waiting')) throw new BookingError('Već imate rezervaciju za ovaj termin', 409);
        const count = await tx.reservation.count({ where: { slotId, status: 'active' } });
        const status = count >= slot.maxCapacity ? 'waiting' : 'active';
        if (status === 'active' && !isAdmin && !canMakeReservation(slot.date, slot.startTime, instant)) {
            throw new BookingError(`Rok za prijavu je istekao. Prijave su bile moguće do ${bookingDeadlineLabel(slot.date, slot.startTime)} (Zagreb).`);
        }
        const queuedAt = status === 'waiting' ? instant : null;
        if (existing) {
            return tx.reservation.update({ where: { id: existing.id }, data: { status, queuedAt, cancelledAt: null }, include: details });
        }
        return tx.reservation.create({ data: { userId, slotId, status, queuedAt }, include: details });
    }, transactionOptions);
}

export async function cancelTraining(db: PrismaClient, reservationId: number, actor: { userId: number; role: string }, now?: Date) {
    return db.$transaction(async tx => {
        const initial = await tx.reservation.findUnique({ where: { id: reservationId }, include: { slot: true } });
        if (!initial) throw new BookingError('Rezervacija nije pronađena', 404);
        await lockDay(tx, initial.slot.date);
        await tx.$queryRaw`SELECT "id" FROM "TrainingSlot" WHERE "id" = ${initial.slotId} FOR UPDATE`;
        const reservation = await tx.reservation.findUnique({ where: { id: reservationId }, include: { slot: true } });
        if (!reservation) throw new BookingError('Rezervacija nije pronađena', 404);
        const isAdmin = actor.role === 'admin' && (await tx.user.findUnique({ where: { id: actor.userId }, select: { role: true } }))?.role === 'admin';
        if (!isAdmin && reservation.userId !== actor.userId) throw new BookingError('Možete otkazati samo svoje rezervacije', 403);
        if (!['active', 'waiting'].includes(reservation.status)) throw new BookingError('Rezervacija je već otkazana', 409);
        const instant = now ?? new Date();
        const start = trainingStart(reservation.slot.date, reservation.slot.startTime);
        if (!isAdmin && instant >= start) throw new BookingError('Trening je već počeo');
        const late = reservation.status === 'active' && !canCancelReservation(reservation.slot.date, reservation.slot.startTime, instant);
        const updated = await tx.reservation.update({ where: { id: reservationId }, data: { status: late ? 'late_cancelled' : 'cancelled', cancelledAt: instant }, include: details });
        const day = await tx.scheduleDay.findUnique({ where: { date: reservation.slot.date } });
        if (reservation.status === 'active' && !day?.isClosed && instant.getTime() < start.getTime() - 30 * 60_000) {
            const first = await tx.reservation.findFirst({ where: { slotId: reservation.slotId, status: 'waiting' }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }] });
            if (first) await tx.reservation.update({ where: { id: first.id }, data: { status: 'active', cancelledAt: null } });
        }
        return updated;
    }, transactionOptions);
}
