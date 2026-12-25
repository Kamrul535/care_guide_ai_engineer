"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function ProcessingPage() {
  const { data } = useQuery({
    queryKey: ["processing-jobs"],
    queryFn: async () => (await apiClient.get("/processing/")).data,
    refetchInterval: 2000,
  });

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Processing Jobs</h1>
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-4 py-2.5 text-left">Filename</th>
              <th className="px-4 py-2.5 text-left">Stage</th>
              <th className="px-4 py-2.5 text-right">Progress</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(data?.results ?? []).map((j: Record<string, string | number>) => (
              <tr key={String(j.id)}>
                <td className="px-4 py-2.5">{String(j.filename)}</td>
                <td className="px-4 py-2.5 font-mono">{String(j.stage)}</td>
                <td className="px-4 py-2.5 text-right font-mono">{String(j.progress_pct)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
