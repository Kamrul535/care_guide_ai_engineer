"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function DocumentsPage() {
  const { data } = useQuery({
    queryKey: ["documents"],
    queryFn: async () => (await apiClient.get("/documents/")).data,
  });

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Documents</h1>
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-4 py-2.5 text-left">Filename</th>
              <th className="px-4 py-2.5 text-left">Invoice #</th>
              <th className="px-4 py-2.5 text-left">Supplier</th>
              <th className="px-4 py-2.5 text-left">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(data?.results ?? []).map((doc: Record<string, string>) => (
              <tr key={doc.id}>
                <td className="px-4 py-2.5 font-medium text-blue-600">
                  <Link href={`/documents/${doc.id}`}>{doc.filename}</Link>
                </td>
                <td className="px-4 py-2.5 font-mono">{doc.invoice_number || "null"}</td>
                <td className="px-4 py-2.5">{doc.supplier_name || "null"}</td>
                <td className="px-4 py-2.5 font-mono">{doc.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
