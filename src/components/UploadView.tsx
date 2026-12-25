import React, { useRef, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { api } from '../lib/apiClient';

const ALLOWED_EXTS = ['.pdf', '.jpg', '.jpeg', '.png', '.tif', '.tiff', '.xlsx', '.xls', '.csv'];

interface UploadViewProps {
  onUploaded: () => void;
  onGoToJobs: () => void;
}

export function UploadView({ onUploaded, onGoToJobs }: UploadViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<
    Array<{
      accepted: boolean;
      document_id?: string;
      job_id?: string;
      filename: string;
      file_type?: string;
      duplicate_warning?: string | null;
      error?: string;
    }>
  >([]);

  const addFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    setError(null);
    const next = [...selectedFiles];
    Array.from(incoming).forEach((file) => {
      if (!next.some((f) => f.name === file.name && f.size === file.size)) {
        next.push(file);
      }
    });
    setSelectedFiles(next);
  };

  const handleUpload = async () => {
    if (!selectedFiles.length) return;
    setUploading(true);
    setError(null);
    try {
      const resp = await api.uploadDocuments(selectedFiles);
      setResults(resp.uploaded);
      setSelectedFiles([]);
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Multi-Document Intake</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Upload digital PDFs, scanned invoices, images (JPG, PNG, TIFF), or multi-sheet spreadsheets (XLSX, XLS, CSV). Files are SHA-256 hashed and processed asynchronously.
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          addFiles(e.dataTransfer.files);
        }}
        className={`bg-white border-2 border-dashed rounded-lg p-10 text-center transition-colors ${
          dragActive ? 'border-blue-600 bg-blue-50/40' : 'border-slate-300'
        }`}
      >
        <FileUp className="h-8 w-8 text-slate-400 mx-auto mb-3" />
        <p className="text-sm font-medium text-slate-900">Drag and drop financial documents here</p>
        <p className="text-xs text-slate-500 mt-1">
          Supported formats: {ALLOWED_EXTS.join(', ')} · Max 50 MB per file · Up to 20 files per batch
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ALLOWED_EXTS.join(',')}
          onChange={(e) => addFiles(e.target.files)}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-4 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
        >
          Browse Files
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700" role="alert">
          {error}
        </div>
      )}

      {selectedFiles.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">
              Ready to Queue ({selectedFiles.length} {selectedFiles.length === 1 ? 'file' : 'files'})
            </span>
            <button
              type="button"
              onClick={handleUpload}
              disabled={uploading}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors"
            >
              {uploading ? 'Uploading & Enqueuing...' : 'Start Processing Batch'}
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {selectedFiles.map((file, idx) => {
              const ext = '.' + (file.name.split('.').pop()?.toLowerCase() || '');
              const valid = ALLOWED_EXTS.includes(ext);
              return (
                <div key={`${file.name}-${idx}`} className="px-5 py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900 truncate block">{file.name}</span>
                    <span className="text-slate-500 font-mono tabular-nums">
                      {(file.size / 1024).toFixed(1)} KB · {valid ? 'Valid extension' : 'Unsupported extension'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove ${file.name}`}
                    className="p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {results.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Intake Receipt</h3>
            <button
              type="button"
              onClick={onGoToJobs}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Monitor Processing Jobs
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {results.map((r, i) => (
              <div key={i} className="px-5 py-3 text-xs flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-slate-900">{r.filename}</p>
                  {r.accepted ? (
                    <p className="text-slate-500 font-mono mt-0.5">
                      Job {r.job_id?.slice(0, 8)} · Type: {r.file_type}
                      {r.duplicate_warning ? ` · Warning: ${r.duplicate_warning}` : ''}
                    </p>
                  ) : (
                    <p className="text-red-700 mt-0.5">{r.error}</p>
                  )}
                </div>
                <span className={`font-medium ${r.accepted ? 'text-emerald-700' : 'text-red-700'}`}>
                  {r.accepted ? 'Queued' : 'Rejected'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
