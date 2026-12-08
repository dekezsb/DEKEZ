import { requireRole } from "@/lib/auth/session";
import { getTenantPortalData } from "@/lib/data/tenant-portal";
import { TenantRequests } from "@/components/tenant/tenant-portal";

export const metadata = {
  title: "Permintaan lain / Other requests | DEKEZ",
};

const topUpErrors: Record<string, string> = {
  invalid: "Choose a valid whole-Ringgit amount and attach an image or PDF slip up to 5 MB.",
  tenancy: "The selected active tenancy could not be found.",
  pending: "A top-up request for this room is already being processed.",
  access: "Electricity top-up is available only for your own active tenancy.",
  upload: "The payment slip could not be uploaded. Please try again.",
  create: "The top-up request could not be created. Please try again.",
};

/**
 * Tenant-only screen for everything that is NOT rent: lost key, electricity
 * top-up, deposit balance and other fees. Rent lives on the Home page.
 */
export default async function TenantRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ topup_submitted?: string; topup_error?: string }>;
}) {
  await requireRole(["tenant"]);
  const query = await searchParams;
  const data = await getTenantPortalData();
  if (!data) return null;

  return (
    <div className="space-y-5">
      {query.topup_submitted === "1" ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          Payment slip submitted. The electricity top-up is pending Admin verification.
        </p>
      ) : null}
      {query.topup_error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {topUpErrors[query.topup_error] ?? "The electricity top-up request could not be submitted."}
        </p>
      ) : null}
      <TenantRequests data={data} />
    </div>
  );
}
