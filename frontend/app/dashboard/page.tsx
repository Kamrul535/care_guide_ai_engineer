"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function DashboardPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => (await apiClient.get("/dashboard/statistics/")).data,
    retry: false,
  });

  const s = data?.summary ?? {};
  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Dashboard</h1>
      {isLoading ? (
        <p className="text-xs text-slate-500">Loading statistics...</p>
      ) : isError ? (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs text-amber-900 space-y-2">
          <p>Unable to load statistics. Please sign in first and verify the backend API is running.</p>
          <Link href="/login" className="inline-block px-3 py-1.5 bg-blue-600 text-white font-medium rounded-md hover:bg-blue-700">
            Go to Sign In
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">Total Documents</p>
            <p className="text-2xl font-bold font-mono mt-1">{s.total_documents ?? 0}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-emerald-700">Completed</p>
            <p className="text-2xl font-bold font-mono mt-1">{s.completed_documents ?? 0}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-amber-700">Needs Review</p>
            <p className="text-2xl font-bold font-mono mt-1">{s.needs_review_documents ?? 0}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-red-700">Failed</p>
            <p className="text-2xl font-bold font-mono mt-1">{s.failed_documents ?? 0}</p>
          </div>
        </div>
      )}
    </AppShell>
  );
}
