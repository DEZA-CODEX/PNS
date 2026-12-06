"use client";

import { useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { useDialogAccessibility } from "@/hooks/useDialogAccessibility";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import type { PublicRoomType } from "../types/public";

type Quote = {
  currency: string;
  nights: number;
  breakdown: {
    roomSubtotal: number | string;
    extraAdultCharges: number | string;
    extraChildCharges: number | string;
    foodCharges: number | string;
    subtotal: number | string;
    taxPercent: number | string;
    tax: number | string;
    total: number | string;
  };
};

type NoticeResponse = {
  detail?: string;
  quote?: Quote;
  available?: boolean;
  availableRooms?: number;
  bookingReference?: string;
  status?: string;
  holdExpiresAt?: string;
};

const fieldClass =
  "mt-1 w-full rounded-lg border border-white/25 bg-[#071b3a] px-3 py-2.5 text-sm text-white outline-none focus:border-[#cda95c] focus:ring-2 focus:ring-[#cda95c]/30";

function hotelDateTime(date: string, time: "14:00" | "11:00") {
  return `${date}T${time}:00+05:30`;
}

function money(value: number | string, currency: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export function RoomReservationPanel({
  open,
  onClose,
  rooms,
  details,
  initialRoomId,
  catalogLoading = false,
  catalogError = null,
}: {
  open: boolean;
  onClose: () => void;
  rooms: PublicRoomType[];
  details: BookingDetails;
  initialRoomId?: string | undefined;
  catalogLoading?: boolean;
  catalogError?: string | null;
}) {
  const dialogRef = useDialogAccessibility(open, onClose);
  const defaultRoomId = useMemo(() => {
    if (initialRoomId && rooms.some((room) => room.id === initialRoomId)) return initialRoomId;
    const desired = details.roomTypes[0]?.toLowerCase();
    return (
      rooms.find((room) => room.slug === desired || room.name.toLowerCase() === desired)?.id ??
      rooms[0]?.id ??
      ""
    );
  }, [details.roomTypes, initialRoomId, rooms]);
  const [roomTypeId, setRoomTypeId] = useState(defaultRoomId);
  const [ratePlanId, setRatePlanId] = useState("");
  const [checkIn, setCheckIn] = useState(details.checkIn);
  const [checkOut, setCheckOut] = useState(details.checkOut);
  const [adults, setAdults] = useState(details.adults);
  const [children, setChildren] = useState(details.children);
  const [roomCount, setRoomCount] = useState(details.rooms);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [availableRooms, setAvailableRooms] = useState<number | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [bookingReference, setBookingReference] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);

  const activeRoomTypeId = rooms.some((room) => room.id === roomTypeId)
    ? roomTypeId
    : defaultRoomId;
  const selectedRoom = rooms.find((room) => room.id === activeRoomTypeId);
  const ratePlans = selectedRoom?.rate_plans ?? [];
  const selectedRatePlan = ratePlans.find((plan) => plan.id === ratePlanId) ?? ratePlans[0];

  const formChanged = () => {
    idempotencyKey.current = null;
    setAvailableRooms(null);
    setQuote(null);
    setBookingReference(null);
    setError(null);
  };

  async function responseBody(response: Response) {
    const body = (await response.json().catch(() => ({}))) as NoticeResponse;
    if (!response.ok) throw new Error(body.detail ?? `Request failed (${response.status}).`);
    return body;
  }

  async function checkAvailability(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeRoomTypeId || !checkIn || !checkOut || !selectedRatePlan) {
      setError("Choose a room type, rate, and valid stay dates.");
      return;
    }
    if (checkOut <= checkIn) {
      setError("Check-out must be after check-in.");
      return;
    }
    setBusy(true);
    setError(null);
    setQuote(null);
    setBookingReference(null);
    try {
      const params = new URLSearchParams({
        room_type_id: activeRoomTypeId,
        check_in_at: hotelDateTime(checkIn, "14:00"),
        check_out_at: hotelDateTime(checkOut, "11:00"),
        rooms: String(roomCount),
        adults: String(adults),
        children: String(children),
      });
      const availability = await responseBody(
        await apiFetch(`/hotel/public/room-availability?${params}`),
      );
      setAvailableRooms(availability.availableRooms ?? 0);
      if (!availability.available) {
        setError("There are not enough rooms for those dates and guests.");
        return;
      }
      const quoteResponse = await responseBody(
        await apiFetch("/hotel/public/room-quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            room_type_id: activeRoomTypeId,
            rate_plan_id: selectedRatePlan.id,
            check_in_at: hotelDateTime(checkIn, "14:00"),
            check_out_at: hotelDateTime(checkOut, "11:00"),
            adults,
            children,
            rooms: roomCount,
            meal_plan: selectedRatePlan.mealPlan,
          }),
        }),
      );
      setQuote(quoteResponse.quote ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Availability could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReservation() {
    if (!selectedRatePlan || !quote) return;
    setBusy(true);
    setError(null);
    try {
      idempotencyKey.current ??= crypto.randomUUID();
      const response = await apiFetch("/hotel/public/room-reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey.current,
        },
        body: JSON.stringify({
          full_name: fullName,
          email: email || null,
          phone,
          room_type_id: activeRoomTypeId,
          rate_plan_id: selectedRatePlan.id,
          check_in_at: hotelDateTime(checkIn, "14:00"),
          check_out_at: hotelDateTime(checkOut, "11:00"),
          adults,
          children,
          rooms: roomCount,
          meal_plan: selectedRatePlan.mealPlan,
        }),
      });
      const result = await responseBody(response);
      setBookingReference(result.bookingReference ?? null);
      setAvailableRooms(null);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The reservation could not be submitted.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`fixed inset-0 z-[90] transition-opacity duration-300 ${
        open ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
      aria-hidden={!open}
      inert={!open}
    >
      <button
        type="button"
        aria-label="Close room reservation"
        onClick={onClose}
        className="absolute inset-0 bg-[#04142f]/80 backdrop-blur-sm"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-reservation-title"
        tabIndex={-1}
        className="absolute left-1/2 top-1/2 max-h-[92vh] w-[min(94vw,760px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#cda95c]/40 bg-[#051838] p-5 text-white shadow-2xl sm:p-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-[#cda95c]">
              Hotel PNS Nakshatra
            </p>
            <h2 id="room-reservation-title" className="mt-2 font-display text-3xl sm:text-4xl">
              Check room availability
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-white/30 px-3 py-1.5 text-sm"
          >
            Close
          </button>
        </div>

        {bookingReference ? (
          <div
            className="mt-7 rounded-xl border border-emerald-300/40 bg-emerald-900/20 p-5"
            role="status"
          >
            <h3 className="text-lg font-semibold">Reservation hold created</h3>
            <p className="mt-2 text-sm text-white/80">
              Reference <strong>{bookingReference}</strong>. The hotel team will confirm your
              booking.
            </p>
          </div>
        ) : catalogLoading ? (
          <p
            role="status"
            className="mt-7 rounded-xl border border-white/20 p-4 text-sm text-white/75"
          >
            Loading available room types...
          </p>
        ) : catalogError ? (
          <p
            role="alert"
            className="mt-7 rounded-xl border border-red-300/40 p-4 text-sm text-red-100"
          >
            {catalogError}
          </p>
        ) : rooms.length === 0 ? (
          <p className="mt-7 rounded-xl border border-white/20 p-4 text-sm text-white/75">
            No public room types are currently available.
          </p>
        ) : (
          <form onSubmit={(event) => void checkAvailability(event)} className="mt-7 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm">
                Room type
                <select
                  required
                  value={activeRoomTypeId}
                  onChange={(event) => {
                    formChanged();
                    setRoomTypeId(event.target.value);
                    setRatePlanId("");
                  }}
                  className={fieldClass}
                >
                  {rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Rate plan
                <select
                  required
                  value={selectedRatePlan?.id ?? ""}
                  onChange={(event) => {
                    formChanged();
                    setRatePlanId(event.target.value);
                  }}
                  className={fieldClass}
                >
                  {ratePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} · {money(plan.basePrice, plan.currency)} / night
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Check-in
                <input
                  required
                  type="date"
                  value={checkIn}
                  onChange={(event) => {
                    formChanged();
                    setCheckIn(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Check-out
                <input
                  required
                  type="date"
                  min={checkIn || undefined}
                  value={checkOut}
                  onChange={(event) => {
                    formChanged();
                    setCheckOut(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Adults
                <input
                  required
                  type="number"
                  min="1"
                  max="40"
                  value={adults}
                  onChange={(event) => {
                    formChanged();
                    setAdults(Number(event.target.value));
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Children
                <input
                  required
                  type="number"
                  min="0"
                  max="40"
                  value={children}
                  onChange={(event) => {
                    formChanged();
                    setChildren(Number(event.target.value));
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Rooms
                <input
                  required
                  type="number"
                  min="1"
                  max="20"
                  value={roomCount}
                  onChange={(event) => {
                    formChanged();
                    setRoomCount(Number(event.target.value));
                  }}
                  className={fieldClass}
                />
              </label>
              <p className="self-end pb-3 text-xs text-white/60">
                Check-in 2:00 PM · Check-out 11:00 AM IST
              </p>
            </div>

            {availableRooms !== null ? (
              <p
                className="rounded-lg border border-[#cda95c]/40 px-4 py-3 text-sm text-[#f2d89a]"
                role="status"
              >
                {availableRooms} room(s) available for these dates.
              </p>
            ) : null}
            {quote ? (
              <section
                className="rounded-xl border border-white/20 bg-white/5 p-4"
                aria-label="Price breakdown"
              >
                <h3 className="font-semibold">Estimated total · {quote.nights} night(s)</h3>
                <dl className="mt-3 space-y-1.5 text-sm text-white/75">
                  <div className="flex justify-between gap-3">
                    <dt>Rooms</dt>
                    <dd>{money(quote.breakdown.roomSubtotal, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Extra adult charges</dt>
                    <dd>{money(quote.breakdown.extraAdultCharges, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Extra child charges</dt>
                    <dd>{money(quote.breakdown.extraChildCharges, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Food charges</dt>
                    <dd>{money(quote.breakdown.foodCharges, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Tax ({quote.breakdown.taxPercent}%)</dt>
                    <dd>{money(quote.breakdown.tax, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 border-t border-white/20 pt-2 text-base font-semibold text-white">
                    <dt>Total</dt>
                    <dd>{money(quote.breakdown.total, quote.currency)}</dd>
                  </div>
                </dl>
              </section>
            ) : null}
            {quote ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="text-sm">
                  Full name
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    value={fullName}
                    onChange={(event) => {
                      formChanged();
                      setFullName(event.target.value);
                    }}
                    className={fieldClass}
                  />
                </label>
                <label className="text-sm">
                  Phone
                  <input
                    required
                    minLength={5}
                    maxLength={40}
                    type="tel"
                    value={phone}
                    onChange={(event) => {
                      formChanged();
                      setPhone(event.target.value);
                    }}
                    className={fieldClass}
                  />
                </label>
                <label className="text-sm">
                  Email (optional)
                  <input
                    maxLength={254}
                    type="email"
                    value={email}
                    onChange={(event) => {
                      formChanged();
                      setEmail(event.target.value);
                    }}
                    className={fieldClass}
                  />
                </label>
              </div>
            ) : null}
            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-red-300/50 bg-red-950/30 px-4 py-3 text-sm text-red-100"
              >
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={busy || ratePlans.length === 0}
                className="rounded-lg bg-[#cda95c] px-5 py-3 text-sm font-semibold text-[#051838] disabled:opacity-50"
              >
                {busy ? "Checking..." : "Check availability and price"}
              </button>
              {quote ? (
                <button
                  type="button"
                  disabled={busy || !fullName || !phone}
                  onClick={() => void submitReservation()}
                  className="rounded-lg border border-white/35 px-5 py-3 text-sm disabled:opacity-50"
                >
                  {busy ? "Submitting..." : "Request reservation"}
                </button>
              ) : null}
            </div>
            {ratePlans.length === 0 ? (
              <p className="text-sm text-amber-200">
                No public rates are configured for this room type.
              </p>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}
