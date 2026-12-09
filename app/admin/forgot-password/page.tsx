import type { Metadata } from "next";
import Link from "next/link";
import { AuthLayout } from "@/admin/auth/components/AuthLayout";
import { HOTEL_CONTACT } from "@/data/contact";

export const metadata: Metadata = {
  title: "Password Reset | Admin Portal",
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <AuthLayout
      useTimesFont
      title="Password Recovery"
      subtitle="Administrator password resets are verified manually for account security."
    >
      <div className="space-y-5 text-sm text-[#46536b]">
        <p className="leading-relaxed text-[#051838]">
          Self-service password resets are disabled for the Hotel PNS Nakshatra admin portal. To
          reset your password, please contact an existing Super Admin so they can update your
          credentials under <strong>Users and Groups</strong>.
        </p>
        <div className="rounded-xl border border-[#dfe7ef] bg-[#f4f8fb] p-4 text-xs leading-relaxed text-[#46536b]">
          <p className="font-semibold uppercase tracking-[0.12em] text-[#051838]">
            Need assistance?
          </p>
          <p className="mt-1.5">
            Email{" "}
            <a href={HOTEL_CONTACT.emailHref} className="font-medium text-[#051838] underline">
              {HOTEL_CONTACT.email}
            </a>{" "}
            or call the front desk at{" "}
            <a
              href={HOTEL_CONTACT.landlinePrimaryHref}
              className="font-medium text-[#051838] underline"
            >
              {HOTEL_CONTACT.landlinePrimary}
            </a>
            .
          </p>
        </div>
        <Link
          href="/admin/login"
          className="inline-flex w-full items-center justify-center rounded-xl bg-[#051838] px-4 py-3 text-sm font-semibold text-[#f3f8fa] transition-colors hover:bg-[#0a2244]"
        >
          Back to Admin Login
        </Link>
      </div>
    </AuthLayout>
  );
}
