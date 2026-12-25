"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Array<Record<string, unknown>>>([]);

  const runSemantic = async () => {
    const res = await apiClient.post("/search/semantic/", { query });
    setResults(res.data.results || []);
  };

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Keyword & Semantic Search</h1>
      <div className="flex gap-2 mb-4">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search invoices semantically..." className="flex-1 px-3 py-2 text-xs border rounded bg-white" />
        <button type="button" onClick={runSemantic} className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded">
          Search
        </button>
      </div>
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
        {results.map((r, i) => (
          <div key={i} className="p-4 text-xs">
            <p className="font-medium">{String(r.filename)}</p>
            <p className="text-slate-600 mt-1">{String(r.snippet || "")}</p>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
