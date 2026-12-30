"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { HotelOperationsPanel } from "./HotelOperationsPanel";
import { CustomerManagementPanel } from "./CustomerManagementPanel";

type RoomType = {
  id: string;
  name: string;
  slug: string;
  description: string;
  max_adults: number;
  max_children: number;
  max_occupancy: number;
  bed_configuration: string;
  room_size_sqm: number | null;
  display_order: number;
  is_active: boolean;
  is_public: boolean;
  inventory_rooms: number;
  available_now: number;
};

type PhysicalRoom = {
  id: string;
  room_number: string;
  room_type_id: string;
  room_type_name: string;
  floor: string | null;
  operational_status: "active" | "out_of_service" | "retired";
  housekeeping_status: "clean" | "dirty" | "in_progress" | "inspected";
  maintenance_notes: string;
  is_active: boolean;
  available_now: boolean;
};

type BanquetHall = {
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
  display_order: number;
  is_active: boolean;
  is_public: boolean;
};

type Tab = "overview" | "rooms" | "inventory" | "banquets" | "operations" | "customers";
type RecordForm = Record<string, string | number | boolean>;
type Paginated<T> = { items: T[]; total: number };

const blankRoom: RecordForm = {
  name: "",
  slug: "",
  description: "",
  max_adults: 2,
  max_children: 0,
  max_occupancy: 2,
  bed_configuration: "",
  room_size_sqm: "",
  display_order: 0,
  is_active: true,
  is_public: false,
};

const blankHall: RecordForm = {
  name: "",
  slug: "",
  description: "",
  seating_capacity: 100,
  min_guests: 1,
  max_guests: 100,
  dimensions: "",
  floor: "",
  facilities: "",
  setup_buffer_minutes: 60,
  cleanup_buffer_minutes: 60,
  display_order: 0,
  is_active: true,
  is_public: false,
};

const blankInventory: RecordForm = {
  room_number: "",
  room_type_id: "",
  floor: "",
  operational_status: "active",
  housekeeping_status: "clean",
  maintenance_notes: "",
  is_active: true,
};

function Field({
  label,
  name,
  value,
  onChange,
  type = "text",
  step,
  required = false,
  wide = false,
}: {
  label: string;
  name: string;
  value: string | number | boolean;
  onChange: (name: string, value: string | number | boolean) => void;
  type?: "text" | "number" | "textarea" | "checkbox";
  step?: string;
  required?: boolean;
  wide?: boolean;
}) {
  const controlClass =
    "mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-gold)] focus:ring-2 focus:ring-[var(--color-gold)]/20";
  return (
    <label className={`block text-sm ${wide ? "sm:col-span-2" : ""}`}>
      {type === "checkbox" ? (
        <span className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(event) => onChange(name, event.target.checked)}
            className="size-4 accent-[#051838]"
          />
          {label}
        </span>
      ) : (
        <>
          <span>
            {label}
            {required ? " *" : ""}
          </span>
          {type === "textarea" ? (
            <textarea
              required={required}
              rows={3}
              value={String(value ?? "")}
              onChange={(event) => onChange(name, event.target.value)}
              className={controlClass}
            />
          ) : (
            <input
              required={required}
              type={type}
              min={type === "number" ? 0 : undefined}
              step={type === "number" ? (step ?? "1") : undefined}
              value={String(value ?? "")}
              onChange={(event) => onChange(name, event.target.value)}
              className={controlClass}
            />
          )}
        </>
      )}
    </label>
  );
}

function FormFields({
  values,
  setValues,
  hall,
  inventory = false,
  roomTypes = [],
}: {
  values: RecordForm;
  setValues: (values: RecordForm) => void;
  hall: boolean;
  inventory?: boolean;
  roomTypes?: RoomType[];
}) {
  const update = (name: string, value: string | number | boolean) =>
    setValues({ ...values, [name]: value });
  const fields = inventory
    ? ([
        ["room_number", "Room number", "text", true, false],
        ["floor", "Floor", "text", false, false],
        ["maintenance_notes", "Maintenance notes", "textarea", false, true],
      ] as const)
    : hall
      ? ([
          ["name", "Hall name", "text", true, false],
          ["slug", "URL slug", "text", true, false],
          ["seating_capacity", "Seating capacity", "number", true, false],
          ["min_guests", "Minimum guests", "number", true, false],
          ["max_guests", "Maximum guests", "number", true, false],
          ["dimensions", "Dimensions", "text", false, false],
          ["floor", "Floor / location", "text", false, false],
          ["setup_buffer_minutes", "Setup buffer (minutes)", "number", false, false],
          ["cleanup_buffer_minutes", "Cleanup buffer (minutes)", "number", false, false],
          ["display_order", "Display order", "number", false, false],
          ["description", "Description", "textarea", false, true],
          ["facilities", "Facilities (comma separated)", "textarea", false, true],
        ] as const)
      : ([
          ["name", "Room type name", "text", true, false],
          ["slug", "URL slug", "text", true, false],
          ["max_adults", "Adult capacity", "number", true, false],
          ["max_children", "Child capacity", "number", false, false],
          ["max_occupancy", "Maximum occupancy", "number", true, false],
          ["room_size_sqm", "Room size (sqm)", "number", false, false],
          ["bed_configuration", "Bed configuration", "text", false, false],
          ["display_order", "Display order", "number", false, false],
          ["description", "Description", "textarea", false, true],
        ] as const);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {inventory ? (
        <>
          <label className="block text-sm">
            Room type *
            <select
              required
              value={String(values["room_type_id"] ?? "")}
              onChange={(event) => update("room_type_id", event.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm"
            >
              <option value="">Select a room type</option>
              {roomTypes.map((roomType) => (
                <option key={roomType.id} value={roomType.id}>
                  {roomType.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Operational status
            <select
              value={String(values["operational_status"] ?? "active")}
              onChange={(event) => update("operational_status", event.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm"
            >
              <option value="active">Active</option>
              <option value="out_of_service">Out of service</option>
              <option value="retired">Retired</option>
            </select>
          </label>
          <label className="block text-sm">
            Housekeeping status
            <select
              value={String(values["housekeeping_status"] ?? "clean")}
              onChange={(event) => update("housekeeping_status", event.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm"
            >
              <option value="clean">Clean</option>
              <option value="dirty">Dirty</option>
              <option value="in_progress">In progress</option>
              <option value="inspected">Inspected</option>
            </select>
          </label>
        </>
      ) : null}
      {fields.map(([name, label, type, required, wide]) => (
        <Field
          key={name}
          name={name}
          label={label}
          type={type}
          step={name === "room_size_sqm" ? "0.01" : "1"}
          required={required}
          wide={wide}
          value={values[name] ?? ""}
          onChange={update}
        />
      ))}
      {inventory ? (
        <Field
          name="is_active"
          label="In inventory"
          type="checkbox"
          value={values["is_active"] ?? true}
          onChange={update}
        />
      ) : (
        <>
          <Field
            name="is_active"
            label="Active"
            type="checkbox"
            value={values["is_active"] ?? true}
            onChange={update}
          />
          <Field
            name="is_public"
            label="Visible on public website"
            type="checkbox"
            value={values["is_public"] ?? false}
            onChange={update}
          />
        </>
      )}
    </div>
  );
}

export function HotelManagement({
  permissions,
  initialTab,
  tabOnly = false,
}: {
  permissions: string[];
  initialTab?: Tab;
  tabOnly?: boolean;
}) {
  const canRoomRead = permissions.includes("rooms.read");
  const canRoomCreate = permissions.includes("rooms.create");
  const canRoomEdit = permissions.includes("rooms.update");
  const canRoomArchive = permissions.includes("rooms.archive");
  const canManageRoomImages = permissions.includes("rooms.images.manage");
  const canInventoryManage = permissions.includes("rooms.inventory.manage");
  const canBanquetRead = permissions.includes("banquet.read");
  const canBanquetCreate = permissions.includes("banquet.create");
  const canBanquetEdit = permissions.includes("banquet.update");
  const canBanquetArchive = permissions.includes("banquet.archive");
  const canManageBanquetImages = permissions.includes("banquet.images.manage");
  const canCustomerRead = permissions.includes("customers.read");
  const canCustomerManage = permissions.includes("customers.manage");
  const hasAnyHotelPermission = permissions.some(
    (permission) => permission.startsWith("rooms.") || permission.startsWith("banquet."),
  );

  const tabs = useMemo(
    () =>
      [
        ["overview", "Hotel Overview", canRoomRead || canBanquetRead],
        ["rooms", "Room Management", canRoomRead],
        ["inventory", "Physical Rooms", canRoomRead || canInventoryManage],
        ["banquets", "Banquet Management", canBanquetRead],
        ["operations", "Hotel Operations", hasAnyHotelPermission],
        ["customers", "Customer Management", canCustomerRead || canCustomerManage],
      ] as const,
    [
      canBanquetRead,
      canCustomerManage,
      canCustomerRead,
      canInventoryManage,
      canRoomRead,
      hasAnyHotelPermission,
    ],
  );
  const visibleTabs = useMemo(() => {
    const permittedTabs = tabs.filter(([, , visible]) => visible);
    return tabOnly && initialTab
      ? permittedTabs.filter(([value]) => value === initialTab)
      : permittedTabs;
  }, [initialTab, tabOnly, tabs]);

  const [tab, setTab] = useState<Tab>(() => initialTab ?? visibleTabs[0]?.[0] ?? "overview");
  const activeTab: Tab =
    tabOnly && initialTab
      ? initialTab
      : visibleTabs.some(([value]) => value === tab)
        ? tab
        : (visibleTabs[0]?.[0] ?? "overview");
  const loadControllerRef = useRef<AbortController | null>(null);
  const [overview, setOverview] = useState<Record<string, number> | null>(null);
  const [rooms, setRooms] = useState<RoomType[]>([]);
  const [inventoryRoomTypes, setInventoryRoomTypes] = useState<RoomType[]>([]);
  const [physicalRooms, setPhysicalRooms] = useState<PhysicalRoom[]>([]);
  const [halls, setHalls] = useState<BanquetHall[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [inventoryTypeFilter, setInventoryTypeFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [editor, setEditor] = useState<{ kind: "room" | "hall" | "inventory"; id?: string } | null>(
    null,
  );
  const [form, setForm] = useState<RecordForm>(blankRoom);
  const [initialRoomImageUrl, setInitialRoomImageUrl] = useState("");
  const [initialRoomImageFile, setInitialRoomImageFile] = useState<File | null>(null);
  const [initialHallImageUrl, setInitialHallImageUrl] = useState("");
  const [initialHallImageFile, setInitialHallImageFile] = useState<File | null>(null);
  const pageSize = 20;

  const load = useCallback(async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    if (activeTab === "operations" || activeTab === "customers") {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const tasks: Promise<void>[] = [];
      if (activeTab === "overview" && (canRoomRead || canBanquetRead)) {
        tasks.push(
          (async () => {
            const overviewResponse = await apiFetch("/hotel/admin/overview", {
              signal: controller.signal,
            });
            if (!overviewResponse.ok) throw new Error(await responseMessage(overviewResponse));
            const payload = (await overviewResponse.json().catch(() => ({}))) as {
              overview?: Record<string, number>;
            };
            if (!controller.signal.aborted) {
              setOverview(payload.overview ?? null);
            }
          })(),
        );
      }
      if (canRoomRead && activeTab === "rooms") {
        tasks.push(
          (async () => {
            const listResponse = await apiFetch(
              `/hotel/admin/room-types?search=${encodeURIComponent(search)}&offset=${offset}&limit=${pageSize}`,
              { signal: controller.signal },
            );
            if (!listResponse.ok) throw new Error(await responseMessage(listResponse));
            const result = (await listResponse.json()) as Paginated<RoomType>;
            if (!controller.signal.aborted) {
              setRooms(result.items);
              setTotal(result.total);
            }
          })(),
        );
      }
      if ((canRoomRead || canInventoryManage) && activeTab === "inventory") {
        tasks.push(
          (async () => {
            const [inventoryResponse, typeResponse] = await Promise.all([
              apiFetch(
                `/hotel/admin/physical-rooms?search=${encodeURIComponent(search)}${
                  inventoryTypeFilter
                    ? `&room_type_id=${encodeURIComponent(inventoryTypeFilter)}`
                    : ""
                }&offset=${offset}&limit=${pageSize}`,
                { signal: controller.signal },
              ),
              canRoomRead
                ? apiFetch("/hotel/admin/room-types?offset=0&limit=200", {
                    signal: controller.signal,
                  })
                : Promise.resolve(null),
            ]);
            if (!inventoryResponse.ok) throw new Error(await responseMessage(inventoryResponse));
            if (typeResponse && !typeResponse.ok)
              throw new Error(await responseMessage(typeResponse));
            const inventoryResult = (await inventoryResponse.json()) as Paginated<PhysicalRoom>;
            const typeResult = typeResponse
              ? ((await typeResponse.json()) as Paginated<RoomType>)
              : { items: [] as RoomType[], total: 0 };
            if (!controller.signal.aborted) {
              setPhysicalRooms(inventoryResult.items);
              setTotal(inventoryResult.total);
              setInventoryRoomTypes(typeResult.items);
            }
          })(),
        );
      }
      if (canBanquetRead && activeTab === "banquets") {
        tasks.push(
          (async () => {
            const listResponse = await apiFetch(
              `/hotel/admin/banquet-halls?search=${encodeURIComponent(search)}&offset=${offset}&limit=${pageSize}`,
              { signal: controller.signal },
            );
            if (!listResponse.ok) throw new Error(await responseMessage(listResponse));
            const result = (await listResponse.json()) as Paginated<BanquetHall>;
            if (!controller.signal.aborted) {
              setHalls(result.items);
              setTotal(result.total);
            }
          })(),
        );
      }
      await Promise.all(tasks);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(
        reason instanceof Error ? reason.message : "Hotel management data could not be loaded.",
      );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [
    activeTab,
    canBanquetRead,
    canInventoryManage,
    canRoomRead,
    inventoryTypeFilter,
    offset,
    pageSize,
    search,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => {
      window.clearTimeout(timer);
      loadControllerRef.current?.abort();
    };
  }, [load]);

  async function responseMessage(response: Response) {
    try {
      const body = await response.json();
      return body.detail ?? body.error?.message ?? `Request failed (${response.status}).`;
    } catch {
      return `Request failed (${response.status}).`;
    }
  }

  async function roomTypeImageExists(roomTypeId: string, attempts = 1) {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const response = await apiFetch(
          `/hotel/admin/room-types/${encodeURIComponent(roomTypeId)}/images`,
          { timeoutMs: 5_000 },
        );
        if (response.ok) {
          const body = (await response.json().catch(() => ({}))) as { items?: { id: string }[] };
          if ((body.items ?? []).length > 0) return true;
        }
      } catch {
        // Upload confirmation is best effort; keep checking while the upload may still finish.
      }
      if (attempt + 1 < attempts) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
      }
    }
    return false;
  }

  async function banquetHallImageExists(hallId: string, attempts = 1) {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const response = await apiFetch(
          `/hotel/admin/banquet-halls/${encodeURIComponent(hallId)}/images`,
          { timeoutMs: 5_000 },
        );
        if (response.ok) {
          const body = (await response.json().catch(() => ({}))) as { items?: { id: string }[] };
          if ((body.items ?? []).length > 0) return true;
        }
      } catch {
        // Upload confirmation is best effort; keep checking while the upload may still finish.
      }
      if (attempt + 1 < attempts) {
        await new Promise((resolve) => window.setTimeout(resolve, 1_000));
      }
    }
    return false;
  }

  function beginCreate(kind: "room" | "hall" | "inventory") {
    setError(null);
    setNotice(null);
    setInitialRoomImageUrl("");
    setInitialRoomImageFile(null);
    setInitialHallImageUrl("");
    setInitialHallImageFile(null);
    setEditor({ kind });
    setForm(
      kind === "room"
        ? { ...blankRoom }
        : kind === "hall"
          ? { ...blankHall }
          : { ...blankInventory },
    );
  }

  function beginEdit(
    kind: "room" | "hall" | "inventory",
    record: RoomType | BanquetHall | PhysicalRoom,
  ) {
    setError(null);
    setNotice(null);
    setEditor({ kind, id: record.id });
    if (kind === "room") {
      const room = record as RoomType;
      setForm({
        name: room.name,
        slug: room.slug,
        description: room.description,
        max_adults: room.max_adults,
        max_children: room.max_children,
        max_occupancy: room.max_occupancy,
        bed_configuration: room.bed_configuration,
        room_size_sqm: room.room_size_sqm ?? "",
        display_order: room.display_order,
        is_active: room.is_active,
        is_public: room.is_public,
      });
    } else if (kind === "hall") {
      const hall = record as BanquetHall;
      setForm({
        name: hall.name,
        slug: hall.slug,
        description: hall.description,
        seating_capacity: hall.seating_capacity,
        min_guests: hall.min_guests,
        max_guests: hall.max_guests,
        dimensions: hall.dimensions,
        floor: hall.floor,
        facilities: hall.facilities.join(", "),
        setup_buffer_minutes: hall.setup_buffer_minutes,
        cleanup_buffer_minutes: hall.cleanup_buffer_minutes,
        display_order: hall.display_order,
        is_active: hall.is_active,
        is_public: hall.is_public,
      });
    } else {
      const room = record as PhysicalRoom;
      setForm({
        room_number: room.room_number,
        room_type_id: room.room_type_id,
        floor: room.floor ?? "",
        operational_status: room.operational_status,
        housekeeping_status: room.housekeeping_status,
        maintenance_notes: room.maintenance_notes,
        is_active: room.is_active,
      });
    }
    setInitialRoomImageUrl("");
    setInitialRoomImageFile(null);
    setInitialHallImageUrl("");
    setInitialHallImageFile(null);
  }

  async function saveRecord(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { kind, id } = editor;
      const path =
        kind === "room"
          ? "/hotel/admin/room-types"
          : kind === "hall"
            ? "/hotel/admin/banquet-halls"
            : "/hotel/admin/physical-rooms";
      const payload: Record<string, unknown> = { ...form };
      delete payload["id"];
      if (kind === "room") {
        payload["max_adults"] = Number(form["max_adults"]);
        payload["max_children"] = Number(form["max_children"] || 0);
        payload["max_occupancy"] = Number(form["max_occupancy"]);
        payload["display_order"] = Number(form["display_order"] || 0);
        payload["room_size_sqm"] =
          form["room_size_sqm"] === "" ? null : Number(form["room_size_sqm"]);
      } else if (kind === "hall") {
        payload["seating_capacity"] = Number(form["seating_capacity"]);
        payload["min_guests"] = Number(form["min_guests"]);
        payload["max_guests"] = Number(form["max_guests"]);
        payload["setup_buffer_minutes"] = Number(form["setup_buffer_minutes"] || 0);
        payload["cleanup_buffer_minutes"] = Number(form["cleanup_buffer_minutes"] || 0);
        payload["display_order"] = Number(form["display_order"] || 0);
        payload["facilities"] = String(form["facilities"] ?? "")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
      } else {
        payload["floor"] = String(form["floor"] ?? "").trim() || null;
      }
      const response = await apiFetch(id ? `${path}/${id}` : path, {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      let initialImageError: string | null = null;
      let initialHallImageError: string | null = null;
      if (kind === "room" && !id && (initialRoomImageFile || initialRoomImageUrl.trim())) {
        const result = (await response.json()) as { item?: { id?: string } };
        const roomTypeId = result.item?.id;
        if (!roomTypeId) {
          initialImageError =
            "The room type was created, but its ID was not returned for the image.";
        } else {
          let imageResponse: Response | null = null;
          try {
            const imagePath = `/hotel/admin/room-types/${roomTypeId}/images/${initialRoomImageFile ? "upload" : "url"}`;
            if (initialRoomImageFile) {
              const imageForm = new FormData();
              imageForm.set("file", initialRoomImageFile);
              imageForm.set("image_category", "gallery");
              imageForm.set("alt_text", `${String(form["name"])} room`);
              imageForm.set("display_order", "0");
              imageForm.set("is_primary", "true");
              imageResponse = await apiFetch(imagePath, {
                method: "POST",
                body: imageForm,
                timeoutMs: 120_000,
              });
            } else {
              imageResponse = await apiFetch(imagePath, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  image_url: initialRoomImageUrl.trim(),
                  image_category: "gallery",
                  alt_text: `${String(form["name"])} room`,
                  display_order: 0,
                  is_primary: true,
                }),
              });
            }
            if (!imageResponse.ok) throw new Error(await responseMessage(imageResponse));
          } catch (reason) {
            const isAmbiguousFailure =
              reason instanceof TypeError ||
              (reason instanceof Error && reason.name === "TimeoutError") ||
              (imageResponse !== null && imageResponse.status >= 500);
            const saved = await roomTypeImageExists(roomTypeId, isAmbiguousFailure ? 8 : 1);
            if (!saved) {
              initialImageError =
                reason instanceof Error && reason.name === "TimeoutError"
                  ? "Image upload confirmation timed out. Check Room Image Management before retrying."
                  : reason instanceof Error
                    ? reason.message
                    : "Image could not be saved.";
            }
          }
        }
      } else if (kind === "hall" && !id && (initialHallImageFile || initialHallImageUrl.trim())) {
        const result = (await response.json()) as { item?: { id?: string } };
        const hallId = result.item?.id;
        if (!hallId) {
          initialHallImageError =
            "The banquet hall was created, but its ID was not returned for the image.";
        } else {
          let imageResponse: Response | null = null;
          try {
            const imagePath = `/hotel/admin/banquet-halls/${hallId}/images/${initialHallImageFile ? "upload" : "url"}`;
            if (initialHallImageFile) {
              const imageForm = new FormData();
              imageForm.set("file", initialHallImageFile);
              imageForm.set("image_category", "gallery");
              imageForm.set("alt_text", `${String(form["name"])} banquet hall`);
              imageForm.set("display_order", "0");
              imageForm.set("is_primary", "true");
              imageResponse = await apiFetch(imagePath, {
                method: "POST",
                body: imageForm,
                timeoutMs: 120_000,
              });
            } else {
              imageResponse = await apiFetch(imagePath, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  image_url: initialHallImageUrl.trim(),
                  image_category: "gallery",
                  alt_text: `${String(form["name"])} banquet hall`,
                  display_order: 0,
                  is_primary: true,
                }),
              });
            }
            if (!imageResponse.ok) throw new Error(await responseMessage(imageResponse));
          } catch (reason) {
            const isAmbiguousFailure =
              reason instanceof TypeError ||
              (reason instanceof Error && reason.name === "TimeoutError") ||
              (imageResponse !== null && imageResponse.status >= 500);
            const saved = await banquetHallImageExists(hallId, isAmbiguousFailure ? 8 : 1);
            if (!saved) {
              initialHallImageError =
                reason instanceof Error && reason.name === "TimeoutError"
                  ? "Image upload confirmation timed out. Check Banquet Management → Banquet images before retrying."
                  : reason instanceof Error
                    ? reason.message
                    : "Image could not be saved.";
            }
          }
        }
      }
      setEditor(null);
      setInitialRoomImageUrl("");
      setInitialRoomImageFile(null);
      setInitialHallImageUrl("");
      setInitialHallImageFile(null);
      setNotice(
        initialHallImageError
          ? `Banquet hall created, but its image could not be saved: ${initialHallImageError} Add it in Banquet Management → Banquet images.`
          : initialImageError
            ? `Room type created, but its image could not be saved: ${initialImageError} Add it in Room Image Management.`
            : `${kind === "room" ? "Room type" : kind === "hall" ? "Banquet hall" : "Physical room"} ${id ? "updated" : "created"}.`,
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The record could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function archiveRecord(kind: "room" | "hall", record: RoomType | BanquetHall) {
    if (!window.confirm(`Archive "${record.name}"? It will be hidden from the public website.`))
      return;
    setError(null);
    setNotice(null);
    try {
      const path =
        kind === "room"
          ? `/hotel/admin/room-types/${record.id}/archive`
          : `/hotel/admin/banquet-halls/${record.id}/archive`;
      const response = await apiFetch(path, { method: "POST" });
      if (!response.ok) throw new Error(await responseMessage(response));
      setNotice(`${record.name} has been archived.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The record could not be archived.");
    }
  }

  async function deleteRoomType(room: RoomType) {
    if (
      !window.confirm(
        `Permanently delete "${room.name}" and its room images? Room types with related inventory or booking data cannot be deleted.`,
      )
    )
      return;
    setError(null);
    setNotice(null);
    try {
      const response = await apiFetch(`/hotel/admin/room-types/${room.id}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      setNotice(`${room.name} has been deleted.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The room type could not be deleted.");
    }
  }

  async function deleteBanquetHall(hall: BanquetHall) {
    if (
      !window.confirm(
        `Permanently delete "${hall.name}"? Halls with related booking data cannot be deleted.`,
      )
    )
      return;
    setError(null);
    setNotice(null);
    try {
      const response = await apiFetch(`/hotel/admin/banquet-halls/${hall.id}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      setNotice(`${hall.name} has been deleted.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The banquet hall could not be deleted.");
    }
  }

  async function archivePhysicalRoom(room: PhysicalRoom) {
    if (!window.confirm(`Remove room ${room.room_number} from active inventory?`)) return;
    setError(null);
    setNotice(null);
    try {
      const response = await apiFetch(`/hotel/admin/physical-rooms/${room.id}/archive`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(await responseMessage(response));
      setNotice(`Room ${room.room_number} was retired from inventory.`);
      await load();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The physical room could not be archived.",
      );
    }
  }

  function renderPagination() {
    return (
      <div className="flex items-center justify-between border-t border-[var(--color-border-warm)] px-4 py-3 text-sm">
        <span>
          Showing {total === 0 ? 0 : offset + 1}-{Math.min(offset + pageSize, total)} of {total}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - pageSize))}
            className="rounded-md border px-3 py-1 disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={offset + pageSize >= total}
            onClick={() => setOffset(offset + pageSize)}
            className="rounded-md border px-3 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!tabOnly ? (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Hotel management areas">
          {visibleTabs.map(([value, label]) => (
            <button
              key={value}
              id={`hotel-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={activeTab === value}
              aria-controls="hotel-tabpanel"
              onClick={() => {
                setTab(value);
                setOffset(0);
                setEditor(null);
                setError(null);
                setNotice(null);
              }}
              className={`rounded-lg px-4 py-2 text-xs uppercase tracking-[0.12em] ${
                activeTab === value
                  ? "bg-[#051838] text-white"
                  : "border border-[var(--color-border-warm)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <div
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          role="alert"
        >
          {error}
          <button type="button" onClick={() => void load()} className="ml-4 underline">
            Retry
          </button>
        </div>
      ) : null}
      {notice ? (
        <p
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
          role="status"
        >
          {notice}
        </p>
      ) : null}

      <div id="hotel-tabpanel" role="tabpanel" aria-labelledby={`hotel-tab-${activeTab}`}>
        {activeTab === "customers" ? (
          <CustomerManagementPanel canManage={canCustomerManage} />
        ) : activeTab === "operations" ? (
          <HotelOperationsPanel permissions={permissions} />
        ) : activeTab === "overview" ? (
          loading ? (
            <div className="rounded-xl border p-8 text-sm" role="status">
              Loading hotel management data...
            </div>
          ) : overview ? (
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {Object.entries(overview).map(([label, value]) => (
                <article
                  key={label}
                  className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5"
                >
                  <p className="text-xs uppercase tracking-[0.12em] text-[var(--color-text-primary)]/60">
                    {label.replaceAll("_", " ")}
                  </p>
                  <strong className="mt-3 block text-3xl">{value}</strong>
                </article>
              ))}
            </section>
          ) : (
            <div className="rounded-xl border border-[var(--color-border-warm)] p-8 text-sm">
              Hotel overview is not available for your role.
            </div>
          )
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="sr-only" htmlFor="hotel-search">
                Search records
              </label>
              <input
                id="hotel-search"
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setOffset(0);
                }}
                placeholder={`Search ${
                  activeTab === "rooms"
                    ? "room types"
                    : activeTab === "inventory"
                      ? "physical rooms"
                      : "banquet halls"
                }...`}
                className="w-full rounded-lg border border-[var(--color-border-warm)] bg-white px-4 py-2 text-sm sm:max-w-sm"
              />
              {activeTab === "inventory" ? (
                <label className="sr-only" htmlFor="room-type-filter">
                  Filter physical rooms by room type
                </label>
              ) : null}
              {activeTab === "inventory" ? (
                <select
                  id="room-type-filter"
                  value={inventoryTypeFilter}
                  onChange={(event) => {
                    setInventoryTypeFilter(event.target.value);
                    setOffset(0);
                  }}
                  className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2 text-sm"
                >
                  <option value="">All room types</option>
                  {inventoryRoomTypes.map((roomType) => (
                    <option key={roomType.id} value={roomType.id}>
                      {roomType.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {(
                activeTab === "rooms"
                  ? canRoomCreate
                  : activeTab === "inventory"
                    ? canInventoryManage
                    : canBanquetCreate
              ) ? (
                <button
                  type="button"
                  disabled={activeTab === "inventory" && inventoryRoomTypes.length === 0}
                  onClick={() =>
                    beginCreate(
                      activeTab === "rooms"
                        ? "room"
                        : activeTab === "inventory"
                          ? "inventory"
                          : "hall",
                    )
                  }
                  className="rounded-lg bg-[#051838] px-4 py-2 text-sm text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {activeTab === "inventory" && inventoryRoomTypes.length === 0
                    ? "Create a room type first"
                    : `Add ${
                        activeTab === "rooms"
                          ? "room type"
                          : activeTab === "inventory"
                            ? "physical room"
                            : "banquet hall"
                      }`}
                </button>
              ) : null}
            </div>

            {editor ? (
              <form
                onSubmit={saveRecord}
                className="space-y-5 rounded-xl border border-[var(--color-border-warm)] bg-white/50 p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-semibold">
                      {editor.id ? "Edit" : "Add"}{" "}
                      {editor.kind === "room"
                        ? "room type"
                        : editor.kind === "hall"
                          ? "banquet hall"
                          : "physical room"}
                    </h2>
                    <p className="mt-1 text-xs text-[var(--color-text-primary)]/60">
                      Fields marked * are required. Changes are saved to the Hotel database.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditor(null)}
                    className="rounded-md border px-3 py-1 text-sm"
                  >
                    Cancel
                  </button>
                </div>
                <FormFields
                  values={form}
                  setValues={setForm}
                  hall={editor.kind === "hall"}
                  inventory={editor.kind === "inventory"}
                  roomTypes={inventoryRoomTypes}
                />
                {editor.kind === "room" && !editor.id && canManageRoomImages ? (
                  <fieldset className="grid gap-3 rounded-lg border border-[var(--color-border-warm)] p-4 sm:grid-cols-2">
                    <legend className="px-1 text-sm font-medium">Room type image (optional)</legend>
                    <label className="grid gap-1 text-sm">
                      Image URL
                      <input
                        type="url"
                        value={initialRoomImageUrl}
                        onChange={(event) => {
                          setInitialRoomImageUrl(event.target.value);
                          if (event.target.value) setInitialRoomImageFile(null);
                        }}
                        placeholder="https://example.com/room.webp"
                        className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Or upload an image
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/avif"
                        onChange={(event) => {
                          setInitialRoomImageFile(event.currentTarget.files?.[0] ?? null);
                          if (event.currentTarget.files?.[0]) setInitialRoomImageUrl("");
                        }}
                        className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                      />
                    </label>
                    <p className="text-xs text-[var(--color-text-primary)]/60 sm:col-span-2">
                      The image is linked to this room type and can be managed later in Room Image
                      Management.
                    </p>
                  </fieldset>
                ) : null}
                {editor.kind === "hall" && !editor.id && canManageBanquetImages ? (
                  <fieldset className="grid gap-3 rounded-lg border border-[var(--color-border-warm)] p-4 sm:grid-cols-2">
                    <legend className="px-1 text-sm font-medium">
                      Banquet hall image (optional)
                    </legend>
                    <label className="grid gap-1 text-sm">
                      Image URL
                      <input
                        type="url"
                        value={initialHallImageUrl}
                        onChange={(event) => {
                          setInitialHallImageUrl(event.target.value);
                          if (event.target.value) setInitialHallImageFile(null);
                        }}
                        placeholder="https://example.com/banquet-hall.webp"
                        className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      Or upload an image
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/avif"
                        onChange={(event) => {
                          setInitialHallImageFile(event.currentTarget.files?.[0] ?? null);
                          if (event.currentTarget.files?.[0]) setInitialHallImageUrl("");
                        }}
                        className="rounded-lg border border-[var(--color-border-warm)] bg-white px-3 py-2"
                      />
                    </label>
                    <p className="text-xs text-[var(--color-text-primary)]/60 sm:col-span-2">
                      The image is linked to this hall and can be managed later in Banquet
                      Management → Banquet images.
                    </p>
                  </fieldset>
                ) : null}
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#051838] px-5 py-2.5 text-sm text-white disabled:opacity-50"
                >
                  {saving ? "Saving..." : editor.id ? "Save changes" : "Create"}
                </button>
              </form>
            ) : null}

            {loading ? (
              <div className="rounded-xl border p-8 text-sm" role="status">
                Loading records...
              </div>
            ) : activeTab === "rooms" ? (
              <section className="overflow-hidden rounded-xl border border-[var(--color-border-warm)]">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className="bg-[#051838]/5">
                      <tr>
                        {[
                          "Room type",
                          "Occupancy",
                          "Bed / size",
                          "Physical / available now",
                          "Status",
                          "Public",
                          "Actions",
                        ].map((header) => (
                          <th key={header} className="px-4 py-3">
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rooms.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-8 text-center text-[var(--color-text-primary)]/60"
                          >
                            No room types found. Add your first room type to get started.
                          </td>
                        </tr>
                      ) : (
                        rooms.map((room) => (
                          <tr key={room.id} className="border-t border-[var(--color-border-warm)]">
                            <td className="px-4 py-3">
                              <strong>{room.name}</strong>
                              <div className="text-xs opacity-60">{room.slug}</div>
                            </td>
                            <td className="px-4 py-3">
                              {room.max_adults} adults / {room.max_children} children /{" "}
                              {room.max_occupancy} max
                            </td>
                            <td className="px-4 py-3">
                              {room.bed_configuration || "—"}
                              {room.room_size_sqm ? ` · ${room.room_size_sqm} sqm` : ""}
                            </td>
                            <td className="px-4 py-3">
                              {room.inventory_rooms} physical · {room.available_now} available now
                            </td>
                            <td className="px-4 py-3">{room.is_active ? "Active" : "Archived"}</td>
                            <td className="px-4 py-3">{room.is_public ? "Yes" : "No"}</td>
                            <td className="px-4 py-3">
                              <div className="flex gap-2">
                                {canRoomEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => beginEdit("room", room)}
                                    className="rounded border px-2 py-1 text-xs"
                                  >
                                    Edit
                                  </button>
                                ) : null}
                                {canRoomArchive && room.is_active ? (
                                  <button
                                    type="button"
                                    onClick={() => void archiveRecord("room", room)}
                                    className="rounded border border-red-200 px-2 py-1 text-xs text-red-700"
                                  >
                                    Archive
                                  </button>
                                ) : null}
                                {canRoomArchive ? (
                                  <button
                                    type="button"
                                    onClick={() => void deleteRoomType(room)}
                                    className="rounded border border-red-200 px-2 py-1 text-xs text-red-700"
                                  >
                                    Delete
                                  </button>
                                ) : null}
                                {!canRoomEdit && !canRoomArchive ? (
                                  <span className="text-xs opacity-60">Read only</span>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination()}
              </section>
            ) : activeTab === "inventory" ? (
              <section className="overflow-hidden rounded-xl border border-[var(--color-border-warm)]">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] text-left text-sm">
                    <thead className="bg-[#051838]/5">
                      <tr>
                        {[
                          "Room number",
                          "Room type",
                          "Floor",
                          "Operational",
                          "Housekeeping",
                          "Available now",
                          "Actions",
                        ].map((header) => (
                          <th key={header} className="px-4 py-3">
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {physicalRooms.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-8 text-center text-[var(--color-text-primary)]/60"
                          >
                            No physical rooms found. Add each room number to build the room-type
                            inventory.
                          </td>
                        </tr>
                      ) : (
                        physicalRooms.map((room) => (
                          <tr key={room.id} className="border-t border-[var(--color-border-warm)]">
                            <td className="px-4 py-3 font-semibold">{room.room_number}</td>
                            <td className="px-4 py-3">{room.room_type_name}</td>
                            <td className="px-4 py-3">{room.floor || "—"}</td>
                            <td className="px-4 py-3">
                              {room.is_active
                                ? room.operational_status.replaceAll("_", " ")
                                : "inactive"}
                            </td>
                            <td className="px-4 py-3">
                              {room.housekeeping_status.replaceAll("_", " ")}
                            </td>
                            <td className="px-4 py-3">{room.available_now ? "Yes" : "No"}</td>
                            <td className="px-4 py-3">
                              {canInventoryManage && room.operational_status !== "retired" ? (
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => beginEdit("inventory", room)}
                                    className="rounded border px-2 py-1 text-xs"
                                  >
                                    Edit
                                  </button>
                                  {room.is_active ? (
                                    <button
                                      type="button"
                                      onClick={() => void archivePhysicalRoom(room)}
                                      className="rounded border border-red-200 px-2 py-1 text-xs text-red-700"
                                    >
                                      Retire
                                    </button>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-xs opacity-60">Read only</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination()}
              </section>
            ) : (
              <section className="overflow-hidden rounded-xl border border-[var(--color-border-warm)]">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] text-left text-sm">
                    <thead className="bg-[#051838]/5">
                      <tr>
                        {[
                          "Hall",
                          "Capacity",
                          "Guest range",
                          "Location",
                          "Status",
                          "Public",
                          "Actions",
                        ].map((header) => (
                          <th key={header} className="px-4 py-3">
                            {header}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {halls.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-4 py-8 text-center text-[var(--color-text-primary)]/60"
                          >
                            No banquet halls found. Add your first hall to get started.
                          </td>
                        </tr>
                      ) : (
                        halls.map((hall) => (
                          <tr key={hall.id} className="border-t border-[var(--color-border-warm)]">
                            <td className="px-4 py-3">
                              <strong>{hall.name}</strong>
                              <div className="text-xs opacity-60">{hall.slug}</div>
                            </td>
                            <td className="px-4 py-3">{hall.seating_capacity}</td>
                            <td className="px-4 py-3">
                              {hall.min_guests}-{hall.max_guests}
                            </td>
                            <td className="px-4 py-3">
                              {[hall.floor, hall.dimensions].filter(Boolean).join(" · ") || "—"}
                            </td>
                            <td className="px-4 py-3">{hall.is_active ? "Active" : "Archived"}</td>
                            <td className="px-4 py-3">{hall.is_public ? "Yes" : "No"}</td>
                            <td className="px-4 py-3">
                              <div className="flex gap-2">
                                {canBanquetEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => beginEdit("hall", hall)}
                                    className="rounded border px-2 py-1 text-xs"
                                  >
                                    Edit
                                  </button>
                                ) : null}
                                {canBanquetArchive && hall.is_active ? (
                                  <button
                                    type="button"
                                    onClick={() => void archiveRecord("hall", hall)}
                                    className="rounded border border-red-200 px-2 py-1 text-xs text-red-700"
                                  >
                                    Archive
                                  </button>
                                ) : null}
                                {canBanquetArchive ? (
                                  <button
                                    type="button"
                                    onClick={() => void deleteBanquetHall(hall)}
                                    className="rounded border border-red-200 px-2 py-1 text-xs text-red-700"
                                  >
                                    Delete
                                  </button>
                                ) : null}
                                {!canBanquetEdit && !canBanquetArchive ? (
                                  <span className="text-xs opacity-60">Read only</span>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination()}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
