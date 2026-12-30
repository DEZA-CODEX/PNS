"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { useDialogAccessibility } from "@/hooks/useDialogAccessibility";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import type { PublicRoomType } from "../types/public";

type Quote = {
  currency: string;
  nights: number;
  bookingPolicy?: string;
  nightlyRates: Array<{
    date: string;
    unitPrice: number | string;
    rooms: number;
    subtotal: number | string;
  }>;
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
  paymentStatus?: string;
  paymentMethod?: string;
  checkIn?: string;
  checkOut?: string;
  roomType?: string;
  roomNumbers?: string[];
  rooms?: number;
  guests?: { adults: number; children: number };
  mealPlan?: string;
  verificationId?: string;
  message?: string;
  customerId?: string;
  customerAccessToken?: string;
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

function displayBookingDate(value: string | undefined, fallback: string): string {
  const date = (value ?? fallback).slice(0, 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf())) return value ?? fallback;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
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
  const [consentGiven, setConsentGiven] = useState(false);
  const [verificationId, setVerificationId] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [resendCountdown, setResendCountdown] = useState(0);
  const [resending, setResending] = useState(false);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerAccessToken, setCustomerAccessToken] = useState<string | null>(null);
  const [availabilityResult, setAvailabilityResult] = useState<{
    availableRooms: number;
    requestedRooms: number;
  } | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [confirmation, setConfirmation] = useState<NoticeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = window.setTimeout(
      () => setResendCountdown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendCountdown]);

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
    setConfirmation(null);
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
    idempotencyKey.current = null;
    setQuote(null);
    setConfirmation(null);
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

  async function beginCustomerRegistration(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await apiFetch("/hotel/public/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          consent_given: consentGiven,
        }),
      });
      const result = await responseBody(response);
      setVerificationId(result.verificationId ?? null);
      setVerificationNotice(
        `${result.message ?? "A six-digit code has been queued."} Check your inbox and spam folder; it expires in 10 minutes.`,
      );
      setResendCountdown(60);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Verification could not be started.");
    } finally {
      setBusy(false);
    }
  }

  async function resendCustomerEmailCode() {
    if (!verificationId || resendCountdown > 0) return;
    setBusy(true);
    setResending(true);
    setError(null);
    setVerificationNotice(null);
    try {
      const response = await apiFetch("/hotel/public/customers/resend-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verification_id: verificationId }),
      });
      const result = await responseBody(response);
      setVerificationId(result.verificationId ?? verificationId);
      setVerificationCode("");
      setVerificationNotice(
        `${result.message ?? "A new code has been queued."} Check your inbox and spam folder; the previous code is no longer valid.`,
      );
      setResendCountdown(60);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "A new code could not be requested.");
    } finally {
      setResending(false);
      setBusy(false);
    }
  }

  async function verifyCustomerEmail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!verificationId) return;
    setBusy(true);
    setError(null);
    setVerificationNotice(null);
    try {
      const response = await apiFetch("/hotel/public/customers/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verification_id: verificationId, code: verificationCode }),
      });
      const result = await responseBody(response);
      setCustomerId(result.customerId ?? null);
      setCustomerAccessToken(result.customerAccessToken ?? null);
      setVerificationId(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Email verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReservation() {
    if (!selectedRatePlan || !quote || !customerId || !customerAccessToken) return;
    setBusy(true);
    setError(null);
    try {
      const requestKey = (idempotencyKey.current ??= crypto.randomUUID());
      const guestsByRoom = Array.from({ length: roomCount }, (_, index) => ({
        adults: Math.floor(adults / roomCount) + (index < adults % roomCount ? 1 : 0),
        children: Math.floor(children / roomCount) + (index < children % roomCount ? 1 : 0),
      }));
      const response = await apiFetch("/hotel/public/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          customer_id: customerId,
          customer_access_token: customerAccessToken,
          room_type_id: activeRoomTypeId,
          rate_plan_id: selectedRatePlan.id,
          check_in: checkIn,
          check_out: checkOut,
          rooms: guestsByRoom,
          meal_plan: selectedRatePlan.mealPlan,
          payment_method: "pay_at_hotel",
          idempotency_key: requestKey,
          expected_total: quote.breakdown.total,
        }),
      });
      const result = await responseBody(response);
      setConfirmation(result);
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

        {confirmation ? (
          <div
            className="mt-7 rounded-xl border border-emerald-300/40 bg-emerald-900/20 p-5"
            role="status"
          >
            <h3 className="text-lg font-semibold">Booking confirmed</h3>
            <p className="mt-2 text-sm text-white/80">Your reservation has been created.</p>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-white/60">Booking reference</dt>
                <dd className="font-semibold">{confirmation.bookingReference}</dd>
              </div>
              <div>
                <dt className="text-white/60">Room type</dt>
                <dd>{confirmation.roomType ?? selectedRoom?.name}</dd>
              </div>
              <div>
                <dt className="text-white/60">Check-in</dt>
                <dd>{displayBookingDate(confirmation.checkIn, checkIn)}</dd>
              </div>
              <div>
                <dt className="text-white/60">Check-out</dt>
                <dd>{displayBookingDate(confirmation.checkOut, checkOut)}</dd>
              </div>
              <div>
                <dt className="text-white/60">Rooms</dt>
                <dd>{confirmation.rooms ?? roomCount}</dd>
              </div>
              <div>
                <dt className="text-white/60">Guests</dt>
                <dd>
                  {confirmation.guests?.adults ?? adults} adults ·{" "}
                  {confirmation.guests?.children ?? children} children
                </dd>
              </div>
              <div>
                <dt className="text-white/60">Meal plan</dt>
                <dd>{confirmation.mealPlan ?? selectedRatePlan?.mealPlan ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-white/60">Allocated rooms</dt>
                <dd>{confirmation.roomNumbers?.join(", ") || "Assigned"}</dd>
              </div>
              <div>
                <dt className="text-white/60">Total payable</dt>
                <dd>
                  {confirmation.quote
                    ? money(confirmation.quote.breakdown.total, confirmation.quote.currency)
                    : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-white/60">Payment</dt>
                <dd>Pay at hotel · Unpaid</dd>
              </div>
            </dl>
            <p className="mt-4 text-sm text-white/75">
              A booking confirmation email has been queued for {email}.
            </p>
          </div>
        ) : !customerId || !customerAccessToken ? (
          <section className="mt-7 space-y-5">
            {verificationId ? (
              <form onSubmit={(event) => void verifyCustomerEmail(event)} className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold">Verify your email</h3>
                  <p className="mt-1 text-sm text-white/70">
                    Enter the six digit code queued for {email}. Check your spam or junk folder if
                    it is missing.
                  </p>
                </div>
                <label className="block text-sm">
                  Verification code
                  <input
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    minLength={6}
                    maxLength={6}
                    autoComplete="one-time-code"
                    value={verificationCode}
                    onChange={(event) =>
                      setVerificationCode(event.target.value.replace(/[^0-9]/gu, "").slice(0, 6))
                    }
                    className={fieldClass}
                  />
                </label>
                {error ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-red-300/50 px-4 py-3 text-sm text-red-100"
                  >
                    {error}
                  </p>
                ) : null}
                {verificationNotice ? (
                  <p
                    role="status"
                    className="rounded-lg border border-emerald-300/40 px-4 py-3 text-sm text-emerald-100"
                  >
                    {verificationNotice}
                  </p>
                ) : null}
                <button
                  type="submit"
                  disabled={busy || verificationCode.length !== 6}
                  className="rounded-lg bg-[#cda95c] px-5 py-3 text-sm font-semibold text-[#051838] disabled:opacity-50"
                >
                  {busy ? "Verifying..." : "Verify email and continue"}
                </button>
                <button
                  type="button"
                  onClick={() => void resendCustomerEmailCode()}
                  disabled={busy || resendCountdown > 0}
                  className="ml-3 rounded-lg border border-white/30 px-5 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {resending
                    ? "Sending..."
                    : resendCountdown > 0
                      ? `Resend code in ${resendCountdown}s`
                      : "Resend code"}
                </button>
              </form>
            ) : (
              <form
                onSubmit={(event) => void beginCustomerRegistration(event)}
                className="space-y-4"
              >
                <div>
                  <p className="text-xs uppercase tracking-[0.16em] text-[#cda95c]">Step 1</p>
                  <h3 className="mt-1 text-lg font-semibold">Your details</h3>
                  <p className="mt-1 text-sm text-white/70">
                    We’ll save your customer profile separately so you can use it for future
                    reservations.
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm">
                    Full name
                    <input
                      required
                      minLength={2}
                      maxLength={150}
                      autoComplete="name"
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <label className="text-sm">
                    Email address
                    <input
                      required
                      type="email"
                      maxLength={254}
                      autoComplete="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <label className="text-sm sm:col-span-2">
                    Mobile number with country code
                    <input
                      required
                      type="tel"
                      inputMode="tel"
                      pattern="\+[1-9][0-9]{7,14}"
                      placeholder="+919876543210"
                      autoComplete="tel"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value.replace(/\s/gu, ""))}
                      className={fieldClass}
                    />
                  </label>
                </div>
                <label className="flex items-start gap-3 text-sm text-white/80">
                  <input
                    required
                    type="checkbox"
                    checked={consentGiven}
                    onChange={(event) => setConsentGiven(event.target.checked)}
                    className="mt-1 accent-[#cda95c]"
                  />
                  <span>
                    I consent to PNS Hotel Nakshatra collecting and processing these details to
                    manage my reservation.
                  </span>
                </label>
                {error ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-red-300/50 px-4 py-3 text-sm text-red-100"
                  >
                    {error}
                  </p>
                ) : null}
                <button
                  type="submit"
                  disabled={busy || !consentGiven}
                  className="rounded-lg bg-[#cda95c] px-5 py-3 text-sm font-semibold text-[#051838] disabled:opacity-50"
                >
                  {busy ? "Sending code..." : "Continue to email verification"}
                </button>
              </form>
            )}
          </section>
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
                    {availabilityResult.requestedRooms === 1 ? " is" : "s are"} available for these
                    dates.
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
              <>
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
                      <dt>
                        Tax
                        {quote.breakdown.taxPercent == null
                          ? ""
                          : ` (${quote.breakdown.taxPercent}%)`}
                      </dt>
                      <dd>{money(quote.breakdown.tax, quote.currency)}</dd>
                    </div>
                    <div className="flex justify-between gap-3 border-t border-white/20 pt-2 text-base font-semibold text-white">
                      <dt>Total</dt>
                      <dd>{money(quote.breakdown.total, quote.currency)}</dd>
                    </div>
                  </dl>
                  <div className="mt-4 border-t border-white/20 pt-3">
                    <h4 className="text-sm font-semibold">Nightly rates</h4>
                    <ul className="mt-2 space-y-1 text-sm text-white/75">
                      {quote.nightlyRates.map((night) => (
                        <li
                          key={night.date}
                          className="flex flex-wrap justify-between gap-x-4 gap-y-1"
                        >
                          <span>
                            {displayBookingDate(night.date, night.date)} ·{" "}
                            {money(night.unitPrice, quote.currency)} × {night.rooms} room(s)
                          </span>
                          <span>{money(night.subtotal, quote.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
                <section className="rounded-xl border border-white/20 bg-white/5 p-4">
                  <h3 className="font-semibold">Booking policy</h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-white/75">
                    {quote.bookingPolicy?.trim() ||
                      "No additional policy is configured for this rate plan. Contact the hotel for current terms."}
                  </p>
                </section>
              </>
            ) : null}
            <p className="text-sm text-white/70">
              Booking for {fullName} ({email} · email verified).
            </p>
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
                  disabled={
                    busy ||
                    !availabilityResult ||
                    availabilityResult.availableRooms < roomCount ||
                    !quote
                  }
                  onClick={() => void submitReservation()}
                  className="rounded-lg border border-white/35 px-5 py-3 text-sm disabled:opacity-50"
                >
                  {busy ? "Processing reservation..." : "Book Now"}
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
