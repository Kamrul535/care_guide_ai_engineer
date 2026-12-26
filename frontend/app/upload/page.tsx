"use client";

import { UploadCloud } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusLabel } from "@/components/StatusLabel";
import { apiClient } from "@/services/api";

interface UploadReceipt {
  accepted: boolean;
  document_id?: string;
  job_id?: string;
  filename: string;
  status: string;
  dead_letter?: boolean;
  error?: string;
}

export default function UploadPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [receipts, setReceipts] = useState<UploadReceipt[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleUpload = async () => {
    if (!files.length) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f));
      const res = await apiClient.post("/documents/upload/", form);
      setReceipts(res.data.uploaded || []);
      setFiles([]);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setErrorMsg(msg || "Upload failed. Check file size limits and ensure you are signed in.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Document Upload</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Supports digital PDFs, scanned PDFs, JPG/JPEG, PNG, TIFF, XLSX, XLS, and CSV. Corrupted payloads are isolated in Dead-Letter Queue.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <label className="border-2 border-dashed border-slate-300 rounded-lg p-8 flex flex-col items-center justify-center gap-2 cursor-pointer hover:border-blue-500 transition-colors">
            <UploadCloud className="w-7 h-7 text-slate-400" />
            <span className="text-sm font-medium text-slate-800">Select one or more financial documents</span>
            <span className="text-xs text-slate-500">PDF · PNG · JPG · TIFF · XLSX · XLS · CSV</span>
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.xlsx,.xls,.csv"
              onChange={(e) => setFiles(Array.from(e.target.files || []))}
              className="hidden"
            />
          </label>

          {files.length > 0 && (
            <div className="border-t border-slate-200 pt-3 space-y-1.5 text-xs">
              <p className="font-medium text-slate-700">Selected files ({files.length}):</p>
              {files.map((f, i) => (
                <div key={i} className="flex items-center justify-between text-slate-600">
                  <span>{f.name}</span>
                  <span className="font-mono tabular-nums">{(f.size / 1024).toFixed(1)} KB</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleUpload}
              disabled={!files.length || uploading}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
            >
              {uploading ? "Uploading & Enqueuing..." : `Upload & Process (${files.length})`}
            </button>
            <Link href="/processing" className="text-xs font-medium text-blue-700 hover:underline">
              Monitor Processing Jobs
            </Link>
          </div>

          {errorMsg && <p className="text-xs text-red-700 bg-red-50 border border-red-200 p-2.5 rounded">{errorMsg}</p>}
        </div>

        {receipts.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
              Ingestion Receipts ({receipts.length})
            </div>
            <div className="divide-y divide-slate-100">
              {receipts.map((r, i) => (
                <div key={i} className="px-5 py-3.5 flex items-center justify-between gap-4 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-3">
                      <span className="font-medium text-slate-900 truncate">{r.filename}</span>
                      <StatusLabel status={r.dead_letter ? "CORRUPTED_FILE · DEAD_LETTER" : r.status} />
                    </div>
                    {r.error && <p className="text-red-700">{r.error}</p>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {r.document_id && (
                      <Link href={`/documents/${r.document_id}`} className="text-blue-700 font-medium hover:underline">
                        Inspect
                      </Link>
                    )}
                    {r.dead_letter && (
                      <Link href="/processing?tab=dlq" className="text-amber-700 font-medium hover:underline">
                        View DLQ
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
