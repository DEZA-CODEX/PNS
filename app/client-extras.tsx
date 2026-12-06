"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/next";
import { Cursor } from "@/components/Cursor";
import { SmoothScroll } from "@/components/SmoothScroll";
import { Toaster } from "@/components/ui/sonner";

const Chatbot = dynamic(() => import("@/components/chatbot").then((module) => module.Chatbot), {
  ssr: false,
});

export default function ClientExtras() {
  const pathname = usePathname();
  const isAdminRoute = pathname?.startsWith("/admin") ?? false;

  return (
    <>
      <SmoothScroll />
      {!isAdminRoute && <Cursor />}
      {!isAdminRoute && <Chatbot />}
      <Analytics />
      <Toaster position="top-right" />
    </>
  );
}
