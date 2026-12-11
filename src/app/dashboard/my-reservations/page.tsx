'use client';

import React, { useEffect, useState, useCallback } from 'react';
import UserNav from '@/components/UserNav';
import { useAuth } from '@/context/AuthContext';
import { ApiResponse, ReservationWithDetails } from '@/types';
import { canCancelReservation, trainingStart } from '@/lib/booking-time';
import { formatInTimeZone } from 'date-fns-tz';
import { hr } from 'date-fns/locale';
import { useToast } from '@/components/Toasts';
import { MembershipCard } from '@/components/Membership';

export default function MyReservationsPage() {
    const { user } = useAuth();
    const { success, error } = useToast();
    const [clock, setClock] = useState(() => new Date());
    const [reservations, setReservations] = useState<ReservationWithDetails[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const fetchReservations = useCallback(async () => {
        if (!user) return;
        setIsLoading(true);
        try {
            const response = await fetch(`/api/reservations?userId=${user.id}`);
            const result: ApiResponse<ReservationWithDetails[]> = await response.json();
            if (result.success) {
                setReservations(result.data);
            }
        } catch (err) {
            console.error('Failed to fetch reservations', err);
        } finally {
            setIsLoading(false);
        }
    }, [user]);

    useEffect(() => {
        fetchReservations();
    }, [fetchReservations]);

    useEffect(() => {
        const timer = setInterval(() => { setClock(new Date()); if (document.visibilityState === 'visible') void fetchReservations(); }, 15000);
        const refresh = () => { setClock(new Date()); if (document.visibilityState === 'visible') void fetchReservations(); };
        document.addEventListener('visibilitychange', refresh);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [fetchReservations]);

    const handleCancel = async (id: number) => {
        if (!confirm('Jeste li sigurni da želite otkazati ovu rezervaciju?')) return;

        try {
            const response = await fetch(`/api/reservations/${id}`, { method: 'DELETE' });
            const result: ApiResponse<unknown> = await response.json();
            if (!result.success) {
                error(result.error || 'Greška pri otkazivanju');
                return;
            }

            success('Rezervacija otkazana');
            fetchReservations();
        } catch {
            error('Greška pri otkazivanju');
        }
    };

    return (
        <div className="min-h-screen">
            <UserNav />

            <main id="main-content" tabIndex={-1} className="p-6 max-w-4xl mx-auto animate-fade-in">
                {user && <MembershipCard paidOn={user.membershipPaidOn} />}
                <header className="mb-8">
                    <h1 className="text-3xl font-bold mb-2">Moje rezervacije</h1>
                    <p className="text-slate-400">Pregled svih vaših prijava na treninge</p>
                </header>

                <div className="space-y-4">
                    {isLoading ? (
                        <div className="glass-card p-12 text-center">
                            <div className="text-lg font-bold animate-pulse gradient-text">Učitavanje rezervacija...</div>
                        </div>
                    ) : reservations.length > 0 ? (
                        reservations.map((res) => (
                            <div key={res.id} className={`glass-card flex flex-col md:flex-row justify-between items-center gap-6 ${res.status === 'cancelled' ? 'opacity-50 grayscale' : ''
                                }`}>
                                <div className="flex items-center gap-6 w-full md:w-auto">
                                    <div className="bg-pink-300/20 p-4 rounded-2xl text-center min-w-[100px]">
                                        <p className="text-xs font-bold text-pink-300 uppercase">{formatInTimeZone(new Date(res.slot.date), 'UTC', 'EEE', { locale: hr })}</p>
                                        <p className="text-2xl font-bold">{formatInTimeZone(new Date(res.slot.date), 'UTC', 'd.M.')}</p>
                                    </div>

                                    <div>
                                        <h3 className="text-xl font-bold">{res.slot.startTime} - {res.slot.endTime}</h3>
                                        <p className="text-slate-400 text-sm">Grupni trening snage</p>
                                        {res.slot.isClosed && <p className="text-sm text-amber-300 mt-2">Trening se ne održava. Prijava je sačuvana.</p>}
                                        <div className="mt-2 flex items-center gap-2">
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${res.status === 'active' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-500'
                                                }`}>
                                                {res.status === 'active' ? (res.slot.isClosed ? 'DAN ZATVOREN' : 'Prijavljena si') : res.status === 'waiting' ? (clock.getTime() >= trainingStart(res.slot.date, res.slot.startTime).getTime() - 30 * 60_000 ? 'Popis je konačan. Nisi dobila mjesto.' : 'Na listi čekanja — provjeri status 30 minuta prije treninga') : res.status === 'late_cancelled' ? 'Kasna odjava' : 'OTKAZANO'}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                <div className="w-full md:w-auto">
                                    {['active', 'waiting'].includes(res.status) && (
                                        <button
                                            disabled={new Date() >= trainingStart(res.slot.date, res.slot.startTime)}
                                            onClick={() => handleCancel(res.id)}
                                            className="btn-danger w-full md:w-auto"
                                        >
                                            {res.status === 'waiting' ? 'Makni me s liste čekanja' : canCancelReservation(res.slot.date, res.slot.startTime) ? 'Otkaži trening' : 'Ne mogu doći'}
                                        </button>
                                    )}
                                    {res.status === 'cancelled' && (
                                        <div className="text-slate-500 text-sm italic">
                                            Otkazano {res.cancelledAt ? formatInTimeZone(new Date(res.cancelledAt), 'Europe/Zagreb', 'd.M. HH:mm') : ''}
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))
                    ) : (
                        <div className="glass-card p-12 text-center text-slate-500">
                            Nemate aktivnih rezervacija.
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
}
