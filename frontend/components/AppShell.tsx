"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";

const NAV_LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/upload", label: "Upload" },
  { href: "/documents", label: "Documents" },
  { href: "/processing", label: "Processing Jobs" },
  { href: "/validation", label: "Validation Review" },
  { href: "/cross-verification", label: "Cross Verification" },
  { href: "/search", label: "Search" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="min-h-screen flex bg-slate-50">
      <aside className="w-60 bg-white border-r border-slate-200 p-4 space-y-1 shrink-0">
        <p className="text-sm font-bold text-slate-900 px-3 py-2">DocLedger AI</p>
        {NAV_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className={`block px-3 py-2 rounded-md text-xs font-medium ${
              pathname.startsWith(link.href) ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {link.label}
          </Link>
        ))}
      </aside>
      <main className="flex-1 p-6 max-w-6xl">{children}</main>
    </div>
  );
}
