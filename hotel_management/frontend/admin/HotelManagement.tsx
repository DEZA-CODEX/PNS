"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-client";

type RoomType = {
  id: string;
  name: string;
  slug: string;
  description: string;
  max_adults: number;
  max_children: number;
  max_occupancy: number;
  is_active: boolean;
  is_public: boolean;
};

type BanquetHall = {
  id: string;
  name: string;
  slug: string;
  description: string;
  seating_capacity: number;
  min_guests: number;
  max_guests: number;
  is_active: boolean;
  is_public: boolean;
};

export function HotelManagement() {
  const [tab, setTab] = useState<"overview" | "rooms" | "banquets">("overview");
  const [overview, setOverview] = useState<Record<string, number> | null>(null);
  const [rooms, setRooms] = useState<RoomType[]>([]);
  const [halls, setHalls] = useState<BanquetHall[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [overviewResponse, roomsResponse, hallsResponse] = await Promise.all([
        apiFetch("/hotel/admin/overview"),
        apiFetch("/hotel/admin/room-types"),
        apiFetch("/hotel/admin/banquet-halls"),
      ]);
      if (!overviewResponse.ok || !roomsResponse.ok || !hallsResponse.ok) {
        const payload = await (overviewResponse.ok ? roomsResponse : overviewResponse).json();
        throw new Error(payload.detail ?? "Hotel management data is unavailable.");
      }
      setOverview((await overviewResponse.json()).overview);
      setRooms((await roomsResponse.json()).items ?? []);
      setHalls((await hallsResponse.json()).items ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Hotel management data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {(["overview", "rooms", "banquets"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`rounded-lg px-4 py-2 text-xs uppercase tracking-[0.12em] ${
              tab === value ? "bg-[#051838] text-white" : "border border-[var(--color-border-warm)]"
            }`}
          >
            {value === "overview" ? "Hotel Overview" : value === "rooms" ? "Room Management" : "Banquet Management"}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="rounded-xl border border-[var(--color-border-warm)] p-8 text-sm" role="status">
          Loading hotel management data...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void load()} className="mt-4 rounded-lg border px-4 py-2">
            Retry
          </button>
        </div>
      ) : tab === "overview" ? (
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Object.entries(overview ?? {}).map(([label, value]) => (
            <article key={label} className="rounded-xl border border-[var(--color-border-warm)] bg-white/40 p-5">
              <p className="text-xs uppercase tracking-[0.12em] text-[var(--color-text-primary)]/60">
                {label.replaceAll("_", " ")}
              </p>
              <strong className="mt-3 block text-3xl">{value}</strong>
            </article>
          ))}
        </section>
      ) : tab === "rooms" ? (
        <section className="overflow-hidden rounded-xl border border-[var(--color-border-warm)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-[#051838]/5">
                <tr>{["Room type", "Occupancy", "Status", "Public"].map((header) => <th key={header} className="px-4 py-3">{header}</th>)}</tr>
              </thead>
              <tbody>
                {rooms.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-[var(--color-text-primary)]/60">No room types found.</td></tr>
                ) : rooms.map((room) => (
                  <tr key={room.id} className="border-t border-[var(--color-border-warm)]">
                    <td className="px-4 py-3"><strong>{room.name}</strong><div className="text-xs opacity-60">{room.slug}</div></td>
                    <td className="px-4 py-3">{room.max_adults} adults / {room.max_children} children / {room.max_occupancy} max</td>
                    <td className="px-4 py-3">{room.is_active ? "Active" : "Archived"}</td>
                    <td className="px-4 py-3">{room.is_public ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-xl border border-[var(--color-border-warm)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-[#051838]/5">
                <tr>{["Hall", "Capacity", "Guest range", "Status", "Public"].map((header) => <th key={header} className="px-4 py-3">{header}</th>)}</tr>
              </thead>
              <tbody>
                {halls.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-[var(--color-text-primary)]/60">No banquet halls found.</td></tr>
                ) : halls.map((hall) => (
                  <tr key={hall.id} className="border-t border-[var(--color-border-warm)]">
                    <td className="px-4 py-3"><strong>{hall.name}</strong><div className="text-xs opacity-60">{hall.slug}</div></td>
                    <td className="px-4 py-3">{hall.seating_capacity}</td>
                    <td className="px-4 py-3">{hall.min_guests}-{hall.max_guests}</td>
                    <td className="px-4 py-3">{hall.is_active ? "Active" : "Archived"}</td>
                    <td className="px-4 py-3">{hall.is_public ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
