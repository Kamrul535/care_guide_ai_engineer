"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard-stats"],
    queryFn: async () => (await apiClient.get("/dashboard/statistics/")).data,
  });

  const s = data?.summary ?? {};
  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Dashboard</h1>
      {isLoading ? (
        <p className="text-xs text-slate-500">Loading statistics...</p>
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
