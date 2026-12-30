"use client";

import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "@/lib/api-client";

type Customer = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string;
  email_verified: boolean;
  mobile_verified: boolean;
  booking_count: number;
  created_at: string;
};

type Booking = {
  id: string;
  booking_reference: string;
  booking_type: string;
  status: string;
  payment_status: string;
  payment_method: string;
  total: number | string;
  currency: string;
  check_in_at?: string | null;
  check_out_at?: string | null;
  event_start_at?: string | null;
  event_end_at?: string | null;
  allocated_rooms?: Array<{ roomNumber: string; roomType: string }> | null;
};

type Consent = {
  consent_type: string;
  consent_given: boolean;
  policy_version: string;
  consented_at: string;
  withdrawn_at: string | null;
};

async function responseBody<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & {
    detail?: string;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(body.detail ?? body.error?.message ?? `Request failed (${response.status}).`);
  }
  return body;
}

function displayDate(value: string | null | undefined) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? value : parsed.toLocaleString("en-IN");
}

function displayMoney(value: number | string, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(value));
}

export function CustomerManagementPanel({ canManage }: { canManage: boolean }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [consents, setConsents] = useState<Consent[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCustomers = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const response = await apiFetch(
          `/hotel/admin/customers?search=${encodeURIComponent(appliedSearch)}&offset=${offset}&limit=25`,
          signal ? { signal } : undefined,
        );
        const result = await responseBody<{ items: Customer[]; total: number }>(response);
        setCustomers(result.items);
        setTotal(result.total);
      } catch (reason) {
        if (signal?.aborted) return;
        setError(
          reason instanceof Error ? reason.message : "Customer records could not be loaded.",
        );
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [appliedSearch, offset],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void loadCustomers(controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadCustomers]);

  const selectCustomer = async (customer: Customer) => {
    setSelected(customer);
    setName(customer.full_name);
    setEmail(customer.email ?? "");
    setPhone(customer.phone);
    setBookings([]);
    setConsents([]);
    setError(null);
    try {
      const [bookingResponse, consentResponse] = await Promise.all([
        apiFetch(`/hotel/admin/customers/${customer.id}/bookings`),
        apiFetch(`/hotel/admin/customers/${customer.id}/consents`),
      ]);
      const [bookingResult, consentResult] = await Promise.all([
        responseBody<{ items: Booking[] }>(bookingResponse),
        responseBody<{ items: Consent[] }>(consentResponse),
      ]);
      setBookings(bookingResult.items);
      setConsents(consentResult.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Customer history could not be loaded.");
    }
  };

  const saveCustomer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || !canManage) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await apiFetch(`/hotel/admin/customers/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: name.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
        }),
      });
      const result = await responseBody<{
        emailVerificationRequired: boolean;
        mobileVerificationRequired: boolean;
      }>(response);
      setNotice(
        [
          result.emailVerificationRequired
            ? "A verification code was sent to the new email address."
            : "Customer details saved.",
          result.mobileVerificationRequired ? "The new mobile number is marked unverified." : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
      setSelected({
        ...selected,
        full_name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        email_verified: result.emailVerificationRequired ? false : selected.email_verified,
        mobile_verified: result.mobileVerificationRequired ? false : selected.mobile_verified,
      });
      await loadCustomers();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Customer details could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    "mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm";

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(18rem,0.85fr)_minmax(0,1.5fr)]">
      <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-4 sm:p-5">
        <h2 className="text-lg font-semibold">Customer management</h2>
        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setOffset(0);
            setAppliedSearch(search.trim());
          }}
        >
          <label className="sr-only" htmlFor="customer-search">
            Search customers
          </label>
          <input
            id="customer-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name, email, or phone"
            className={fieldClass}
          />
          <button
            type="submit"
            className="shrink-0 rounded-lg bg-[#051838] px-4 py-2 text-sm text-white"
          >
            Search
          </button>
        </form>
        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </p>
        ) : null}
        <div className="mt-4 space-y-2" aria-live="polite">
          {loading ? (
            <p className="py-4 text-sm text-black/60">Loading customers…</p>
          ) : customers.length === 0 ? (
            <p className="py-4 text-sm text-black/60">No customers found.</p>
          ) : (
            customers.map((customer) => (
              <button
                key={customer.id}
                type="button"
                onClick={() => void selectCustomer(customer)}
                aria-pressed={selected?.id === customer.id}
                className={`w-full rounded-lg border p-3 text-left ${selected?.id === customer.id ? "border-[#cda95c] bg-[#cda95c]/10" : "border-[var(--color-border-warm)] bg-white/60"}`}
              >
                <span className="block font-medium">{customer.full_name}</span>
                <span className="mt-1 block break-all text-xs text-black/65">
                  {customer.email || "No email"} · {customer.phone}
                </span>
                <span className="mt-2 block text-xs text-black/60">
                  {customer.booking_count} booking(s) · Email{" "}
                  {customer.email_verified ? "verified" : "not verified"} · Mobile{" "}
                  {customer.mobile_verified ? "verified" : "not verified"}
                </span>
              </button>
            ))
          )}
        </div>
        <div className="mt-4 flex items-center justify-between text-sm">
          <span>{total} customer(s)</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - 25))}
              className="rounded border px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={offset + 25 >= total}
              onClick={() => setOffset(offset + 25)}
              className="rounded border px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        {!selected ? (
          <div className="rounded-xl border border-[var(--color-border-warm)] p-8 text-sm text-black/65">
            Choose a customer to view their booking history and consent records.
          </div>
        ) : (
          <>
            {notice ? (
              <p
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
              >
                {notice}
              </p>
            ) : null}
            {canManage ? (
              <form
                onSubmit={(event) => void saveCustomer(event)}
                className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-4 sm:p-5"
              >
                <h2 className="text-lg font-semibold">Customer details</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm">
                    Full name
                    <input
                      required
                      minLength={2}
                      maxLength={150}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <label className="text-sm">
                    Email
                    <input
                      required
                      type="email"
                      maxLength={254}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className={fieldClass}
                    />
                  </label>
                  <label className="text-sm">
                    Mobile number with country code
                    <input
                      required
                      type="tel"
                      pattern="\+[1-9][0-9]{7,14}"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value.replace(/\s/gu, ""))}
                      className={fieldClass}
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-[#051838] px-4 py-2 text-sm text-white disabled:opacity-50"
                    >
                      {saving ? "Saving…" : "Save customer"}
                    </button>
                  </div>
                </div>
                <p className="mt-3 text-xs text-black/60">
                  Changing email queues a verification code. Changing the mobile number marks it
                  unverified until a verification method is configured.
                </p>
              </form>
            ) : (
              <div className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-4 sm:p-5">
                <h2 className="text-lg font-semibold">Customer details</h2>
                <p className="mt-3 text-sm">
                  {selected.full_name} · {selected.email} · {selected.phone}
                </p>
              </div>
            )}

            <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-4 sm:p-5">
              <h2 className="text-lg font-semibold">Booking history</h2>
              {bookings.length === 0 ? (
                <p className="mt-3 text-sm text-black/60">No bookings found.</p>
              ) : (
                <div className="mt-3 space-y-3">
                  {bookings.map((booking) => (
                    <article
                      key={booking.id}
                      className="rounded-lg border border-[var(--color-border-warm)] bg-white/60 p-3 text-sm"
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{booking.booking_reference}</strong>
                        <span className="capitalize">
                          {booking.booking_type} · {booking.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <p className="mt-2">
                        {displayDate(booking.check_in_at ?? booking.event_start_at)} –{" "}
                        {displayDate(booking.check_out_at ?? booking.event_end_at)}
                      </p>
                      {booking.allocated_rooms?.length ? (
                        <p className="mt-1">
                          Rooms:{" "}
                          {booking.allocated_rooms
                            .map((room) => `${room.roomType} ${room.roomNumber}`)
                            .join(", ")}
                        </p>
                      ) : null}
                      <p className="mt-1">
                        {displayMoney(booking.total, booking.currency)} · Payment{" "}
                        {booking.payment_status} ({booking.payment_method.replaceAll("_", " ")})
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-4 sm:p-5">
              <h2 className="text-lg font-semibold">Consent records</h2>
              {consents.length === 0 ? (
                <p className="mt-3 text-sm text-black/60">No consent records found.</p>
              ) : (
                <ul className="mt-3 space-y-2 text-sm">
                  {consents.map((consent, index) => (
                    <li
                      key={`${consent.consent_type}-${consent.consented_at}-${index}`}
                      className="rounded-lg border border-[var(--color-border-warm)] bg-white/60 p-3"
                    >
                      {consent.consent_type.replaceAll("_", " ")} ·{" "}
                      {consent.consent_given ? "Given" : "Declined"} · Policy{" "}
                      {consent.policy_version} · {displayDate(consent.consented_at)}
                      {consent.withdrawn_at
                        ? ` · Withdrawn ${displayDate(consent.withdrawn_at)}`
                        : ""}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </section>
    </div>
  );
}
