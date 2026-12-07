"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function InvoicePrintButton({ pdfHref }: { pdfHref: string }) {
  return (
    <Button asChild type="button">
      <a href={pdfHref} rel="noreferrer" target="_blank">
        <Printer className="h-4 w-4" />
        Print / Save PDF
      </a>
    </Button>
  );
}
