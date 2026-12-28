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
  error?: { message?: string };
  quote?: Quote;
  available?: boolean;
  availableRooms?: number;
  bookingReference?: string;
  status?: string;
  holdExpiresAt?: string;
};

const fieldClass =
  "mt-1 w-full rounded-lg border border-white/25 bg-[#071b3a] px-3 py-2.5 text-sm text-white outline-none focus:border-[#cda95c] focus:ring-2 focus:ring-[#cda95c]/30";

function normalizeTime(time: string | undefined, fallback: "14:00" | "11:00"): string {
  if (!time) return `${fallback}:00`;
  const trimmed = time.trim();
  if (/^\d{2}:\d{2}:\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{2}:\d{2}$/u.test(trimmed)) return `${trimmed}:00`;
  return `${fallback}:00`;
}

function hotelDateTime(date: string, time: string | undefined, fallback: "14:00" | "11:00") {
  return `${date}T${normalizeTime(time, fallback)}+05:30`;
}

function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return "";
  return formatLocalIsoDate(new Date(parts[0]!, parts[1]! - 1, parts[2]! + days));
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
  details?: BookingDetails;
  initialRoomId?: string | undefined;
  catalogLoading?: boolean;
  catalogError?: string | null;
}) {
  const dialogRef = useDialogAccessibility(open, onClose);
  const rawRoomTypes = details?.roomTypes;
  const defaultRoomId = useMemo(() => {
    if (initialRoomId && rooms.some((room) => room.id === initialRoomId)) return initialRoomId;
    const desired = Array.isArray(rawRoomTypes) ? rawRoomTypes[0]?.toLowerCase() : undefined;
    return (
      rooms.find((room) => room.slug === desired || room.name.toLowerCase() === desired)?.id ??
      rooms[0]?.id ??
      ""
    );
  }, [initialRoomId, rawRoomTypes, rooms]);
  const [roomTypeId, setRoomTypeId] = useState(defaultRoomId);
  const [checkIn, setCheckIn] = useState(details?.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(details?.checkOut ?? "");
  const [adults, setAdults] = useState(details?.adults ?? 2);
  const [children, setChildren] = useState(details?.children ?? 0);
  const [roomCount, setRoomCount] = useState(details?.rooms ?? 1);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [availabilityResult, setAvailabilityResult] = useState<{
    availableRooms: number;
    requestedRooms: number;
  } | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [bookingReference, setBookingReference] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);

  const todayIso = formatLocalIsoDate(new Date());
  const minCheckOutIso = checkIn ? addDaysToIsoDate(checkIn, 1) : addDaysToIsoDate(todayIso, 1);

  const activeRoomTypeId = rooms.some((room) => room.id === roomTypeId)
    ? roomTypeId
    : defaultRoomId;
  const selectedRoom = rooms.find((room) => room.id === activeRoomTypeId);
  const allRatePlans = selectedRoom?.rate_plans ?? [];
  // validTo is the last night that the plan covers.
  const lastNight = checkOut ? addDaysToIsoDate(checkOut, -1) : "";
  const ratePlans = allRatePlans.filter(
    (plan) =>
      (!plan.validFrom || !checkIn || plan.validFrom <= checkIn) &&
      (!plan.validTo || !lastNight || plan.validTo >= lastNight),
  );
  const [ratePlanId, setRatePlanId] = useState("");
  const selectedRatePlan = ratePlans.find((plan) => plan.id === ratePlanId) ?? ratePlans[0];

  const stayChanged = () => {
    idempotencyKey.current = null;
    setAvailabilityResult(null);
    setQuote(null);
    setBookingReference(null);
    setError(null);
  };

  const contactChanged = () => {
    idempotencyKey.current = null;
    setBookingReference(null);
    setError(null);
  };

  async function responseBody(response: Response) {
    const body = (await response.json().catch(() => ({}))) as NoticeResponse;
    if (!response.ok) {
      throw new Error(body.detail ?? body.error?.message ?? `Request failed (${response.status}).`);
    }
    return body;
  }

  async function checkAvailability(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeRoomTypeId || !checkIn || !checkOut) {
      setError("Choose a room type and valid stay dates.");
      return;
    }
    if (checkIn < todayIso) {
      setError("Check-in date cannot be in the past.");
      return;
    }
    if (checkOut <= checkIn) {
      setError("Check-out must be at least one night after check-in.");
      return;
    }
    setBusy(true);
    setError(null);
    setQuote(null);
    setBookingReference(null);
    try {
      const checkInAt = hotelDateTime(checkIn, selectedRatePlan?.checkInTime, "14:00");
      const checkOutAt = hotelDateTime(checkOut, selectedRatePlan?.checkOutTime, "11:00");
      const params = new URLSearchParams({
        room_type_id: activeRoomTypeId,
        check_in_at: checkInAt,
        check_out_at: checkOutAt,
        rooms: String(roomCount),
        adults: String(adults),
        children: String(children),
      });
      const availability = await responseBody(
        await apiFetch(`/hotel/public/room-availability?${params}`),
      );
      setAvailabilityResult({
        availableRooms: availability.availableRooms ?? 0,
        requestedRooms: roomCount,
      });
      if (!availability.available) {
        setError("There are not enough rooms for those dates and guests.");
        return;
      }
      if (!selectedRatePlan) return;
      const quoteResponse = await responseBody(
        await apiFetch("/hotel/public/room-quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            room_type_id: activeRoomTypeId,
            rate_plan_id: selectedRatePlan.id,
            check_in_at: checkInAt,
            check_out_at: checkOutAt,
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
    const trimmedName = fullName.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();
    if (trimmedName.length < 2) {
      setError("Please enter your full name (at least 2 characters).");
      return;
    }
    if (trimmedPhone.length < 5) {
      setError("Please enter a valid contact phone number.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      idempotencyKey.current ??= crypto.randomUUID();
      const checkInAt = hotelDateTime(checkIn, selectedRatePlan.checkInTime, "14:00");
      const checkOutAt = hotelDateTime(checkOut, selectedRatePlan.checkOutTime, "11:00");
      const response = await apiFetch("/hotel/public/room-reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey.current,
        },
        body: JSON.stringify({
          full_name: trimmedName,
          email: trimmedEmail || null,
          phone: trimmedPhone,
          room_type_id: activeRoomTypeId,
          rate_plan_id: selectedRatePlan.id,
          check_in_at: checkInAt,
          check_out_at: checkOutAt,
          adults,
          children,
          rooms: roomCount,
          meal_plan: selectedRatePlan.mealPlan,
          expected_total: quote.breakdown.total,
        }),
      });
      const result = await responseBody(response);
      setBookingReference(result.bookingReference ?? null);
      setAvailabilityResult(null);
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
      data-lenis-prevent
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
                    stayChanged();
                    setRoomTypeId(event.target.value);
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
                Check-in
                <input
                  required
                  type="date"
                  min={todayIso}
                  value={checkIn}
                  onChange={(event) => {
                    stayChanged();
                    const nextCheckIn = event.target.value;
                    setCheckIn(nextCheckIn);
                    if (checkOut && nextCheckIn && checkOut <= nextCheckIn) {
                      setCheckOut(addDaysToIsoDate(nextCheckIn, 1));
                    }
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Check-out
                <input
                  required
                  type="date"
                  min={minCheckOutIso}
                  value={checkOut}
                  onChange={(event) => {
                    stayChanged();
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
                    stayChanged();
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
                    stayChanged();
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
                    stayChanged();
                    setRoomCount(Number(event.target.value));
                  }}
                  className={fieldClass}
                />
              </label>
            </div>

            {ratePlans.length > 1 ? (
              <label className="block text-sm">
                Rate plan
                <select
                  value={selectedRatePlan?.id ?? ""}
                  onChange={(event) => {
                    stayChanged();
                    setRatePlanId(event.target.value);
                  }}
                  className={fieldClass}
                >
                  {ratePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {availabilityResult !== null ? (
              <p
                className="rounded-lg border border-[#cda95c]/40 px-4 py-3 text-sm text-[#f2d89a]"
                role="status"
              >
                {availabilityResult.availableRooms >= availabilityResult.requestedRooms ? (
                  <>
                    {availabilityResult.requestedRooms} requested room
                    {availabilityResult.requestedRooms === 1 ? " is" : "s are"} available for
                    these dates.
                    {availabilityResult.availableRooms > availabilityResult.requestedRooms
                      ? ` ${availabilityResult.availableRooms} rooms are open in total.`
                      : ""}
                  </>
                ) : (
                  `Only ${availabilityResult.availableRooms} ${availabilityResult.availableRooms === 1 ? "room is" : "rooms are"} available; you requested ${availabilityResult.requestedRooms}.`
                )}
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
                    <dt>Tax{quote.breakdown.taxPercent == null ? "" : ` (${quote.breakdown.taxPercent}%)`}</dt>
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
                      contactChanged();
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
                      contactChanged();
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
                      contactChanged();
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
                disabled={busy}
                className="rounded-lg bg-[#cda95c] px-5 py-3 text-sm font-semibold text-[#051838] disabled:opacity-50"
              >
                {busy
                  ? "Checking..."
                  : ratePlans.length > 0
                    ? "Check availability and price"
                    : "Check availability"}
              </button>
              {quote ? (
                <button
                  type="button"
                  disabled={busy || fullName.trim().length < 2 || phone.trim().length < 5}
                  onClick={() => void submitReservation()}
                  className="rounded-lg border border-white/35 px-5 py-3 text-sm disabled:opacity-50"
                >
                  {busy ? "Submitting..." : "Request reservation"}
                </button>
              ) : null}
            </div>
            {ratePlans.length === 0 ? (
              <p className="text-sm text-amber-200">
                No public rates are configured. You can still check availability; pricing and
                reservations require a rate plan.
              </p>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}
