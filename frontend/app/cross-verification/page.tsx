"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function CrossVerificationPage() {
  const [primaryId, setPrimaryId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [result, setResult] = useState<unknown>(null);

  const runPdfPdf = async () => {
    const res = await apiClient.post("/verification/pdf-pdf/", {
      primary_document_id: primaryId,
      target_document_ids: [targetId],
    });
    setResult(res.data);
  };

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Cross Verification</h1>
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 max-w-xl">
        <input value={primaryId} onChange={(e) => setPrimaryId(e.target.value)} placeholder="Primary Document UUID" className="w-full px-3 py-2 text-xs border rounded" />
        <input value={targetId} onChange={(e) => setTargetId(e.target.value)} placeholder="Target Document UUID" className="w-full px-3 py-2 text-xs border rounded" />
        <button type="button" onClick={runPdfPdf} className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded">
          Compare PDFs
        </button>
        {Boolean(result) && <pre className="text-xs font-mono bg-slate-50 p-3 rounded">{JSON.stringify(result, null, 2)}</pre>}
      </div>
    </AppShell>
  );
}
