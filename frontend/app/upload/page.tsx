"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiClient } from "@/services/api";

export default function UploadPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleUpload = async () => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    const res = await apiClient.post("/documents/upload/", form);
    setStatusMsg(`Queued ${res.data.uploaded.length} document(s).`);
    setFiles([]);
  };

  return (
    <AppShell>
      <h1 className="text-xl font-bold text-slate-900 mb-4">Document Upload</h1>
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <input
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.xlsx,.xls,.csv"
          onChange={(e) => setFiles(Array.from(e.target.files || []))}
          className="text-xs"
        />
        <button
          type="button"
          onClick={handleUpload}
          disabled={!files.length}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md disabled:opacity-50"
        >
          Upload & Queue ({files.length})
        </button>
        {statusMsg && <p className="text-xs text-emerald-700">{statusMsg}</p>}
      </div>
    </AppShell>
  );
}
