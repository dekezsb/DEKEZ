import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/app-shell";
import { LanguageProvider } from "@/components/language-provider";
import { getOptionalUserAccess } from "@/lib/auth/session";
import type { UserAccess } from "@/lib/auth/access";
import "./globals.css";

export const metadata: Metadata = {
  title: "DEKEZ",
  description: "DEKEZ Rental Management System",
  applicationName: "DEKEZ",
  icons: {
    icon: "/dekez-logo.jpg",
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black",
    title: "DEKEZ",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
  verification: {
    google: "7PpoMmV8dXKBvol2cbJtvCBvnMbq2ZjITgpi7Oadc10",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#000000",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <RootLayoutContent>{children}</RootLayoutContent>;
}

async function RootLayoutContent({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let role = null;
  let userName = null;
  let access: UserAccess | null = null;

  try {
    const context = await getOptionalUserAccess();
    const user = context?.user;
    userName = user?.user_metadata?.full_name ?? user?.phone ?? user?.email ?? null;
    role = context?.role ?? null;
    access = context?.access ?? null;
  } catch {
    role = null;
    access = null;
  }

  return (
    <html lang="en-MY">
      <body>
        <LanguageProvider role={role}>
          <AppShell access={access} role={role} userName={userName} chatEnabled={process.env.DEKEZ_CHAT_ENABLED === "true"}>
            {children}
          </AppShell>
        </LanguageProvider>
      </body>
    </html>
  );
}
