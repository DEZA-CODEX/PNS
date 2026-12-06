"use client";

import { useEffect, useState } from "react";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import { apiFetch } from "@/lib/api-client";
import { RoomReservationPanel } from "../../hotel_management/frontend/public/RoomReservationPanel";
import type { PublicRoomType } from "../../hotel_management/frontend/types/public";
import { pauseSmoothScroll, resumeSmoothScroll } from "@/components/SmoothScroll";

export function BookingPanel({
  open,
  details,
  initialRoomId,
  onClose,
}: {
  open: boolean;
  details: BookingDetails;
  initialRoomId?: string | undefined;
  onClose: () => void;
}) {
  const [rooms, setRooms] = useState<PublicRoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/hotel/public/rooms", { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          detail?: string;
          rooms?: PublicRoomType[];
        };
        if (!response.ok) {
          throw new Error(payload.detail ?? "Room availability is temporarily unavailable.");
        }
        setRooms(payload.rooms ?? []);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Room types could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!open) return;
    pauseSmoothScroll();
    return () => resumeSmoothScroll();
  }, [open]);

  return (
    <RoomReservationPanel
      key={initialRoomId ?? "default-room"}
      open={open}
      onClose={onClose}
      rooms={rooms}
      details={details}
      initialRoomId={initialRoomId}
      catalogLoading={loading}
      catalogError={error}
    />
  );
}
