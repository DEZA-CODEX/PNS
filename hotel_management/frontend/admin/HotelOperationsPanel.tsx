"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { safePublicImageUrl } from "@/lib/utils";

function toHotelIsoDateTime(value: string): string {
  const trimmed = value.trim();
  if (/[zZ]$|[+-]\d{2}:\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u.test(trimmed)) return `${trimmed}+05:30`;
  return `${trimmed}:00+05:30`;
}

function currentHotelMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

type Choice = { id: string; name: string };
type Item = Record<string, unknown> & {
  id: string;
  name?: unknown;
  value_type?: unknown;
  is_archived?: unknown;
  is_active?: unknown;
  is_primary?: unknown;
  currency?: unknown;
  base_price?: unknown;
  extra_adult_price?: unknown;
  extra_child_price?: unknown;
  food_price_per_person?: unknown;
  base_adults?: unknown;
  tax_mode?: unknown;
  valid_from?: unknown;
  valid_to?: unknown;
  check_in_time?: unknown;
  check_out_time?: unknown;
  description?: unknown;
  package_id?: unknown;
  per_person_price?: unknown;
  extra_hour_price?: unknown;
  decoration_charge?: unknown;
  meal_plan?: unknown;
  booking_policy?: unknown;
  rate_date?: unknown;
  override_price?: unknown;
  adjustment_type?: unknown;
  adjustment_value?: unknown;
  reason?: unknown;
  included_services?: unknown;
  pricing_model?: unknown;
  tax_percent?: unknown;
  url?: unknown;
  alt_text?: unknown;
  image_category?: unknown;
  display_order?: unknown;
  booking_id?: unknown;
  bookingId?: unknown;
  reservation_status?: unknown;
  booking_status?: unknown;
  status?: unknown;
  reservation_id?: unknown;
  booking_reference?: unknown;
  bookingReference?: unknown;
  customer_name?: unknown;
  full_name?: unknown;
  customer_email?: unknown;
  email?: unknown;
  customer_phone?: unknown;
  phone?: unknown;
  room_type_name?: unknown;
  hall_name?: unknown;
  check_in_at?: unknown;
  check_out_at?: unknown;
  event_start_at?: unknown;
  event_end_at?: unknown;
  block_start_at?: unknown;
  block_end_at?: unknown;
  notes?: unknown;
  additional_services?: unknown;
  total?: unknown;
  payment_status?: unknown;
  payment_method?: unknown;
  email_status?: unknown;
  room_number?: unknown;
  entry_type?: unknown;
  start_at?: unknown;
  end_at?: unknown;
  label?: unknown;
};
type Area =
  | "room-specifications"
  | "room-pricing"
  | "room-images"
  | "room-reservations"
  | "room-availability"
  | "banquet-specifications"
  | "banquet-packages"
  | "banquet-images"
  | "banquet-reservations"
  | "banquet-availability";

const fieldClass =
  "mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-gold)] focus:ring-2 focus:ring-[var(--color-gold)]/20";
const buttonClass =
  "rounded-lg bg-[#051838] px-4 py-2 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50";
const outlineButtonClass =
  "rounded-lg border border-[var(--color-border-warm)] px-3 py-1.5 text-sm";

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & {
    detail?: string;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(body.detail ?? body.error?.message ?? `Request failed (${response.status}).`);
  }
  return body;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return readJson<T>(await apiFetch(path, init));
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  min,
  step,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  type?: "text" | "number" | "date" | "time" | "datetime-local" | "url" | "email" | "tel";
  required?: boolean;
  min?: number | string | undefined;
  step?: string;
}) {
  return (
    <label className="block text-sm">
      {label}
      <input
        required={required}
        type={type}
        min={min}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={fieldClass}
      />
    </label>
  );
}

function Select({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={fieldClass}
      >
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Selector({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <Select
      label={label}
      value={value}
      items={[
        { value: "", label: `Select ${label.toLowerCase()}` },
        ...items.map((item) => ({ value: item.id, label: item.name })),
      ]}
      onChange={onChange}
    />
  );
}

function useFeedback() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const perform = useCallback(async (action: () => Promise<void>, successMessage?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (successMessage) setNotice(successMessage);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      if (reason instanceof Error && reason.name === "AbortError") return;
      setError(reason instanceof Error ? reason.message : "The hotel operation failed.");
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, notice, perform };
}

function Feedback({ error, notice }: { error: string | null; notice: string | null }) {
  return (
    <>
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      ) : null}
    </>
  );
}

function SpecificationWorkspace({
  kind,
  owners,
  canManage,
}: {
  kind: "room" | "banquet";
  owners: Choice[];
  canManage: boolean;
}) {
  const base = kind === "room" ? "room" : "banquet";
  const permissionLabel = kind === "room" ? "room type" : "banquet hall";
  const [ownerId, setOwnerId] = useState("");
  const [specifications, setSpecifications] = useState<Item[]>([]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [name, setName] = useState("");
  const [valueType, setValueType] = useState("text");
  const [displayOrder, setDisplayOrder] = useState("0");
  const [editingId, setEditingId] = useState<string | null>(null);
  const feedback = useFeedback();
  const { perform } = feedback;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const [specResult, assignments] = await Promise.all([
        request<{ items: Item[] }>(
          `/hotel/admin/${base}-specifications?include_archived=true`,
          signal ? { signal } : undefined,
        ),
        ownerId
          ? request<{ items: Array<{ specification_id: string; value: unknown }> }>(
              kind === "room"
                ? `/hotel/admin/room-types/${ownerId}/specifications`
                : `/hotel/admin/banquet-halls/${ownerId}/specifications`,
              signal ? { signal } : undefined,
            )
          : Promise.resolve({ items: [] }),
      ]);
      if (signal?.aborted) return;
      setSpecifications(specResult.items);
      setValues(
        Object.fromEntries(assignments.items.map((item) => [item.specification_id, item.value])),
      );
    },
    [base, kind, ownerId],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void perform(() => load(controller.signal)), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, perform]);

  function parseValue(spec: Item, raw: string): unknown {
    const type = String(spec.value_type);
    if (type === "number") return raw === "" ? null : Number(raw);
    if (type === "boolean") return raw === "true";
    if (type === "json") {
      if (!raw.trim()) return null;
      return JSON.parse(raw);
    }
    return raw;
  }

  async function saveSpecification(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await feedback.perform(
      async () => {
        const path = `/hotel/admin/${base}-specifications${editingId ? `/${editingId}` : ""}`;
        await request(path, {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            value_type: valueType,
            display_order: Number(displayOrder),
          }),
        });
        setName("");
        setDisplayOrder("0");
        setEditingId(null);
        await load();
      },
      editingId ? "Specification updated." : "Specification created.",
    );
  }

  async function saveAssignments(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ownerId) return;
    await feedback.perform(async () => {
      const cleanValues: Record<string, unknown> = {};
      for (const spec of specifications) {
        if (spec.is_archived) continue;
        const rawValue = values[spec.id];
        if (rawValue === undefined || rawValue === null || rawValue === "") continue;
        const type = String(spec.value_type);
        if (type === "json" && typeof rawValue === "string") {
          cleanValues[spec.id] = JSON.parse(rawValue);
        } else {
          cleanValues[spec.id] =
            type === "number" || type === "boolean" ? rawValue : String(rawValue);
        }
      }
      await request(
        kind === "room"
          ? `/hotel/admin/room-types/${ownerId}/specifications`
          : `/hotel/admin/banquet-halls/${ownerId}/specifications`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ values: cleanValues }),
        },
      );
      await load();
    }, `${permissionLabel} specifications saved.`);
  }

  async function archive(specification: Item) {
    if (!window.confirm(`Archive specification "${String(specification.name)}"?`)) return;
    await feedback.perform(async () => {
      await request(`/hotel/admin/${base}-specifications/${specification.id}/archive`, {
        method: "POST",
      });
      await load();
    }, "Specification archived.");
  }

  async function restore(specification: Item) {
    await feedback.perform(async () => {
      await request(`/hotel/admin/${base}-specifications/${specification.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_archived: false }),
      });
      await load();
    }, "Specification re-enabled.");
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_1.2fr]">
      <section className="space-y-4 rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <div>
          <h3 className="text-lg font-semibold">
            {kind === "room" ? "Room specifications" : "Banquet specifications"}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Define reusable, typed fields, then assign values per {permissionLabel}.
          </p>
        </div>
        {canManage ? (
          <form
            onSubmit={(event) => void saveSpecification(event)}
            className="grid gap-3 sm:grid-cols-[1fr_150px_120px_auto]"
          >
            <Field label="Specification name" value={name} onChange={setName} required />
            <Select
              label="Value type"
              value={valueType}
              onChange={setValueType}
              items={[
                { value: "text", label: "Text" },
                { value: "number", label: "Number" },
                { value: "boolean", label: "Boolean" },
                { value: "json", label: "JSON" },
              ]}
            />
            <Field
              label="Display order"
              type="number"
              min={0}
              value={displayOrder}
              onChange={setDisplayOrder}
              required
            />
            <div className="flex gap-2 self-end">
              <button disabled={feedback.busy || !name.trim()} className={buttonClass}>
                {editingId ? "Save" : "Add"}
              </button>
              {editingId ? (
                <button
                  type="button"
                  className={outlineButtonClass}
                  onClick={() => {
                    setEditingId(null);
                    setName("");
                    setValueType("text");
                    setDisplayOrder("0");
                  }}
                >
                  Cancel
                </button>
              ) : null}
            </div>
          </form>
        ) : null}
        <Feedback error={feedback.error} notice={feedback.notice} />
        <div className="divide-y rounded-lg border">
          {specifications.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              No specifications have been defined.
            </p>
          ) : (
            specifications.map((spec) => (
              <div
                key={spec.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
              >
                <span>
                  <strong>{String(spec.name)}</strong>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {String(spec.value_type)} · order {String(spec.display_order ?? 0)}
                    {spec.is_archived ? " · archived" : ""}
                  </span>
                </span>
                {canManage ? (
                  <span className="flex gap-2">
                    {!spec.is_archived ? (
                      <>
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() => {
                            setEditingId(spec.id);
                            setName(String(spec.name));
                            setValueType(String(spec.value_type));
                            setDisplayOrder(String(spec.display_order ?? 0));
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() => void archive(spec)}
                        >
                          Disable
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className={outlineButtonClass}
                        onClick={() => void restore(spec)}
                      >
                        Enable
                      </button>
                    )}
                  </span>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>
      <section className="space-y-4 rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <h3 className="text-lg font-semibold">Assign specifications</h3>
        <Selector label={permissionLabel} value={ownerId} items={owners} onChange={setOwnerId} />
        {ownerId ? (
          <form onSubmit={(event) => void saveAssignments(event)} className="space-y-4">
            {specifications.filter((spec) => !spec.is_archived).length === 0 ? (
              <p className="text-sm text-muted-foreground">Create a specification first.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {specifications
                  .filter((spec) => !spec.is_archived)
                  .map((spec) => (
                    <label key={spec.id} className="block text-sm">
                      {String(spec.name)}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({String(spec.value_type)})
                      </span>
                      {String(spec.value_type) === "boolean" ? (
                        <select
                          value={String(values[spec.id] ?? "")}
                          onChange={(event) =>
                            setValues((current) => ({
                              ...current,
                              [spec.id]:
                                event.target.value === "" ? "" : event.target.value === "true",
                            }))
                          }
                          className={fieldClass}
                        >
                          <option value="">Not set</option>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                        </select>
                      ) : (
                        <input
                          type={spec.value_type === "number" ? "number" : "text"}
                          step={spec.value_type === "number" ? "any" : undefined}
                          value={
                            values[spec.id] !== null && typeof values[spec.id] === "object"
                              ? JSON.stringify(values[spec.id])
                              : String(values[spec.id] ?? "")
                          }
                          onChange={(event) => {
                            const raw = event.target.value;
                            try {
                              setValues((current) => ({
                                ...current,
                                [spec.id]: raw === "" ? "" : parseValue(spec, raw),
                              }));
                            } catch {
                              setValues((current) => ({ ...current, [spec.id]: raw }));
                            }
                          }}
                          className={fieldClass}
                        />
                      )}
                    </label>
                  ))}
              </div>
            )}
            {canManage ? (
              <button disabled={feedback.busy} className={buttonClass}>
                Save assigned values
              </button>
            ) : null}
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            Choose a {permissionLabel} to edit its dynamic specification values.
          </p>
        )}
      </section>
    </div>
  );
}

function RoomPricingWorkspace({
  roomTypes,
  canManage,
}: {
  roomTypes: Choice[];
  canManage: boolean;
}) {
  const [roomTypeId, setRoomTypeId] = useState("");
  const [plans, setPlans] = useState<Item[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [dailyRates, setDailyRates] = useState<Item[]>([]);
  const [editingDailyRateId, setEditingDailyRateId] = useState<string | null>(null);
  const [newPlan, setNewPlan] = useState({
    name: "",
    booking_policy: "",
    meal_plan: "room_only",
    base_price: "0",
    extra_adult_price: "0",
    extra_child_price: "0",
    food_price_per_person: "0",
    tax_percent: "0",
    base_adults: "2",
    tax_mode: "flat",
    currency: "INR",
    valid_from: "",
    valid_to: "",
    check_in_time: "14:00",
    check_out_time: "11:00",
  });
  const [dailyRate, setDailyRate] = useState({
    rate_date: "",
    override_price: "",
    adjustment_type: "",
    adjustment_value: "",
    reason: "",
  });
  const feedback = useFeedback();
  const { perform } = feedback;
  const load = useCallback(
    async (signal?: AbortSignal, overridePlanId?: string) => {
      if (!roomTypeId) {
        setPlans([]);
        setDailyRates([]);
        return;
      }
      const result = await request<{ items: Item[] }>(
        `/hotel/admin/room-rate-plans?room_type_id=${encodeURIComponent(roomTypeId)}`,
        signal ? { signal } : undefined,
      );
      if (signal?.aborted) return;
      setPlans(result.items);
      const targetPlanId = overridePlanId ?? selectedPlanId;
      const validPlanId =
        targetPlanId && result.items.some((item) => item.id === targetPlanId) ? targetPlanId : "";
      if (targetPlanId !== validPlanId) setSelectedPlanId(validPlanId);
      if (validPlanId) {
        const rates = await request<{ items: Item[] }>(
          `/hotel/admin/room-rate-plans/${validPlanId}/daily-rates`,
          signal ? { signal } : undefined,
        );
        if (!signal?.aborted) setDailyRates(rates.items);
      } else {
        setDailyRates([]);
      }
    },
    [roomTypeId, selectedPlanId],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void perform(() => load(controller.signal)), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, perform]);

  async function savePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await feedback.perform(
      async () => {
        const preservedIsActive = editingPlanId
          ? plans.find((item) => item.id === editingPlanId)?.is_active !== false
          : true;
        const result = await request<{ item: Item }>(
          editingPlanId
            ? `/hotel/admin/room-rate-plans/${editingPlanId}`
            : "/hotel/admin/room-rate-plans",
          {
            method: editingPlanId ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              room_type_id: roomTypeId,
              name: newPlan.name,
              booking_policy: newPlan.booking_policy,
              meal_plan: newPlan.meal_plan,
              pricing_unit: "night",
              booking_mode: "overnight",
              base_price: Number(newPlan.base_price),
              extra_adult_price: Number(newPlan.extra_adult_price),
              extra_child_price: Number(newPlan.extra_child_price),
              food_price_per_person: Number(newPlan.food_price_per_person),
              tax_percent: Number(newPlan.tax_percent),
              base_adults: Number(newPlan.base_adults),
              tax_mode: newPlan.tax_mode,
              currency: newPlan.currency,
              valid_from: newPlan.valid_from || null,
              valid_to: newPlan.valid_to || null,
              check_in_time: newPlan.check_in_time,
              check_out_time: newPlan.check_out_time,
              is_active: preservedIsActive,
            }),
          },
        );
        setSelectedPlanId(result.item.id);
        setEditingPlanId(null);
        setNewPlan((current) => ({ ...current, name: "", booking_policy: "" }));
        await load(undefined, result.item.id);
      },
      editingPlanId ? "Room rate plan updated." : "Room rate plan created.",
    );
  }

  async function createDailyRate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPlanId) return;
    await feedback.perform(
      async () => {
        await request(
          `/hotel/admin/room-rate-plans/${selectedPlanId}/daily-rates${editingDailyRateId ? `/${editingDailyRateId}` : ""}`,
          {
            method: editingDailyRateId ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              rate_date: dailyRate.rate_date,
              override_price: dailyRate.override_price ? Number(dailyRate.override_price) : null,
              adjustment_type: dailyRate.override_price ? null : dailyRate.adjustment_type,
              adjustment_value: dailyRate.override_price
                ? null
                : Number(dailyRate.adjustment_value),
              reason: dailyRate.reason,
            }),
          },
        );
        setEditingDailyRateId(null);
        setDailyRate({
          rate_date: "",
          override_price: "",
          adjustment_type: "",
          adjustment_value: "",
          reason: "",
        });
        await load();
      },
      editingDailyRateId ? "Date-specific price updated." : "Date-specific price saved.",
    );
  }

  async function archivePlan(plan: Item) {
    if (!window.confirm(`Archive rate plan "${String(plan.name)}"?`)) return;
    await feedback.perform(async () => {
      await request(`/hotel/admin/room-rate-plans/${plan.id}/archive`, { method: "POST" });
      if (selectedPlanId === plan.id) setSelectedPlanId("");
      await load();
    }, "Rate plan archived.");
  }

  async function editPlan(plan: Item) {
    setEditingPlanId(plan.id);
    setNewPlan({
      name: String(plan.name ?? ""),
      booking_policy: String(plan.booking_policy ?? ""),
      meal_plan: String(plan.meal_plan ?? "room_only"),
      base_price: String(plan.base_price ?? "0"),
      extra_adult_price: String(plan.extra_adult_price ?? "0"),
      extra_child_price: String(plan.extra_child_price ?? "0"),
      food_price_per_person: String(plan.food_price_per_person ?? "0"),
      tax_percent: String(plan.tax_percent ?? "0"),
      base_adults: String(plan.base_adults ?? "2"),
      tax_mode: String(plan.tax_mode ?? "flat"),
      currency: String(plan.currency ?? "INR"),
      valid_from: String(plan.valid_from ?? "").slice(0, 10),
      valid_to: String(plan.valid_to ?? "").slice(0, 10),
      check_in_time: String(plan.check_in_time ?? "14:00").slice(0, 5),
      check_out_time: String(plan.check_out_time ?? "11:00").slice(0, 5),
    });
  }

  async function togglePlan(plan: Item) {
    const active = !plan.is_active;
    await feedback.perform(
      async () => {
        await request(`/hotel/admin/room-rate-plans/${plan.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: active }),
        });
        await load();
      },
      active ? "Rate plan enabled." : "Rate plan disabled.",
    );
  }

  async function deleteDailyRate(rate: Item) {
    if (!window.confirm("Delete this date-specific rate?")) return;
    await feedback.perform(async () => {
      await request(`/hotel/admin/room-rate-plans/${selectedPlanId}/daily-rates/${rate.id}`, {
        method: "DELETE",
      });
      await load();
    }, "Date-specific rate deleted.");
  }

  function editDailyRate(rate: Item) {
    setEditingDailyRateId(rate.id);
    setDailyRate({
      rate_date: String(rate.rate_date).slice(0, 10),
      override_price: rate.override_price == null ? "" : String(rate.override_price),
      adjustment_type: String(rate.adjustment_type ?? ""),
      adjustment_value: rate.adjustment_value == null ? "" : String(rate.adjustment_value),
      reason: String(rate.reason ?? ""),
    });
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <h3 className="text-lg font-semibold">Room rates and seasonal pricing</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Set night rates, food plans, additional guest charges, taxes, and date-specific overrides.
        </p>
        <div className="mt-4 max-w-md">
          <Selector
            label="Room type"
            value={roomTypeId}
            items={roomTypes}
            onChange={(id) => {
              setRoomTypeId(id);
              setSelectedPlanId("");
              setEditingPlanId(null);
              setEditingDailyRateId(null);
              setDailyRates([]);
            }}
          />
        </div>
        {canManage && roomTypeId ? (
          <form
            onSubmit={(event) => void savePlan(event)}
            className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <Field
              label="Rate name"
              value={newPlan.name}
              onChange={(v) => setNewPlan({ ...newPlan, name: v })}
              required
            />
            <label className="text-sm sm:col-span-2 xl:col-span-4">
              Booking and cancellation policy shown to guests
              <textarea
                rows={4}
                maxLength={4_000}
                value={newPlan.booking_policy}
                onChange={(event) => setNewPlan({ ...newPlan, booking_policy: event.target.value })}
                placeholder="Enter the approved terms for this rate plan."
                className="mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm"
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                Leave blank if this rate plan has no additional published terms.
              </span>
            </label>
            <Select
              label="Food plan"
              value={newPlan.meal_plan}
              onChange={(v) => setNewPlan({ ...newPlan, meal_plan: v })}
              items={[
                { value: "room_only", label: "Room only" },
                { value: "breakfast", label: "Breakfast" },
                { value: "half_board", label: "Half board" },
                { value: "full_board", label: "Full board" },
              ]}
            />
            <Field
              label="Base price / night"
              type="number"
              min={0}
              step="0.01"
              value={newPlan.base_price}
              onChange={(v) => setNewPlan({ ...newPlan, base_price: v })}
              required
            />
            <Field
              label="Extra adult"
              type="number"
              min={0}
              step="0.01"
              value={newPlan.extra_adult_price}
              onChange={(v) => setNewPlan({ ...newPlan, extra_adult_price: v })}
            />
            <Field
              label="Extra child"
              type="number"
              min={0}
              step="0.01"
              value={newPlan.extra_child_price}
              onChange={(v) => setNewPlan({ ...newPlan, extra_child_price: v })}
            />
            <Field
              label="Food charge / person"
              type="number"
              min={0}
              step="0.01"
              value={newPlan.food_price_per_person}
              onChange={(v) => setNewPlan({ ...newPlan, food_price_per_person: v })}
            />
            <Field
              label="Tax %"
              type="number"
              min={0}
              step="0.01"
              value={newPlan.tax_percent}
              onChange={(v) => setNewPlan({ ...newPlan, tax_percent: v })}
            />
            <Field
              label="Adults included per room"
              type="number"
              min={1}
              step="1"
              value={newPlan.base_adults}
              onChange={(v) => setNewPlan({ ...newPlan, base_adults: v })}
            />
            <label className="text-sm">
              Tax method
              <select
                value={newPlan.tax_mode}
                onChange={(e) => setNewPlan({ ...newPlan, tax_mode: e.target.value })}
                className="mt-1 w-full rounded-lg border px-3 py-2"
              >
                <option value="flat">Flat Tax %</option>
                <option value="gst_slab">GST slab per room per night</option>
              </select>
            </label>
            <Field
              label="Currency"
              value={newPlan.currency}
              onChange={(v) => setNewPlan({ ...newPlan, currency: v.toUpperCase() })}
              required
            />
            <Field
              label="Valid from"
              type="date"
              value={newPlan.valid_from}
              onChange={(v) => setNewPlan({ ...newPlan, valid_from: v })}
            />
            <Field
              label="Valid to"
              type="date"
              value={newPlan.valid_to}
              onChange={(v) => setNewPlan({ ...newPlan, valid_to: v })}
            />
            <Field
              label="Check-in time"
              type="time"
              value={newPlan.check_in_time}
              onChange={(v) => setNewPlan({ ...newPlan, check_in_time: v })}
              required
            />
            <Field
              label="Check-out time"
              type="time"
              value={newPlan.check_out_time}
              onChange={(v) => setNewPlan({ ...newPlan, check_out_time: v })}
              required
            />
            <button
              disabled={feedback.busy}
              className={`${buttonClass} sm:col-span-2 xl:col-span-4`}
            >
              {editingPlanId ? "Save rate plan" : "Create rate plan"}
            </button>
            {editingPlanId ? (
              <button
                type="button"
                className={`${outlineButtonClass} sm:col-span-2 xl:col-span-4`}
                onClick={() => {
                  setEditingPlanId(null);
                  setNewPlan((current) => ({
                    ...current,
                    name: "",
                    booking_policy: "",
                  }));
                }}
              >
                Cancel editing
              </button>
            ) : null}
          </form>
        ) : null}
      </section>
      <Feedback error={feedback.error} notice={feedback.notice} />
      {plans.length ? (
        <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
          <h3 className="font-semibold">Rate plans</h3>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {plans.map((plan) => (
              <article
                key={plan.id}
                className={`rounded-lg border p-4 ${selectedPlanId === plan.id ? "border-[#cda95c] bg-[#cda95c]/10" : ""}`}
              >
                <div className="flex justify-between gap-3">
                  <label className="flex cursor-pointer gap-3">
                    <input
                      type="radio"
                      name="room-rate-plan"
                      checked={selectedPlanId === plan.id}
                      onChange={() => setSelectedPlanId(plan.id)}
                    />
                    <span>
                      <strong>{String(plan.name)}</strong>
                      <span className="block text-sm">
                        {String(plan.currency)} {String(plan.base_price)} / night ·{" "}
                        {String(plan.meal_plan)}
                      </span>
                    </span>
                  </label>
                  {canManage ? (
                    <span className="flex gap-2">
                      <button
                        type="button"
                        className={outlineButtonClass}
                        onClick={() => void editPlan(plan)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={outlineButtonClass}
                        onClick={() => void togglePlan(plan)}
                      >
                        {plan.is_active ? "Disable" : "Enable"}
                      </button>
                      {plan.is_active ? (
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() => void archivePlan(plan)}
                        >
                          Archive
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : roomTypeId ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No rate plans are configured for this room type.
        </p>
      ) : null}
      {selectedPlanId ? (
        <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
          <h3 className="text-lg font-semibold">Date-specific rates</h3>
          {canManage ? (
            <form
              onSubmit={(event) => void createDailyRate(event)}
              className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
            >
              <Field
                label="Date"
                type="date"
                value={dailyRate.rate_date}
                onChange={(v) => setDailyRate({ ...dailyRate, rate_date: v })}
                required
              />
              <Field
                label="Override price (optional)"
                type="number"
                min={0}
                step="0.01"
                value={dailyRate.override_price}
                onChange={(v) =>
                  setDailyRate({
                    ...dailyRate,
                    override_price: v,
                    adjustment_type: v ? "" : dailyRate.adjustment_type,
                  })
                }
              />
              <Select
                label="Adjustment"
                value={dailyRate.adjustment_type}
                onChange={(v) =>
                  setDailyRate({ ...dailyRate, adjustment_type: v, override_price: "" })
                }
                items={[
                  { value: "", label: "No adjustment" },
                  { value: "fixed_increase", label: "Fixed increase" },
                  { value: "fixed_decrease", label: "Fixed decrease" },
                  { value: "percentage_increase", label: "Percentage increase" },
                  { value: "percentage_decrease", label: "Percentage decrease" },
                ]}
              />
              <Field
                label="Adjustment value"
                type="number"
                min={0}
                step="0.01"
                value={dailyRate.adjustment_value}
                onChange={(v) => setDailyRate({ ...dailyRate, adjustment_value: v })}
              />
              <Field
                label="Reason"
                value={dailyRate.reason}
                onChange={(v) => setDailyRate({ ...dailyRate, reason: v })}
              />
              <button
                disabled={
                  feedback.busy || (!dailyRate.override_price && !dailyRate.adjustment_type)
                }
                className={`${buttonClass} sm:col-span-2 xl:col-span-5`}
              >
                {editingDailyRateId ? "Update date rate" : "Save date rate"}
              </button>
              {editingDailyRateId ? (
                <button
                  type="button"
                  className={`${outlineButtonClass} sm:col-span-2 xl:col-span-5`}
                  onClick={() => {
                    setEditingDailyRateId(null);
                    setDailyRate({
                      rate_date: "",
                      override_price: "",
                      adjustment_type: "",
                      adjustment_value: "",
                      reason: "",
                    });
                  }}
                >
                  Cancel editing
                </button>
              ) : null}
            </form>
          ) : null}
          <div className="mt-4 divide-y rounded-lg border">
            {dailyRates.length ? (
              dailyRates.map((rate) => (
                <div
                  key={rate.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                >
                  <span>
                    {String(rate.rate_date)} ·{" "}
                    {rate.override_price != null
                      ? `Override ${rate.override_price}`
                      : `${String(rate.adjustment_type)} ${rate.adjustment_value}`}{" "}
                    · {String(rate.reason || "")}
                  </span>
                  {canManage ? (
                    <span className="flex gap-2">
                      <button
                        type="button"
                        className={outlineButtonClass}
                        onClick={() => editDailyRate(rate)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={outlineButtonClass}
                        onClick={() => void deleteDailyRate(rate)}
                      >
                        Delete
                      </button>
                    </span>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="p-3 text-sm text-muted-foreground">
                No date-specific prices are configured.
              </p>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function BanquetPricingWorkspace({ halls, canManage }: { halls: Choice[]; canManage: boolean }) {
  const [hallId, setHallId] = useState("");
  const [packages, setPackages] = useState<Item[]>([]);
  const [rates, setRates] = useState<Item[]>([]);
  const [editingPackageId, setEditingPackageId] = useState<string | null>(null);
  const [editingRateId, setEditingRateId] = useState<string | null>(null);
  const [packageForm, setPackageForm] = useState({ name: "", description: "", services: "" });
  const [rateForm, setRateForm] = useState({
    name: "",
    package_id: "",
    pricing_model: "per_hour",
    base_price: "0",
    per_person_price: "0",
    extra_hour_price: "0",
    decoration_charge: "0",
    tax_percent: "0",
    valid_from: "",
    valid_to: "",
  });
  const feedback = useFeedback();
  const { perform } = feedback;
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!hallId) {
        setPackages([]);
        setRates([]);
        return;
      }
      const [packageResult, rateResult] = await Promise.all([
        request<{ items: Item[] }>(
          `/hotel/admin/banquet-packages?hall_id=${encodeURIComponent(hallId)}`,
          signal ? { signal } : undefined,
        ),
        request<{ items: Item[] }>(
          `/hotel/admin/banquet-rate-plans?hall_id=${encodeURIComponent(hallId)}`,
          signal ? { signal } : undefined,
        ),
      ]);
      if (signal?.aborted) return;
      setPackages(packageResult.items);
      setRates(rateResult.items);
    },
    [hallId],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void perform(() => load(controller.signal)), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, perform]);

  async function savePackage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await feedback.perform(
      async () => {
        await request(
          editingPackageId
            ? `/hotel/admin/banquet-packages/${editingPackageId}`
            : "/hotel/admin/banquet-packages",
          {
            method: editingPackageId ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              hall_id: hallId,
              name: packageForm.name,
              description: packageForm.description,
              included_services: packageForm.services
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean),
              is_active: editingPackageId
                ? packages.find((item) => item.id === editingPackageId)?.is_active !== false
                : true,
            }),
          },
        );
        setEditingPackageId(null);
        setPackageForm({ name: "", description: "", services: "" });
        await load();
      },
      editingPackageId ? "Banquet package updated." : "Banquet package created.",
    );
  }

  async function saveRate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await feedback.perform(
      async () => {
        await request(
          editingRateId
            ? `/hotel/admin/banquet-rate-plans/${editingRateId}`
            : "/hotel/admin/banquet-rate-plans",
          {
            method: editingRateId ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              hall_id: hallId,
              package_id: rateForm.package_id || null,
              name: rateForm.name,
              pricing_model: rateForm.pricing_model,
              base_price: Number(rateForm.base_price),
              per_person_price: Number(rateForm.per_person_price),
              extra_hour_price: Number(rateForm.extra_hour_price),
              decoration_charge: Number(rateForm.decoration_charge),
              tax_percent: Number(rateForm.tax_percent),
              valid_from: rateForm.valid_from || null,
              valid_to: rateForm.valid_to || null,
              is_active: editingRateId
                ? rates.find((item) => item.id === editingRateId)?.is_active !== false
                : true,
            }),
          },
        );
        setEditingRateId(null);
        setRateForm((current) => ({ ...current, name: "" }));
        await load();
      },
      editingRateId ? "Banquet rate plan updated." : "Banquet rate plan created.",
    );
  }

  function editPackage(item: Item) {
    setEditingPackageId(item.id);
    setPackageForm({
      name: String(item.name ?? ""),
      description: String(item.description ?? ""),
      services: Array.isArray(item.included_services)
        ? item.included_services.map(String).join(", ")
        : "",
    });
  }

  function editRate(item: Item) {
    setEditingRateId(item.id);
    setRateForm({
      name: String(item.name ?? ""),
      package_id: String(item.package_id ?? ""),
      pricing_model: String(item.pricing_model ?? "per_hour"),
      base_price: String(item.base_price ?? "0"),
      per_person_price: String(item.per_person_price ?? "0"),
      extra_hour_price: String(item.extra_hour_price ?? "0"),
      decoration_charge: String(item.decoration_charge ?? "0"),
      tax_percent: String(item.tax_percent ?? "0"),
      valid_from: String(item.valid_from ?? "").slice(0, 10),
      valid_to: String(item.valid_to ?? "").slice(0, 10),
    });
  }

  async function toggleActive(path: string, active: boolean, label: string) {
    await feedback.perform(
      async () => {
        await request(path, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: active }),
        });
        await load();
      },
      `${label} ${active ? "enabled" : "disabled"}.`,
    );
  }

  async function archive(path: string, label: string) {
    if (!window.confirm(`Archive ${label}?`)) return;
    await feedback.perform(async () => {
      await request(path, { method: "POST" });
      await load();
    }, `${label} archived.`);
  }

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <div>
          <h3 className="text-lg font-semibold">Banquet packages and pricing</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Create package inclusions and hourly, half-day, full-day, per-person, or package rates.
          </p>
        </div>
        <div className="max-w-md">
          <Selector
            label="Banquet hall"
            value={hallId}
            items={halls}
            onChange={(nextHallId) => {
              setHallId(nextHallId);
              setEditingPackageId(null);
              setEditingRateId(null);
            }}
          />
        </div>
        {canManage && hallId ? (
          <div className="grid gap-6 xl:grid-cols-2">
            <form
              onSubmit={(event) => void savePackage(event)}
              className="space-y-3 rounded-lg border p-4"
            >
              <h4 className="font-semibold">{editingPackageId ? "Edit package" : "New package"}</h4>
              <Field
                label="Package name"
                value={packageForm.name}
                onChange={(v) => setPackageForm({ ...packageForm, name: v })}
                required
              />
              <label className="block text-sm">
                Description
                <textarea
                  rows={2}
                  value={packageForm.description}
                  onChange={(event) =>
                    setPackageForm({ ...packageForm, description: event.target.value })
                  }
                  className={fieldClass}
                />
              </label>
              <label className="block text-sm">
                Included services (comma-separated)
                <textarea
                  rows={2}
                  value={packageForm.services}
                  onChange={(event) =>
                    setPackageForm({ ...packageForm, services: event.target.value })
                  }
                  className={fieldClass}
                />
              </label>
              <button disabled={feedback.busy} className={buttonClass}>
                {editingPackageId ? "Save package" : "Create package"}
              </button>
              {editingPackageId ? (
                <button
                  type="button"
                  className={outlineButtonClass}
                  onClick={() => {
                    setEditingPackageId(null);
                    setPackageForm({ name: "", description: "", services: "" });
                  }}
                >
                  Cancel editing
                </button>
              ) : null}
            </form>
            <form
              onSubmit={(event) => void saveRate(event)}
              className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
            >
              <h4 className="font-semibold sm:col-span-2">
                {editingRateId ? "Edit rate plan" : "New rate plan"}
              </h4>
              <Field
                label="Rate name"
                value={rateForm.name}
                onChange={(v) => setRateForm({ ...rateForm, name: v })}
                required
              />
              <Select
                label="Pricing model"
                value={rateForm.pricing_model}
                onChange={(v) => setRateForm({ ...rateForm, pricing_model: v })}
                items={["per_hour", "half_day", "full_day", "per_person", "package"].map(
                  (item) => ({ value: item, label: item.replaceAll("_", " ") }),
                )}
              />
              <Select
                label="Package"
                value={rateForm.package_id}
                onChange={(v) => setRateForm({ ...rateForm, package_id: v })}
                items={[
                  { value: "", label: "No package" },
                  ...packages.map((item) => ({ value: item.id, label: String(item.name) })),
                ]}
              />
              <Field
                label="Base price"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.base_price}
                onChange={(v) => setRateForm({ ...rateForm, base_price: v })}
                required
              />
              <Field
                label="Per-person charge"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.per_person_price}
                onChange={(v) => setRateForm({ ...rateForm, per_person_price: v })}
              />
              <Field
                label="Extra-hour charge"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.extra_hour_price}
                onChange={(v) => setRateForm({ ...rateForm, extra_hour_price: v })}
              />
              <Field
                label="Decoration charge"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.decoration_charge}
                onChange={(v) => setRateForm({ ...rateForm, decoration_charge: v })}
              />
              <Field
                label="Tax %"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.tax_percent}
                onChange={(v) => setRateForm({ ...rateForm, tax_percent: v })}
              />
              <Field
                label="Valid from"
                type="date"
                value={rateForm.valid_from}
                onChange={(v) => setRateForm({ ...rateForm, valid_from: v })}
              />
              <Field
                label="Valid to"
                type="date"
                value={rateForm.valid_to}
                onChange={(v) => setRateForm({ ...rateForm, valid_to: v })}
              />
              <button disabled={feedback.busy} className={`${buttonClass} sm:col-span-2`}>
                {editingRateId ? "Save rate plan" : "Create rate plan"}
              </button>
              {editingRateId ? (
                <button
                  type="button"
                  className={`${outlineButtonClass} sm:col-span-2`}
                  onClick={() => {
                    setEditingRateId(null);
                    setRateForm((current) => ({ ...current, name: "" }));
                  }}
                >
                  Cancel editing
                </button>
              ) : null}
            </form>
          </div>
        ) : null}
      </section>
      <Feedback error={feedback.error} notice={feedback.notice} />
      {hallId ? (
        <div className="grid gap-6 xl:grid-cols-2">
          <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
            <h4 className="font-semibold">Packages</h4>
            <div className="mt-3 divide-y rounded-lg border">
              {packages.length ? (
                packages.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                    <span>
                      <strong>{String(item.name)}</strong>
                      <span className="block text-xs text-muted-foreground">
                        {Array.isArray(item.included_services)
                          ? item.included_services.map(String).join(" · ")
                          : ""}
                      </span>
                    </span>
                    {canManage ? (
                      <span className="flex gap-2">
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() => editPackage(item)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() =>
                            void toggleActive(
                              `/hotel/admin/banquet-packages/${item.id}`,
                              !item.is_active,
                              `Package ${String(item.name)}`,
                            )
                          }
                        >
                          {item.is_active ? "Disable" : "Enable"}
                        </button>
                        {item.is_active ? (
                          <button
                            type="button"
                            className={outlineButtonClass}
                            onClick={() =>
                              void archive(
                                `/hotel/admin/banquet-packages/${item.id}/archive`,
                                `package ${String(item.name)}`,
                              )
                            }
                          >
                            Archive
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="p-3 text-sm text-muted-foreground">No banquet packages configured.</p>
              )}
            </div>
          </section>
          <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
            <h4 className="font-semibold">Rate plans</h4>
            <div className="mt-3 divide-y rounded-lg border">
              {rates.length ? (
                rates.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                    <span>
                      <strong>{String(item.name)}</strong>
                      <span className="block text-xs text-muted-foreground">
                        {String(item.pricing_model).replaceAll("_", " ")} ·{" "}
                        {String(item.pricing_model) === "per_person" &&
                        Number(item.per_person_price ?? 0) > 0
                          ? `INR ${String(item.per_person_price)} / guest`
                          : `INR ${String(item.base_price)}`}{" "}
                        · tax {String(item.tax_percent)}%
                      </span>
                    </span>
                    {canManage ? (
                      <span className="flex gap-2">
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() => editRate(item)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={outlineButtonClass}
                          onClick={() =>
                            void toggleActive(
                              `/hotel/admin/banquet-rate-plans/${item.id}`,
                              !item.is_active,
                              `Rate ${String(item.name)}`,
                            )
                          }
                        >
                          {item.is_active ? "Disable" : "Enable"}
                        </button>
                        {item.is_active ? (
                          <button
                            type="button"
                            className={outlineButtonClass}
                            onClick={() =>
                              void archive(
                                `/hotel/admin/banquet-rate-plans/${item.id}/archive`,
                                `rate ${String(item.name)}`,
                              )
                            }
                          >
                            Archive
                          </button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="p-3 text-sm text-muted-foreground">
                  No banquet rate plans configured.
                </p>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

function MediaWorkspace({
  kind,
  owners,
  canManage,
}: {
  kind: "room" | "banquet";
  owners: Choice[];
  canManage: boolean;
}) {
  const [ownerId, setOwnerId] = useState("");
  const [images, setImages] = useState<Item[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [altText, setAltText] = useState("");
  const [imageCategory, setImageCategory] = useState("gallery");
  const [displayOrder, setDisplayOrder] = useState("0");
  const [isPrimary, setIsPrimary] = useState(false);
  const feedback = useFeedback();
  const { perform } = feedback;
  const collectionPath =
    kind === "room"
      ? `/hotel/admin/room-types/${ownerId}/images`
      : `/hotel/admin/banquet-halls/${ownerId}/images`;
  const prefix = kind === "room" ? "room" : "banquet";
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!ownerId) {
        setImages([]);
        return;
      }
      const result = await request<{ items: Item[] }>(
        collectionPath,
        signal ? { signal } : undefined,
      );
      if (!signal?.aborted) setImages(result.items);
    },
    [collectionPath, ownerId],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void perform(() => load(controller.signal)), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, perform]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ownerId || (!file && !imageUrl)) return;
    await feedback.perform(async () => {
      if (file) {
        const data = new FormData();
        data.set("file", file);
        data.set("alt_text", altText);
        data.set("image_category", imageCategory);
        data.set("display_order", displayOrder);
        data.set("is_primary", String(isPrimary));
        await request(`${collectionPath}/upload`, { method: "POST", body: data });
      } else {
        await request(`${collectionPath}/url`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            image_url: imageUrl,
            alt_text: altText,
            image_category: imageCategory,
            display_order: Number(displayOrder),
            is_primary: isPrimary,
          }),
        });
      }
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setImageUrl("");
      setAltText("");
      await load();
    }, "Image saved to Hotel Management.");
  }

  async function patchImage(image: Item, patch: Record<string, unknown>) {
    await feedback.perform(async () => {
      await request(`/hotel/admin/${prefix}-images/${image.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      await load();
    }, "Image details updated.");
  }

  async function deleteImage(image: Item) {
    if (!window.confirm("Delete this hotel image from the local image folder and its metadata?"))
      return;
    await feedback.perform(async () => {
      await request(`/hotel/admin/${prefix}-images/${image.id}`, { method: "DELETE" });
      await load();
    }, "Image deleted.");
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <h3 className="text-lg font-semibold">Hotel images and gallery</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Upload validated images to the local image folder or add an external URL; mark primary
          images and reorder the gallery.
        </p>
        <div className="mt-4 max-w-md">
          <Selector
            label={kind === "room" ? "Room type" : "Banquet hall"}
            value={ownerId}
            items={owners}
            onChange={setOwnerId}
          />
        </div>
        {canManage && ownerId ? (
          <form
            onSubmit={(event) => void submit(event)}
            className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            <label className="block text-sm sm:col-span-2">
              Upload image
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/tiff,image/bmp,image/avif"
                onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  setFile(chosen);
                  if (chosen) setImageUrl("");
                }}
                className={fieldClass}
              />
            </label>
            <Field
              label="Or paste image URL"
              type="url"
              value={imageUrl}
              onChange={(v) => {
                setImageUrl(v);
                if (v) {
                  setFile(null);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }
              }}
            />
            <Field label="Alt text" value={altText} onChange={setAltText} />
            <Select
              label="Image category"
              value={imageCategory}
              onChange={setImageCategory}
              items={[
                { value: "gallery", label: "Public gallery" },
                { value: "reference", label: "Reference image" },
              ]}
            />
            <Field
              label="Display order"
              type="number"
              min={0}
              value={displayOrder}
              onChange={setDisplayOrder}
            />
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                checked={isPrimary}
                onChange={(event) => setIsPrimary(event.target.checked)}
              />
              Primary image
            </label>
            <button
              disabled={feedback.busy || (!file && !imageUrl)}
              className={`${buttonClass} self-end`}
            >
              Add image
            </button>
          </form>
        ) : null}
      </section>
      <Feedback error={feedback.error} notice={feedback.notice} />
      {ownerId ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {images.length ? (
            images.map((image) => {
              const safeUrl = safePublicImageUrl(typeof image.url === "string" ? image.url : null);
              return (
                <article key={image.id} className="overflow-hidden rounded-xl border bg-white/40">
                  {safeUrl ? (
                    <img
                      src={safeUrl}
                      alt={String(image.alt_text || "")}
                      className="aspect-[4/3] w-full object-cover"
                    />
                  ) : (
                    <div className="flex aspect-[4/3] w-full items-center justify-center bg-slate-100 text-xs text-slate-500">
                      Image preview unavailable
                    </div>
                  )}
                  <div className="space-y-3 p-4">
                    <p className="text-xs text-muted-foreground">
                      {String(image.image_category)} · order {String(image.display_order)}
                      {image.is_primary ? " · primary" : ""}
                    </p>
                    <p className="text-sm">{String(image.alt_text || "No alt text")}</p>
                    {canManage ? (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={feedback.busy}
                          className={outlineButtonClass}
                          onClick={() => {
                            const next = window.prompt(
                              "Image alt text",
                              String(image.alt_text ?? ""),
                            );
                            if (next !== null) void patchImage(image, { alt_text: next });
                          }}
                        >
                          Edit alt text
                        </button>
                        <button
                          type="button"
                          disabled={feedback.busy}
                          className={outlineButtonClass}
                          onClick={() => {
                            const next = window.prompt(
                              "Gallery display order",
                              String(image.display_order ?? 0),
                            );
                            const trimmed = next?.trim() ?? "";
                            if (/^\d+$/u.test(trimmed)) {
                              void patchImage(image, { display_order: Number(trimmed) });
                            }
                          }}
                        >
                          Reorder
                        </button>
                        {!image.is_primary ? (
                          <button
                            type="button"
                            disabled={feedback.busy}
                            className={outlineButtonClass}
                            onClick={() => void patchImage(image, { is_primary: true })}
                          >
                            Set primary
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={feedback.busy}
                          className={outlineButtonClass}
                          onClick={() => void deleteImage(image)}
                        >
                          Delete
                        </button>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })
          ) : (
            <p className="rounded-lg border p-5 text-sm text-muted-foreground">
              No images have been added.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ReservationsWorkspace({
  kind,
  canManage,
}: {
  kind: "room" | "banquet";
  canManage: boolean;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [status, setStatus] = useState("");
  const feedback = useFeedback();
  const { perform } = feedback;
  const path =
    kind === "room" ? "/hotel/admin/room-reservations" : "/hotel/admin/banquet-reservations";
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const params = new URLSearchParams({ limit: "100" });
      if (status) params.set("status", status);
      const result = await request<{ items: Item[] }>(
        `${path}?${params}`,
        signal ? { signal } : undefined,
      );
      if (!signal?.aborted) setItems(result.items);
    },
    [path, status],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void perform(() => load(controller.signal)), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, perform]);

  async function updateStatus(item: Item, nextStatus: string) {
    const bookingId = String(item.booking_id ?? item.bookingId ?? "");
    if (!bookingId) return;
    if (
      nextStatus === "cancelled" &&
      !window.confirm(
        `Cancel reservation ${String(item.booking_reference ?? item.bookingReference ?? bookingId)}?`,
      )
    ) {
      return;
    }
    await feedback.perform(async () => {
      await request(`${path}/${bookingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      await load();
    }, `Reservation status changed to ${nextStatus}.`);
  }

  const statusOptions =
    kind === "room"
      ? [
          { value: "", label: "All statuses" },
          { value: "held", label: "Held / pending" },
          { value: "confirmed", label: "Confirmed" },
          { value: "checked_in", label: "Checked in" },
          { value: "checked_out", label: "Checked out" },
          { value: "cancelled", label: "Cancelled" },
          { value: "expired", label: "Expired" },
        ]
      : [
          { value: "", label: "All statuses" },
          { value: "held", label: "Held / pending" },
          { value: "confirmed", label: "Confirmed" },
          { value: "completed", label: "Completed" },
          { value: "cancelled", label: "Cancelled" },
          { value: "expired", label: "Expired" },
        ];

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold">
              {kind === "room" ? "Room reservations" : "Banquet bookings and enquiries"}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Review live database reservations and transition their status.
            </p>
          </div>
          <Select label="Status filter" value={status} onChange={setStatus} items={statusOptions} />
        </div>
      </section>
      <Feedback error={feedback.error} notice={feedback.notice} />
      <section className="overflow-x-auto rounded-xl border border-[var(--color-border-warm)]">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead className="bg-[#051838]/5">
            <tr>
              {[
                "Reference",
                "Guest",
                kind === "room" ? "Stay / room" : "Event / hall",
                "Total",
                "Payment",
                "Email",
                "Status",
                "Actions",
              ].map((name) => (
                <th key={name} className="px-4 py-3">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.length ? (
              items.map((item) => {
                const bookingId = String(item.booking_id ?? item.bookingId ?? "");
                const currentStatus = String(
                  kind === "room"
                    ? (item.reservation_status ?? item.booking_status ?? item.status)
                    : (item.booking_status ?? item.reservation_status ?? item.status),
                );
                const guestEmail = String(item.customer_email ?? item.email ?? "");
                const emailStatus = String(item.email_status ?? "not_queued");
                const startLabel = String(item.check_in_at ?? item.event_start_at ?? "");
                const endLabel = String(item.check_out_at ?? item.event_end_at ?? "");
                const servicesList = Array.isArray(item.additional_services)
                  ? item.additional_services.map(String).filter(Boolean)
                  : [];
                const notesText = String(item.notes ?? "").trim();
                return (
                  <tr
                    key={String(item.reservation_id ?? bookingId)}
                    className="border-t border-[var(--color-border-warm)] align-top"
                  >
                    <td className="px-4 py-3">
                      {String(item.booking_reference ?? item.bookingReference ?? bookingId)}
                    </td>
                    <td className="px-4 py-3">
                      {String(item.customer_name ?? item.full_name ?? "—")}
                      <span className="block text-xs text-muted-foreground">
                        {String(item.customer_phone ?? item.phone ?? "")}
                      </span>
                      {guestEmail ? (
                        <span className="block text-xs text-muted-foreground break-all">
                          {guestEmail}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      {String(item.room_type_name ?? item.hall_name ?? "—")}
                      {item.room_number ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          (Room {String(item.room_number)})
                        </span>
                      ) : null}
                      {startLabel ? (
                        <span className="block text-xs text-muted-foreground">
                          {startLabel}
                          {endLabel ? ` → ${endLabel}` : ""}
                        </span>
                      ) : null}
                      {kind === "banquet" && servicesList.length > 0 ? (
                        <span className="mt-1 block text-xs text-muted-foreground">
                          Services: {servicesList.join(", ")}
                        </span>
                      ) : null}
                      {kind === "banquet" && notesText ? (
                        <span className="mt-1 block max-w-xs text-xs text-muted-foreground">
                          Notes: {notesText}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      {String(item.currency ?? "INR")} {String(item.total ?? "—")}
                    </td>
                    <td className="px-4 py-3 capitalize">
                      {String(item.payment_status ?? "unpaid")} ·{" "}
                      {String(item.payment_method ?? "pay_at_hotel").replaceAll("_", " ")}
                    </td>
                    <td className="px-4 py-3 capitalize">{emailStatus.replaceAll("_", " ")}</td>
                    <td className="px-4 py-3">{currentStatus}</td>
                    <td className="px-4 py-3">
                      {canManage ? (
                        <div className="flex flex-wrap gap-2">
                          {currentStatus === "held" ? (
                            <button
                              type="button"
                              disabled={feedback.busy}
                              className={`${outlineButtonClass} disabled:opacity-40`}
                              onClick={() => void updateStatus(item, "confirmed")}
                            >
                              Confirm
                            </button>
                          ) : null}
                          {["held", "confirmed"].includes(currentStatus) ? (
                            <button
                              type="button"
                              disabled={feedback.busy}
                              className={`${outlineButtonClass} disabled:opacity-40`}
                              onClick={() => void updateStatus(item, "cancelled")}
                            >
                              Cancel
                            </button>
                          ) : null}
                          {kind === "room" && currentStatus === "confirmed" ? (
                            <button
                              type="button"
                              disabled={feedback.busy}
                              className={`${outlineButtonClass} disabled:opacity-40`}
                              onClick={() => void updateStatus(item, "checked_in")}
                            >
                              Check in
                            </button>
                          ) : null}
                          {kind === "room" && currentStatus === "checked_in" ? (
                            <button
                              type="button"
                              disabled={feedback.busy}
                              className={`${outlineButtonClass} disabled:opacity-40`}
                              onClick={() => void updateStatus(item, "checked_out")}
                            >
                              Check out
                            </button>
                          ) : null}
                          {kind === "banquet" && currentStatus === "confirmed" ? (
                            <button
                              type="button"
                              disabled={feedback.busy}
                              className={`${outlineButtonClass} disabled:opacity-40`}
                              onClick={() => void updateStatus(item, "completed")}
                            >
                              Complete
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  No reservations match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function AvailabilityWorkspace({
  kind,
  owners,
  rooms,
  canManage,
  canReadCalendar = true,
}: {
  kind: "room" | "banquet";
  owners: Choice[];
  rooms: Item[];
  canManage: boolean;
  canReadCalendar?: boolean;
}) {
  const [roomId, setRoomId] = useState("");
  const [filterRoomId, setFilterRoomId] = useState("");
  const [blockHallId, setBlockHallId] = useState("");
  const [filterHallId, setFilterHallId] = useState("");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [reason, setReason] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [calendar, setCalendar] = useState<Item[]>([]);
  const [month, setMonth] = useState(currentHotelMonth);
  const feedback = useFeedback();
  const { perform } = feedback;
  const isRoom = kind === "room";
  const blockPath = isRoom ? "/hotel/admin/room-blocks" : "/hotel/admin/banquet-blocks";
  const calendarQuery = useMemo(() => {
    const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/u.test(month) ? month : currentHotelMonth();
    const year = Number(validMonth.substring(0, 4));
    const monthNumber = Number(validMonth.substring(5, 7));
    const start = `${validMonth}-01`;
    const endDate = new Date(Date.UTC(year, monthNumber, 1));
    const end = `${endDate.getUTCFullYear()}-${String(endDate.getUTCMonth() + 1).padStart(2, "0")}-01`;
    return new URLSearchParams({
      start_at: `${start}T00:00:00+05:30`,
      end_at: `${end}T00:00:00+05:30`,
      ...(isRoom
        ? filterRoomId
          ? { room_id: filterRoomId }
          : {}
        : filterHallId
          ? { hall_id: filterHallId }
          : {}),
    });
  }, [filterHallId, filterRoomId, isRoom, month]);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (isRoom || canManage) {
        const blocks = await request<{ items: Item[] }>(
          `${blockPath}?limit=100`,
          signal ? { signal } : undefined,
        );
        if (!signal?.aborted) setItems(blocks.items);
      } else {
        setItems([]);
      }
      if (isRoom || canReadCalendar) {
        const events = await request<{ items: Item[]; rooms?: Item[] }>(
          `/hotel/admin/${isRoom ? "room" : "banquet"}-calendar?${calendarQuery}`,
          signal ? { signal } : undefined,
        );
        if (!signal?.aborted) {
          setCalendar(
            isRoom
              ? [
                  ...(events.rooms ?? []).map((room) => ({
                    ...room,
                    entry_type: "inventory",
                    status: room["operational_status"],
                    label: `Housekeeping: ${String(room["housekeeping_status"])}`,
                  })),
                  ...events.items,
                ]
              : events.items,
          );
        }
      }
    },
    [blockPath, calendarQuery, canManage, canReadCalendar, isRoom],
  );
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void perform(() => load(controller.signal)), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, perform]);

  async function createBlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await feedback.perform(
      async () => {
        const payload = {
          ...(isRoom ? { room_id: roomId } : { hall_id: blockHallId }),
          start_at: toHotelIsoDateTime(startAt),
          end_at: toHotelIsoDateTime(endAt),
          reason,
        };
        await request(blockPath, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        setStartAt("");
        setEndAt("");
        setReason("");
        await load();
      },
      `${isRoom ? "Room" : "Banquet"} availability block created.`,
    );
  }

  async function cancelBlock(item: Item) {
    if (!window.confirm("Cancel this availability block?")) return;
    await feedback.perform(async () => {
      await request(`${blockPath}/${item.id}/cancel`, { method: "POST" });
      await load();
    }, "Availability block cancelled.");
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
        <h3 className="text-lg font-semibold">
          {isRoom ? "Room availability blocks" : "Banquet calendar and availability"}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Create maintenance or manual blocks; conflicts with active reservations are rejected by
          the backend.
        </p>
        {canManage ? (
          <form
            onSubmit={(event) => void createBlock(event)}
            className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5"
          >
            {isRoom ? (
              <Selector
                label="Physical room"
                value={roomId}
                items={rooms.map((room) => ({
                  id: room.id,
                  name: `${String(room.room_number)} · ${String(room.room_type_name)}`,
                }))}
                onChange={setRoomId}
              />
            ) : (
              <Selector
                label="Banquet hall"
                value={blockHallId}
                items={owners}
                onChange={setBlockHallId}
              />
            )}
            <Field
              label="Start"
              type="datetime-local"
              value={startAt}
              onChange={setStartAt}
              required
            />
            <Field
              label="End"
              type="datetime-local"
              min={startAt || undefined}
              value={endAt}
              onChange={setEndAt}
              required
            />
            <Field label="Reason" value={reason} onChange={setReason} required />
            <button
              disabled={feedback.busy || (isRoom ? !roomId : !blockHallId)}
              className={`${buttonClass} self-end`}
            >
              Block availability
            </button>
            <p className="text-xs text-muted-foreground sm:col-span-2 xl:col-span-5">
              Times are interpreted as India Standard Time (UTC+05:30).
            </p>
          </form>
        ) : null}
      </section>
      <Feedback error={feedback.error} notice={feedback.notice} />
      {isRoom || canReadCalendar ? (
        <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
          <h3 className="mb-4 text-lg font-semibold">
            {isRoom ? "Physical room inventory calendar" : "Banquet calendar"}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Calendar month"
              type="date"
              value={`${/^\d{4}-(0[1-9]|1[0-2])$/u.test(month) ? month : currentHotelMonth()}-01`}
              onChange={(value) => {
                const candidate = value.slice(0, 7);
                if (/^\d{4}-(0[1-9]|1[0-2])$/u.test(candidate)) {
                  setMonth(candidate);
                }
              }}
            />
            {isRoom ? (
              <Selector
                label="Filter physical room"
                value={filterRoomId}
                items={rooms.map((room) => ({
                  id: String(room.id),
                  name: `${String(room.room_number)} · ${String(room.room_type_name)}`,
                }))}
                onChange={setFilterRoomId}
              />
            ) : (
              <Selector
                label="Filter hall"
                value={filterHallId}
                items={owners}
                onChange={setFilterHallId}
              />
            )}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {calendar.length ? (
              calendar.map((entry) => (
                <article
                  key={`${entry.entry_type}-${entry.id}`}
                  className="rounded-lg border p-4 text-sm"
                >
                  <strong>
                    {String(isRoom ? entry.room_number : entry.hall_name)} ·{" "}
                    {String(entry.entry_type)}
                  </strong>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {entry.start_at
                      ? `${String(entry.start_at)} – ${String(entry.end_at)}`
                      : "Inventory status"}
                  </p>
                  <p className="mt-1">
                    {String(entry.label)} · {String(entry.status)}
                  </p>
                  {isRoom && entry.entry_type === "reservation" ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {String(entry["adults"])} adults · {String(entry["children"])} children
                    </p>
                  ) : null}
                </article>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">No events or blocks in this range.</p>
            )}
          </div>
        </section>
      ) : null}
      {isRoom || canManage ? (
        <section className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
          <h4 className="font-semibold">Existing availability blocks</h4>
          <div className="mt-3 divide-y rounded-lg border">
            {items.length ? (
              items.map((item) => {
                const blockStart = String(item.block_start_at ?? item.start_at ?? "");
                const blockEnd = String(item.block_end_at ?? item.end_at ?? "");
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                  >
                    <span>
                      <strong>{String(item.room_number ?? item.hall_name ?? "—")}</strong> ·{" "}
                      {String(item.reason ?? "")} · {String(item.status ?? "")}
                      {blockStart ? (
                        <span className="block text-xs text-muted-foreground">
                          {blockStart}
                          {blockEnd ? ` → ${blockEnd}` : ""}
                        </span>
                      ) : null}
                    </span>
                    {canManage && item.status === "active" ? (
                      <button
                        type="button"
                        disabled={feedback.busy}
                        className={`${outlineButtonClass} disabled:opacity-40`}
                        onClick={() => void cancelBlock(item)}
                      >
                        Cancel block
                      </button>
                    ) : null}
                  </div>
                );
              })
            ) : (
              <p className="p-3 text-sm text-muted-foreground">
                No availability blocks are active.
              </p>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function HotelOperationsPanel({ permissions }: { permissions: string[] }) {
  const [area, setArea] = useState<Area | null>(null);
  const [roomTypes, setRoomTypes] = useState<Choice[]>([]);
  const [halls, setHalls] = useState<Choice[]>([]);
  const [physicalRooms, setPhysicalRooms] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const allowed = useMemo(() => {
    const has = (permission: string) => permissions.includes(permission);
    return [
      ["room-specifications", "Room specifications", has("rooms.read"), "rooms.inventory.manage"],
      ["room-pricing", "Room pricing", has("rooms.read"), "rooms.pricing.manage"],
      ["room-images", "Room images", has("rooms.read"), "rooms.images.manage"],
      [
        "room-reservations",
        "Room reservations",
        has("rooms.reservations.read"),
        "rooms.reservations.manage",
      ],
      [
        "room-availability",
        "Room availability",
        has("rooms.inventory.manage"),
        "rooms.inventory.manage",
      ],
      [
        "banquet-specifications",
        "Banquet specifications",
        has("banquet.read"),
        "banquet.specifications.manage",
      ],
      [
        "banquet-packages",
        "Banquet packages & pricing",
        has("banquet.read"),
        "banquet.pricing.manage",
      ],
      ["banquet-images", "Banquet images", has("banquet.read"), "banquet.images.manage"],
      [
        "banquet-reservations",
        "Banquet bookings",
        has("banquet.reservations.read"),
        "banquet.reservations.manage",
      ],
      [
        "banquet-availability",
        "Banquet calendar",
        has("banquet.reservations.read") || has("banquet.availability.manage"),
        "banquet.availability.manage",
      ],
    ].filter((item) => item[2]) as Array<[Area, string, boolean, string]>;
  }, [permissions]);

  const activeArea =
    area && allowed.some(([value]) => value === area) ? area : (allowed[0]?.[0] ?? null);

  useEffect(() => {
    const controller = new AbortController();
    const tasks: Promise<void>[] = [];
    if (permissions.includes("rooms.read")) {
      tasks.push(
        request<{ items: Array<{ id: string; name: string }> }>(
          "/hotel/admin/room-types?offset=0&limit=200",
          { signal: controller.signal },
        ).then((result) => {
          if (!controller.signal.aborted) setRoomTypes(result.items);
        }),
      );
    }
    if (permissions.includes("banquet.read")) {
      tasks.push(
        request<{ items: Array<{ id: string; name: string }> }>(
          "/hotel/admin/banquet-halls?offset=0&limit=200",
          { signal: controller.signal },
        ).then((result) => {
          if (!controller.signal.aborted) setHalls(result.items);
        }),
      );
    }
    if (permissions.includes("rooms.read") || permissions.includes("rooms.inventory.manage")) {
      tasks.push(
        request<{ items: Item[] }>("/hotel/admin/physical-rooms?offset=0&limit=200", {
          signal: controller.signal,
        }).then((result) => {
          if (!controller.signal.aborted) setPhysicalRooms(result.items);
        }),
      );
    }
    void Promise.all(tasks)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Hotel operation selectors could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [permissions]);

  if (allowed.length === 0) {
    return (
      <p className="rounded-xl border p-6 text-sm text-muted-foreground">
        Hotel operations are unavailable for your role.
      </p>
    );
  }

  return (
    <div className="space-y-5" aria-busy={loading}>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Hotel operations">
        {allowed.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={activeArea === value}
            onClick={() => setArea(value)}
            className={`rounded-lg px-3 py-2 text-xs ${activeArea === value ? "bg-[#051838] text-white" : "border border-[var(--color-border-warm)]"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {loading ? (
        <p role="status" className="rounded-lg border p-4 text-sm">
          Loading hotel operation records…
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}
      {activeArea === "room-specifications" ? (
        <SpecificationWorkspace
          kind="room"
          owners={roomTypes}
          canManage={permissions.includes("rooms.inventory.manage")}
        />
      ) : null}
      {activeArea === "room-pricing" ? (
        <RoomPricingWorkspace
          roomTypes={roomTypes}
          canManage={permissions.includes("rooms.pricing.manage")}
        />
      ) : null}
      {activeArea === "room-images" ? (
        <MediaWorkspace
          kind="room"
          owners={roomTypes}
          canManage={permissions.includes("rooms.images.manage")}
        />
      ) : null}
      {activeArea === "room-reservations" ? (
        <ReservationsWorkspace
          kind="room"
          canManage={permissions.includes("rooms.reservations.manage")}
        />
      ) : null}
      {activeArea === "room-availability" ? (
        <AvailabilityWorkspace
          kind="room"
          owners={roomTypes}
          rooms={physicalRooms}
          canManage={permissions.includes("rooms.inventory.manage")}
        />
      ) : null}
      {activeArea === "banquet-specifications" ? (
        <SpecificationWorkspace
          kind="banquet"
          owners={halls}
          canManage={permissions.includes("banquet.specifications.manage")}
        />
      ) : null}
      {activeArea === "banquet-packages" ? (
        <BanquetPricingWorkspace
          halls={halls}
          canManage={permissions.includes("banquet.pricing.manage")}
        />
      ) : null}
      {activeArea === "banquet-images" ? (
        <MediaWorkspace
          kind="banquet"
          owners={halls}
          canManage={permissions.includes("banquet.images.manage")}
        />
      ) : null}
      {activeArea === "banquet-reservations" ? (
        <ReservationsWorkspace
          kind="banquet"
          canManage={permissions.includes("banquet.reservations.manage")}
        />
      ) : null}
      {activeArea === "banquet-availability" ? (
        <AvailabilityWorkspace
          kind="banquet"
          owners={halls}
          rooms={[]}
          canManage={permissions.includes("banquet.availability.manage")}
          canReadCalendar={permissions.includes("banquet.reservations.read")}
        />
      ) : null}
    </div>
  );
}
