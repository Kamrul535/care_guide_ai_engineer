"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function ValidationReviewPage() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["reviews"],
    queryFn: async () => (await apiClient.get("/reviews/")).data,
  });
  const approve = useMutation({
    mutationFn: (id: string) => apiClient.post(`/reviews/${id}/approve/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviews"] }),
  });

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Validation Review Queue</h1>
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
        {(data?.results ?? []).map((r: Record<string, string>) => (
          <div key={r.document_id} className="px-4 py-3 flex items-center justify-between text-xs">
            <div>
              <Link href={`/documents/${r.document_id}`} className="font-medium text-blue-600 hover:underline">
                {r.filename}
              </Link>
              <span className="ml-3 font-mono text-slate-500">{r.invoice_number || "No Invoice #"}</span>
            </div>
            <button
              type="button"
              onClick={() => approve.mutate(r.document_id)}
              className="px-3 py-1 bg-emerald-600 text-white rounded"
            >
              Approve
            </button>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
