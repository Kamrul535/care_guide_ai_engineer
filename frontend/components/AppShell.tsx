"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileSearch,
  Files,
  GitCompare,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { API_BASE, apiClient, getRefreshToken, setTokens } from "@/services/api";

const NAV_LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/upload", label: "Upload", icon: Upload },
  { href: "/processing", label: "Processing Jobs", icon: Cpu },
  { href: "/documents", label: "Documents", icon: Files },
  { href: "/validation", label: "Validation Review", icon: CheckCircle2 },
  { href: "/cross-verification", label: "Cross Verification", icon: GitCompare },
  { href: "/search", label: "Search & Audit", icon: Search },
  { href: "/settings", label: "Settings & Eval", icon: Settings },
];

function getInitials(name?: string | null): string {
  if (!name) return "DL";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const { data: meData, isError: meError } = useQuery({
    queryKey: ["auth-me"],
    queryFn: async () => (await apiClient.get("/auth/me/")).data,
    retry: false,
  });

  const { data: statsData } = useQuery({
    queryKey: ["dashboard-stats-nav"],
    queryFn: async () => (await apiClient.get("/dashboard/statistics/")).data,
    enabled: Boolean(meData?.user),
    refetchInterval: 10000,
  });

  const handleLogout = async () => {
    try {
      await apiClient.post("/auth/logout/", { refresh: getRefreshToken() });
    } catch {
      // ignore logout error if token already expired
    }
    setTokens(null, null);
    router.push("/login");
  };

  const reviewCount = statsData?.summary?.needs_review_documents ?? 0;
  const dlqCount = statsData?.summary?.dead_letter_jobs ?? 0;
  const currentNav = NAV_LINKS.find((item) => pathname.startsWith(item.href));

  const renderSidebarBody = () => (
    <>
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="h-16 px-5 border-b border-slate-200/80 flex items-center justify-between gap-2 shrink-0">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 font-display text-[15px] font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
          >
            <span className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-xs">
              <FileSearch className="w-4 h-4" />
            </span>
            <span>DocLedger AI</span>
          </Link>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="p-3.5 space-y-1 overflow-y-auto">
          {NAV_LINKS.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            const badge =
              item.href === "/validation" && reviewCount > 0
                ? reviewCount
                : item.href === "/processing" && dlqCount > 0
                  ? dlqCount
                  : null;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`group flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-[13px] font-medium whitespace-nowrap ${
                  active
                    ? "bg-slate-900 text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-950"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? "text-blue-400" : "text-slate-400 group-hover:text-slate-700"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {badge !== null && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                      active ? "text-amber-300" : "text-amber-700"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-slate-200/80 bg-slate-50/50 text-xs shrink-0">
        {meData?.user ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-full bg-slate-900 text-white font-display text-[11px] font-semibold flex items-center justify-center shrink-0">
                {getInitials(meData.user.full_name)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-slate-900 font-semibold truncate">{meData.user.full_name}</p>
                <p className="text-slate-500 truncate text-[11px]">
                  {meData.organization?.name} · {meData.user.role}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs text-slate-700 hover:text-red-700 bg-white hover:bg-red-50/60 border border-slate-200 hover:border-red-200 rounded-lg font-medium cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="w-full inline-flex items-center justify-center px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
          >
            Sign In to Workspace
          </Link>
        )}
      </div>
    </>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:flex w-64 bg-white border-r border-slate-200/80 flex-col justify-between shrink-0 sticky top-0 h-screen">
        {renderSidebarBody()}
      </aside>

      {/* Mobile / Tablet Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[2px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 max-w-[82vw] bg-white border-r border-slate-200/80 flex flex-col justify-between h-full shadow-xl">
            {renderSidebarBody()}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Sticky Enterprise Header */}
        <header className="h-16 bg-white/85 backdrop-blur-md sticky top-0 z-30 border-b border-slate-200/80 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0 truncate">
              <span className="font-medium text-slate-900 truncate">
                {meData?.organization?.name || "Workspace"}
              </span>
              <span aria-hidden="true" className="text-slate-300">/</span>
              <span className="truncate font-medium text-slate-600">
                {currentNav?.label || "Document Inspector"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {meData?.user ? (
              <span className="hidden sm:inline text-xs font-mono text-slate-500 whitespace-nowrap">
                {meData.user.email}
              </span>
            ) : (
              <Link
                href="/login"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
              >
                Sign In
              </Link>
            )}
          </div>
        </header>

        {meError && (
          <div className="bg-amber-50/90 border-b border-amber-200/80 px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
            <span className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5 sm:mt-0" />
              <span className="min-w-0 break-words">
                Django API session inactive or backend unreachable at{" "}
                <span className="font-mono break-all font-medium">{API_BASE}</span>. Sign in once Django (
                <span className="font-mono font-medium">docker compose up -d</span>) is running.
              </span>
            </span>
            <Link
              href="/login"
              className="px-3.5 py-1.5 bg-amber-900 hover:bg-amber-950 text-white rounded-lg font-medium whitespace-nowrap shrink-0"
            >
              Sign In
            </Link>
          </div>
        )}

        <main className="flex-1 min-w-0 p-5 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
