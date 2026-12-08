import { AuthProvider } from "@/components/auth-provider";
import { Toaster } from "@blackbox/ui/toaster";
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Blackbox",
  description:
    "Blackbox workspace administration — users, devices, and settings.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      style={
        {
          "--font-sans":
            '"Plus Jakarta Sans Variable", ui-sans-serif, system-ui, sans-serif',
          "--font-display":
            '"Plus Jakarta Sans Variable", ui-sans-serif, system-ui, sans-serif',
        } as React.CSSProperties
      }
    >
      <body className="min-h-screen font-sans antialiased">
        <AuthProvider>{children}</AuthProvider>
        <Toaster />
      </body>
    </html>
  );
}
