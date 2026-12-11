'use client';

import { TRAINING_TIMES } from '@/lib/schedule';
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import UserNav from '@/components/UserNav';
import { useAuth } from '@/context/AuthContext';
import { TrainingSlotWithCount } from '@/types';
import { format, startOfWeek, addDays, addWeeks } from 'date-fns';
import { BOOKING_RULES, canMakeReservation, canCancelReservation, trainingStart, bookingDeadlineLabel, slotDateKey, studioDateKey } from '@/lib/booking-time';
import { hr } from 'date-fns/locale';
import { useToast } from '@/components/Toasts';
import { MembershipCard } from '@/components/Membership';

export default function Dashboard() {
    const { user } = useAuth();
    const { success, error } = useToast();
    const [slots, setSlots] = useState<TrainingSlotWithCount[]>([]);
    const [waiting, setWaiting] = useState<number[]>([]);
    const [userReservations, setUserReservations] = useState<number[]>([]);
    const [weekOffset, setWeekOffset] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [clock, setClock] = useState(() => new Date());
    useEffect(() => {
        const timer = setInterval(() => setClock(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);
    const [actionLoading, setActionLoading] = useState<number | null>(null);

    // 🚀 OPTIMIZACIJA: Memoizirani izračuni datuma
    const todayInZagreb = studioDateKey(clock);
    const weekStart = useMemo(() => startOfWeek(addWeeks(new Date(`${todayInZagreb}T12:00:00`), weekOffset), { weekStartsOn: 1 }), [weekOffset, todayInZagreb]);
    // Include the regular days and any extra dates opened by the administrator.
    const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).filter((day, i) => [0, 2, 4].includes(i) || slots.some(slot => slotDateKey(slot.date) === format(day, 'yyyy-MM-dd'))), [weekStart, slots]);
    const timeRows = useMemo(() => Array.from(new Set([...TRAINING_TIMES.map(time => time.start), ...slots.map(slot => slot.startTime)])).sort(), [slots]);

    // 🚀 OPTIMIZACIJA: useCallback za stabilnu referencu
    const fetchData = useCallback(async () => {
        setIsLoading(true);
        try {
            // 🚀 OPTIMIZACIJA: Paralelni API pozivi
            const fetchPromises: Promise<Response>[] = [
                fetch(`/api/slots?week=${weekOffset}`)
            ];

            if (user) {
                fetchPromises.push(fetch(`/api/reservations?userId=${user.id}`));
            }

            const responses = await Promise.all(fetchPromises);
            const [slotsData, resData] = await Promise.all(
                responses.map(r => r.json())
            );

            if (slotsData.success) {
                setSlots(slotsData.data);
            }

            if (user && resData?.success) {
                setUserReservations(resData.data.filter((r: { status: string }) => r.status === 'active').map((r: { slotId: number }) => r.slotId));
                setWaiting(resData.data.filter((r: { status: string }) => r.status === 'waiting').map((r: { slotId: number }) => r.slotId));
            }
        } catch (err) {
            console.error('Failed to fetch user dashboard data', err);
        } finally {
            setIsLoading(false);
        }
    }, [weekOffset, user]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    useEffect(() => {
        const timer = setInterval(() => { if (document.visibilityState === 'visible') void fetchData(); }, 15000);
        const refresh = () => { if (document.visibilityState === 'visible') void fetchData(); };
        document.addEventListener('visibilitychange', refresh);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [fetchData]);
    // Booking actions
    const handleBooking = useCallback(async (slotId: number) => {
        if (!user) return;
        setActionLoading(slotId);

        try {
            const isBooked = userReservations.includes(slotId) || waiting.includes(slotId);

            if (isBooked) {
                // Find the reservation ID to cancel
                const resRes = await fetch(`/api/reservations?userId=${user.id}&slotId=${slotId}`);
                const resData = await resRes.json();

                if (resData.success && resData.data.length > 0) {
                    const reservationId = resData.data.find((r: { status: string }) => ['active', 'waiting'].includes(r.status)).id;
                    const cancelRes = await fetch(`/api/reservations/${reservationId}`, { method: 'DELETE' });
                    const cancelResult = await cancelRes.json();

                    if (cancelResult.success) {
                        success('Trening otkazan');
                        fetchData();
                    } else {
                        error(cancelResult.error || 'Greška pri otkazivanju');
                    }
                }
            } else {
                const bookRes = await fetch('/api/reservations', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ userId: user.id, slotId }),
                });
                const bookResult = await bookRes.json();

                if (bookResult.success) {
                    success(bookResult.data.status === 'waiting' ? 'Na listi si čekanja. Provjeri status 30 minuta prije treninga.' : 'Prijavljena si');
                    fetchData();
                } else {
                    error(bookResult.error || 'Greška pri rezervaciji');
                }
            }
        } catch {
            error('Došlo je do greške.');
        } finally {
            setActionLoading(null);
        }
    }, [user, userReservations, waiting, fetchData, success, error]);

    return (
        <div className="min-h-screen">
            <UserNav />

            <main id="main-content" tabIndex={-1} className="p-4 sm:p-6 max-w-7xl mx-auto animate-fade-in">
                {user && <MembershipCard paidOn={user.membershipPaidOn} />}
                <header className="mb-6 sm:mb-12">
                    <div className="flex flex-col gap-4 sm:gap-6">
                        <div>
                            <h1 className="text-2xl sm:text-4xl font-bold mb-2">Rezervirajte svoj termin</h1>
                            <p className="text-slate-400 text-sm sm:text-base max-w-lg">
                                Odaberite željeni termin za trening. Maksimalno 9 osoba po grupi.
                                {BOOKING_RULES}
                            </p>
                        </div>

                        {/* Week Navigation - stacked on mobile */}
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2 sm:self-end">
                            <div className="flex gap-2">
                                <button
                                    onClick={() => setWeekOffset(prev => Math.max(0, prev - 1))}
                                    disabled={weekOffset === 0}
                                    aria-label="Prethodni tjedan"
                                    className="btn-secondary flex-1 sm:flex-none px-4 py-3 sm:py-2 disabled:opacity-20 text-lg sm:text-base"
                                > ← </button>
                                <button
                                    onClick={() => setWeekOffset(prev => prev + 1)}
                                    aria-label="Sljedeći tjedan"
                                    className="btn-secondary flex-1 sm:flex-none px-4 py-3 sm:py-2 text-lg sm:text-base"
                                > → </button>
                            </div>
                            <div className="glass px-4 sm:px-6 py-3 sm:py-2 rounded-xl flex items-center justify-center font-medium bg-pink-300/10 border-pink-300/20 text-sm sm:text-base">
                                {format(weekStart, 'd.M.')} - {format(addDays(weekStart, 6), 'd.M.yyyy.')}
                            </div>
                        </div>
                    </div>
                </header>

                {isLoading && <p role="status" className="mb-4 text-slate-300">Učitavanje termina...</p>}
                {/* Mobile: Vertical list layout, Desktop: 5-column grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 lg:gap-8">
                    {weekDays.map((day) => (
                        <div key={day.toString()} className="space-y-3 sm:space-y-6">
                            <div className="text-center p-3 sm:p-4 bg-white/5 rounded-xl sm:rounded-2xl border border-white/10 sm:sticky sm:top-24 z-10 backdrop-blur-md">
                                <p className="text-pink-300 font-bold uppercase text-xs sm:text-sm tracking-widest">{format(day, 'EEEE', { locale: hr })}</p>
                                <p className="text-xl sm:text-2xl font-bold">{format(day, 'd.M.')}</p>
                            </div>

                            <div className="space-y-3 sm:space-y-4">
                                {timeRows.map((time) => {
                                    const slotDateStr = format(day, 'yyyy-MM-dd');
                                    const slot = slots.find(s =>
                                        slotDateKey(s.date) === slotDateStr && s.startTime === time
                                    );
                                    const isWaiting = slot ? waiting.includes(slot.id) : false;
                                    const locked = slot ? clock.getTime() >= trainingStart(slot.date, time).getTime() - 30 * 60_000 : true;
                                    const isBooked = slot ? userReservations.includes(slot.id) : false;
                                    const isFull = slot ? slot.currentCount >= slot.maxCapacity : false;
                                    const isPast = slot ? trainingStart(slot.date, time) < clock : true;
                                    const deadlinePassed = slot ? !(isBooked ? canCancelReservation(slot.date, time, clock) : canMakeReservation(slot.date, time, clock)) : true;

                                    return (
                                        <div key={time} className={`glass-card p-4 flex flex-col gap-3 border ${isBooked ? 'border-pink-300/40 bg-pink-300/5' : ''
                                            } ${isPast ? 'opacity-40 grayscale pointer-events-none' : ''}`}>
                                            <div className="flex justify-between items-center">
                                                <span className="text-lg sm:text-xl font-bold">{time}</span>
                                                {slot && (
                                                    <span className={`text-xs sm:text-xs px-2 py-0.5 rounded-full font-bold uppercase tracking-tighter ${isFull ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'
                                                        }`}>
                                                        {slot.currentCount}/{slot.maxCapacity} MJESTA
                                                    </span>
                                                )}
                                            </div>

                                            {/* Prikaz rezerviranih korisnika */}
                                            {slot && slot.reservations && slot.reservations.length > 0 && (
                                                <div className="border-t border-white/10 pt-2">
                                                    <p className="text-xs text-slate-500 uppercase tracking-wider mb-1">Prijavljeni:</p>
                                                    <div className="flex flex-wrap gap-1">
                                                        {slot.reservations.map((res) => (
                                                            <span
                                                                key={res.id}
                                                                className={`text-xs px-2 py-0.5 rounded-full ${user && res.user.id === user.id
                                                                    ? 'bg-pink-300/30 text-pink-300 font-semibold'
                                                                    : 'bg-white/5 text-slate-400'
                                                                    }`}
                                                            >
                                                                {res.user.firstName} {res.user.lastName}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {isBooked && <p className="text-emerald-300 font-bold">Prijavljena si</p>}
                                            {isWaiting && <p className="text-amber-300">{locked ? 'Popis je konačan. Nisi dobila mjesto.' : 'Na listi si čekanja.'}</p>}
                                            {(isWaiting || isFull) && <p className="text-sm text-slate-300">Provjeri svoj status 30 minuta prije treninga.</p>}
                                            {slot?.isClosed && <p className="text-sm text-amber-300">Dan je zatvoren — trening se ne održava.</p>}
                                            {slot && <p className="text-xs text-slate-300">Prijava do {bookingDeadlineLabel(slot.date, slot.startTime)} (Zagreb)</p>}
                                            {slot ? (
                                                <button
                                                    onClick={() => handleBooking(slot.id)}
                                                    disabled={actionLoading !== null || isPast || (!isBooked && !isWaiting && (slot.isClosed || locked || (!isFull && deadlinePassed)))}
                                                    className={`w-full py-3 sm:py-2 rounded-xl text-sm font-bold transition-all min-h-[44px] ${isBooked
                                                        ? 'bg-red-500/10 text-red-500 hover:bg-red-500/20 border border-red-500/20'
                                                        : locked
                                                            ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                                                            : 'bg-pink-400 text-gray-900 hover:bg-pink-300 shadow-lg shadow-pink-300/20'
                                                        }`}
                                                >
                                                    {actionLoading === slot.id ? 'Učitavanje...' : isWaiting ? 'Makni me s liste čekanja' : isBooked ? (canCancelReservation(slot.date, time, clock) ? 'Otkaži rezervaciju' : 'Ne mogu doći') : slot.isClosed ? 'Dan zatvoren' : locked ? 'Popis zaključen' : isFull ? 'Upiši me ako se oslobodi mjesto' : deadlinePassed ? 'Prijave zatvorene' : 'Rezerviraj'}
                                                </button>
                                            ) : (
                                                <div className="py-3 sm:py-2 text-center text-xs text-slate-600 italic">Nije dostupno</div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            </main>
        </div>
    );
}
