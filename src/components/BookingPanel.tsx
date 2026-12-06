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
  const [status, setStatus] = useState<"idle" | "loaded" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || status === "loaded") return;
    const controller = new AbortController();
    void apiFetch("/hotel/public/rooms", { signal: controller.signal, silent: true })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          detail?: string;
          error?: { message?: string };
          rooms?: PublicRoomType[];
        };
        if (!response.ok) {
          throw new Error(
            payload.detail ??
              payload.error?.message ??
              "Room availability is temporarily unavailable.",
          );
        }
        setRooms(payload.rooms ?? []);
        setError(null);
        setStatus("loaded");
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Room types could not be loaded.");
        setStatus("error");
      });
    return () => controller.abort();
  }, [open, status]);

  useEffect(() => {
    if (!open) return;
    pauseSmoothScroll();
    return () => resumeSmoothScroll();
  }, [open]);

  if (!open) return null;

  const loading = status === "idle";
  const panelKey = `${initialRoomId ?? "default-room"}:${details.checkIn}:${details.checkOut}:${details.adults}:${details.children}:${details.rooms}:${details.roomTypes.join(",")}`;

  return (
    <RoomReservationPanel
      key={panelKey}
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
