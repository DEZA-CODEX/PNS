"use client";

import { useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { useDialogAccessibility } from "@/hooks/useDialogAccessibility";

export type PublicBanquetHall = {
  id: string;
  name: string;
  slug: string;
  description: string;
  seating_capacity: number;
  min_guests: number;
  max_guests: number;
  dimensions: string;
  floor: string;
  facilities: string[];
  setup_buffer_minutes: number;
  cleanup_buffer_minutes: number;
  images: Array<{ id: string; url: string; altText: string; isPrimary: boolean }>;
  specifications: Array<{ name: string; value: unknown; valueType: string }>;
  packages: Array<{ id: string; name: string; description: string; includedServices: string[] }>;
  rate_plans: Array<{
    id: string;
    packageId: string | null;
    name: string;
    pricingModel: string;
    basePrice: number | string;
    perPersonPrice: number | string;
    extraHourPrice: number | string;
    decorationCharge: number | string;
    taxPercent: number | string;
  }>;
};

type Quote = {
  currency: string;
  hours: number;
  breakdown: {
    venue: number | string;
    food: number | string;
    decoration: number | string;
    subtotal: number | string;
    taxPercent: number | string;
    tax: number | string;
    total: number | string;
  };
};

type ResponseBody = {
  detail?: string;
  error?: { message?: string };
  quote?: Quote;
  available?: boolean;
  bookingReference?: string;
  status?: string;
  holdExpiresAt?: string;
};

const fieldClass =
  "mt-1 w-full rounded-lg border border-white/25 bg-[#071b3a] px-3 py-2.5 text-sm text-white outline-none focus:border-[#cda95c] focus:ring-2 focus:ring-[#cda95c]/30";

function toHotelDateTime(value: string) {
  const trimmed = value.trim();
  if (/[zZ]$|[+-]\d{2}:\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u.test(trimmed)) return `${trimmed}+05:30`;
  return `${trimmed}:00+05:30`;
}

function formatPrice(value: number | string, currency: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export function formatBanquetRateLabel(plan: PublicBanquetHall["rate_plans"][number]): string {
  const base = Number(plan.basePrice);
  const perPerson = Number(plan.perPersonPrice);
  if (plan.pricingModel === "per_person" && perPerson > 0) {
    return base > 0
      ? `${formatPrice(base, "INR")} + ${formatPrice(perPerson, "INR")} / guest`
      : `${formatPrice(perPerson, "INR")} / guest`;
  }
  if (plan.pricingModel === "hourly" && base > 0) {
    return `${formatPrice(base, "INR")} / hour`;
  }
  if (perPerson > 0 && base <= 0) {
    return `${formatPrice(perPerson, "INR")} / guest`;
  }
  return formatPrice(base, "INR");
}

export function BanquetEnquiryPanel({
  open,
  onClose,
  halls,
  initialHallId,
}: {
  open: boolean;
  onClose: () => void;
  halls: PublicBanquetHall[];
  initialHallId?: string | undefined;
}) {
  const dialogRef = useDialogAccessibility(open, onClose);
  const defaultHallObj = halls.find((hall) => hall.id === initialHallId) ?? halls[0];
  const defaultHall = defaultHallObj?.id ?? "";
  const [hallId, setHallId] = useState(defaultHall);
  const [ratePlanId, setRatePlanId] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [guests, setGuests] = useState(Math.max(1, defaultHallObj?.min_guests ?? 1));
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [services, setServices] = useState("");
  const [notes, setNotes] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [bookingReference, setBookingReference] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);

  const activeHallId = halls.some((item) => item.id === hallId) ? hallId : defaultHall;
  const hall = halls.find((item) => item.id === activeHallId);
  const ratePlans = hall?.rate_plans ?? [];
  const activeRatePlan = ratePlans.find((plan) => plan.id === ratePlanId) ?? ratePlans[0];
  const availablePackages = hall?.packages ?? [];

  const eventChanged = () => {
    idempotencyKey.current = null;
    setQuote(null);
    setBookingReference(null);
    setError(null);
  };

  const contactChanged = () => {
    idempotencyKey.current = null;
    setBookingReference(null);
    setError(null);
  };

  async function readResponse(response: Response) {
    const body = (await response.json().catch(() => ({}))) as ResponseBody;
    if (!response.ok) {
      throw new Error(body.detail ?? body.error?.message ?? `Request failed (${response.status}).`);
    }
    return body;
  }

  async function calculateQuote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hall || !activeRatePlan || !startAt || !endAt) {
      setError("Choose a hall, rate, and event start and end times.");
      return;
    }
    if (new Date(endAt).getTime() <= new Date(startAt).getTime()) {
      setError("Event end time must be after the start time.");
      return;
    }
    setBusy(true);
    setError(null);
    setBookingReference(null);
    try {
      const start = toHotelDateTime(startAt);
      const end = toHotelDateTime(endAt);
      const params = new URLSearchParams({
        hall_id: hall.id,
        event_start_at: start,
        event_end_at: end,
        expected_guests: String(guests),
      });
      const availability = await readResponse(
        await apiFetch(`/hotel/public/banquet-availability?${params}`),
      );
      if (!availability.available) {
        setQuote(null);
        setError("This hall is not available for the selected time. Try another time or hall.");
        return;
      }
      const selectedPackage = activeRatePlan.packageId || null;
      const result = await readResponse(
        await apiFetch("/hotel/public/banquet-quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: fullName,
            email: email || null,
            phone,
            hall_id: hall.id,
            rate_plan_id: activeRatePlan.id,
            package_id: selectedPackage,
            event_start_at: start,
            event_end_at: end,
            expected_guests: guests,
            additional_services: services
              .split(",")
              .map((service) => service.trim())
              .filter(Boolean),
            notes,
          }),
        }),
      );
      setQuote(result.quote ?? null);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The banquet quote could not be calculated.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitEnquiry() {
    if (!hall || !activeRatePlan || !quote) return;
    const trimmedName = fullName.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();
    if (trimmedName.length < 2) {
      setError("Please enter your full name (at least 2 characters).");
      return;
    }
    if (trimmedPhone.length < 5) {
      setError("Please enter a valid phone number.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      idempotencyKey.current ??= crypto.randomUUID();
      const result = await readResponse(
        await apiFetch("/hotel/public/banquet-enquiries", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey.current,
          },
          body: JSON.stringify({
            full_name: trimmedName,
            email: trimmedEmail || null,
            phone: trimmedPhone,
            hall_id: hall.id,
            rate_plan_id: activeRatePlan.id,
            package_id: activeRatePlan.packageId || null,
            event_start_at: toHotelDateTime(startAt),
            event_end_at: toHotelDateTime(endAt),
            expected_guests: guests,
            additional_services: services
              .split(",")
              .map((service) => service.trim())
              .filter(Boolean),
            notes: notes.trim(),
          }),
        }),
      );
      setBookingReference(result.bookingReference ?? null);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The event enquiry could not be submitted.",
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
        aria-label="Close banquet enquiry"
        onClick={onClose}
        className="absolute inset-0 bg-[#04142f]/80 backdrop-blur-sm"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="banquet-enquiry-title"
        tabIndex={-1}
        className="absolute left-1/2 top-1/2 max-h-[92vh] w-[min(94vw,800px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#cda95c]/40 bg-[#051838] p-5 text-white shadow-2xl sm:p-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-[#cda95c]">
              Hotel PNS Nakshatra
            </p>
            <h2 id="banquet-enquiry-title" className="mt-2 font-display text-3xl sm:text-4xl">
              Plan your event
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
            <h3 className="text-lg font-semibold">Event enquiry received</h3>
            <p className="mt-2 text-sm text-white/80">
              Reference <strong>{bookingReference}</strong>. The hotel team will contact you to
              confirm details.
            </p>
          </div>
        ) : halls.length === 0 ? (
          <p className="mt-7 rounded-xl border border-white/20 p-4 text-sm text-white/75">
            No public banquet halls are currently available.
          </p>
        ) : (
          <form onSubmit={(event) => void calculateQuote(event)} className="mt-7 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm">
                Banquet hall
                <select
                  required
                  value={activeHallId}
                  onChange={(event) => {
                    eventChanged();
                    const nextId = event.target.value;
                    setHallId(nextId);
                    setRatePlanId("");
                    const nextHall = halls.find((item) => item.id === nextId);
                    if (nextHall) {
                      setGuests((current) =>
                        Math.min(
                          nextHall.max_guests,
                          Math.max(nextHall.min_guests, current),
                        ),
                      );
                    }
                  }}
                  className={fieldClass}
                >
                  {halls.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Rate / package
                <select
                  required
                  value={activeRatePlan?.id ?? ""}
                  onChange={(event) => {
                    eventChanged();
                    setRatePlanId(event.target.value);
                  }}
                  className={fieldClass}
                >
                  {ratePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} · {formatBanquetRateLabel(plan)}
                    </option>
                  ))}
                </select>
              </label>
              {availablePackages.length ? (
                <p className="self-end pb-2 text-sm text-white/70">
                  {availablePackages.find((item) => item.id === activeRatePlan?.packageId)?.name ??
                    "Choose a package-linked rate to include a package."}
                </p>
              ) : null}
              <label className="text-sm">
                Expected guests
                <input
                  required
                  type="number"
                  min={hall?.min_guests ?? 1}
                  max={hall?.max_guests ?? 10000}
                  value={guests}
                  onChange={(event) => {
                    eventChanged();
                    setGuests(Number(event.target.value));
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Event starts
                <input
                  required
                  type="datetime-local"
                  value={startAt}
                  onChange={(event) => {
                    eventChanged();
                    setStartAt(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Event ends
                <input
                  required
                  type="datetime-local"
                  min={startAt || undefined}
                  value={endAt}
                  onChange={(event) => {
                    eventChanged();
                    setEndAt(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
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
                  type="tel"
                  minLength={5}
                  maxLength={40}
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
                  type="email"
                  maxLength={254}
                  value={email}
                  onChange={(event) => {
                    contactChanged();
                    setEmail(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm">
                Additional services (comma-separated)
                <input
                  maxLength={1000}
                  value={services}
                  onChange={(event) => {
                    contactChanged();
                    setServices(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
              <label className="text-sm sm:col-span-2">
                Event notes
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={notes}
                  onChange={(event) => {
                    contactChanged();
                    setNotes(event.target.value);
                  }}
                  className={fieldClass}
                />
              </label>
            </div>

            {hall ? (
              <p className="rounded-lg border border-white/15 px-4 py-3 text-xs text-white/65">
                Setup buffer {hall.setup_buffer_minutes} min · Cleanup buffer{" "}
                {hall.cleanup_buffer_minutes} min
              </p>
            ) : null}
            {quote ? (
              <section
                className="rounded-xl border border-white/20 bg-white/5 p-4"
                aria-label="Event price estimate"
              >
                <h3 className="font-semibold">Estimated total · {quote.hours} hour(s)</h3>
                <dl className="mt-3 space-y-1.5 text-sm text-white/75">
                  <div className="flex justify-between gap-3">
                    <dt>Hall</dt>
                    <dd>{formatPrice(quote.breakdown.venue, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Food / per-person charges</dt>
                    <dd>{formatPrice(quote.breakdown.food, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Decoration</dt>
                    <dd>{formatPrice(quote.breakdown.decoration, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt>Tax ({quote.breakdown.taxPercent}%)</dt>
                    <dd>{formatPrice(quote.breakdown.tax, quote.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 border-t border-white/20 pt-2 text-base font-semibold text-white">
                    <dt>Total</dt>
                    <dd>{formatPrice(quote.breakdown.total, quote.currency)}</dd>
                  </div>
                </dl>
              </section>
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
                  disabled={busy}
                  onClick={() => void submitEnquiry()}
                  className="rounded-lg border border-white/35 px-5 py-3 text-sm disabled:opacity-50"
                >
                  {busy ? "Submitting..." : "Submit event enquiry"}
                </button>
              ) : null}
            </div>
            {ratePlans.length === 0 ? (
              <p className="text-sm text-amber-200">
                No public banquet rate is configured for this hall.
              </p>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}
