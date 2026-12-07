import { requireRole } from "@/lib/auth/session";
import { isTenantInvoiceVisible } from "@/lib/billing/tenant-invoice-visibility";
import { getRentalInvoice } from "@/lib/data/rental-invoices";
import {
  createRentalInvoicePdf,
  rentalInvoicePdfFilename,
} from "@/lib/invoices/rental-invoice-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteProps = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, { params }: RouteProps) {
  const role = await requireRole(["super_admin", "admin", "owner", "tenant"]);
  const { id } = await params;
  const invoice = await getRentalInvoice(id);

  if (!invoice) {
    return new Response("Invoice not found.", { status: 404 });
  }

  if (role === "tenant" && !isTenantInvoiceVisible(invoice.dueDate)) {
    return new Response(
      "This invoice is not available yet. It will open 7 days before its due date.",
      { status: 403 },
    );
  }

  try {
    const pdf = await createRentalInvoicePdf(invoice);
    const filename = rentalInvoicePdfFilename(invoice.invoiceNumber);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Content-Type": "application/pdf",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Unable to create rental invoice PDF.", {
      invoiceId: id,
      error: error instanceof Error ? error.message : "unknown",
    });
    return new Response("Unable to create the invoice PDF.", { status: 500 });
  }
}
