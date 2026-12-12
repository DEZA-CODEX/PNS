"use client";

import { useState } from "react";
import { BanquetImageManagement } from "@/admin/BanquetImageManagement";
import { HotelManagement } from "../../hotel_management/frontend/admin/HotelManagement";

type Tab = "halls" | "images";

export function BanquetManagementPanel({ permissions }: { permissions: string[] }) {
  const canManageHalls = permissions.some((permission) =>
    ["banquet.read", "banquet.create", "banquet.update", "banquet.archive"].includes(permission),
  );
  const canManageImages =
    permissions.includes("banquet.read") || permissions.includes("banquet.images.manage");
  const [activeTab, setActiveTab] = useState<Tab>(canManageHalls ? "halls" : "images");

  return (
    <section className="space-y-6" aria-label="Banquet administration">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Banquet management areas">
        {canManageHalls ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "halls"}
            onClick={() => setActiveTab("halls")}
            className={`rounded-lg px-4 py-2 text-xs uppercase tracking-[0.12em] ${
              activeTab === "halls"
                ? "bg-[#051838] text-white"
                : "border border-[var(--color-border-warm)]"
            }`}
          >
            Banquet halls
          </button>
        ) : null}
        {canManageImages ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "images"}
            onClick={() => setActiveTab("images")}
            className={`rounded-lg px-4 py-2 text-xs uppercase tracking-[0.12em] ${
              activeTab === "images"
                ? "bg-[#051838] text-white"
                : "border border-[var(--color-border-warm)]"
            }`}
          >
            Banquet images
          </button>
        ) : null}
      </div>

      {activeTab === "halls" && canManageHalls ? (
        <HotelManagement permissions={permissions} initialTab="banquets" tabOnly />
      ) : null}
      {activeTab === "images" && canManageImages ? (
        <BanquetImageManagement permissions={permissions} />
      ) : null}
    </section>
  );
}
