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
  Search,
  Settings,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React from "react";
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

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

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
      // ignore
    }
    setTokens(null, null);
    router.push("/login");
  };

  const reviewCount = statsData?.summary?.needs_review_documents ?? 0;
  const dlqCount = statsData?.summary?.dead_letter_jobs ?? 0;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <aside className="w-64 bg-white border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
            <FileSearch className="w-5 h-5 text-blue-700 shrink-0" />
            <Link href="/dashboard" className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              DocLedger AI
            </Link>
          </div>
          <nav className="p-3 space-y-1">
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
                  className={`flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    active ? "bg-blue-50 text-blue-800" : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {badge !== null && <span className="font-mono text-xs tabular-nums text-amber-700">{badge}</span>}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 text-xs space-y-2">
          {meData?.user ? (
            <>
              <div className="text-slate-900 font-medium truncate">{meData.user.full_name}</div>
              <div className="text-slate-500 truncate">
                {meData.organization?.name} · {meData.user.role}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1.5 text-slate-600 hover:text-red-700 font-medium pt-1 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </>
          ) : (
            <Link href="/login" className="inline-block text-blue-700 font-medium hover:underline">
              Sign In to Workspace
            </Link>
          )}
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        {meError && (
          <div className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 flex items-center justify-between gap-4 text-xs text-amber-900">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
              <span>
                Django API session inactive or backend unreachable at <span className="font-mono">{API_BASE}</span>. Sign in once Django (`docker compose up -d`) is running.
              </span>
            </span>
            <Link href="/login" className="px-3 py-1 bg-amber-900 text-white rounded font-medium whitespace-nowrap shrink-0">
              Sign In
            </Link>
          </div>
        )}
        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full">{children}</main>
      </div>
    </div>
  );
}
