import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { Cloud, Play, Save, Trash2 } from 'lucide-react';
import { signInWithGoogle, signOutFirebase } from '../firebase';
import { api } from '../lib/apiClient';
import {
  deleteSyncedDocument,
  ensureUserProfile,
  listCloudEvaluationRuns,
  listSyncedDocuments,
  saveEvaluationRunToCloud,
  syncDocumentSummaries,
  type CloudDocumentSummary,
  type CloudEvaluationSummary,
} from '../lib/firebaseSync';
import type { DocumentListItem, EvaluationRun, Organization } from '../types/api';

interface SettingsEvaluationViewProps {
  firebaseUser?: FirebaseUser | null;
  authReady?: boolean;
  documents?: DocumentListItem[];
}

export function SettingsEvaluationView({
  firebaseUser = null,
  authReady = false,
  documents = [],
}: SettingsEvaluationViewProps) {
  const [org, setOrg] = useState<Organization | null>(null);
  const [tolerance, setTolerance] = useState('2');
  const [maxUploadMb, setMaxUploadMb] = useState('50');
  const [batchSize, setBatchSize] = useState('20');
  const [runs, setRuns] = useState<EvaluationRun[]>([]);
  const [cloudDocs, setCloudDocs] = useState<CloudDocumentSummary[]>([]);
  const [cloudRuns, setCloudRuns] = useState<CloudEvaluationSummary[]>([]);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [runningEval, setRunningEval] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([api.getMe(), api.listEvaluationRuns()])
      .then(([meRes, evalRes]) => {
        setOrg(meRes.organization);
        setTolerance(String(meRes.organization.rounding_tolerance_cents));
        setMaxUploadMb(String(meRes.organization.max_upload_mb));
        setBatchSize(String(meRes.organization.pdf_batch_size));
        setRuns(evalRes.runs);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load settings.');
      });
  }, []);

  const fbUid = firebaseUser?.uid;
  useEffect(() => {
    if (!authReady || !fbUid) {
      setCloudDocs([]);
      setCloudRuns([]);
      return;
    }
    void Promise.all([listSyncedDocuments(fbUid), listCloudEvaluationRuns(fbUid)])
      .then(([docsRes, runsRes]) => {
        setCloudDocs(docsRes);
        setCloudRuns(runsRes);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load cloud-synced records.');
      });
  }, [authReady, fbUid]);

  const handleConnectGoogle = async () => {
    setError(null);
    setMessage(null);
    setSyncingCloud(true);
    try {
      const cred = await signInWithGoogle();
      await ensureUserProfile(cred.user);
      const [docsRes, runsRes] = await Promise.all([
        listSyncedDocuments(cred.user.uid),
        listCloudEvaluationRuns(cred.user.uid),
      ]);
      setCloudDocs(docsRes);
      setCloudRuns(runsRes);
      setMessage(`Connected Google Cloud Sync as ${cred.user.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setError(null);
    setMessage(null);
    try {
      await signOutFirebase();
      setCloudDocs([]);
      setCloudRuns([]);
      setMessage('Disconnected Google Cloud Sync.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect Google account.');
    }
  };

  const handleSyncDocuments = async () => {
    if (!firebaseUser) return;
    setError(null);
    setMessage(null);
    setSyncingCloud(true);
    try {
      const count = await syncDocumentSummaries(firebaseUser, documents);
      const updated = await listSyncedDocuments(firebaseUser.uid);
      setCloudDocs(updated);
      setMessage(`Synced ${count} document summar${count === 1 ? 'y' : 'ies'} to your cloud workspace.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cloud sync failed.');
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setMessage(null);
    setError(null);
    try {
      const updated = await api.updateOrgSettings({
        rounding_tolerance_cents: parseInt(tolerance, 10) || 2,
        max_upload_mb: parseInt(maxUploadMb, 10) || 50,
        pdf_batch_size: parseInt(batchSize, 10) || 20,
      });
      setOrg(updated);
      setMessage('Organization processing & validation settings updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunEval = async () => {
    setRunningEval(true);
    setError(null);
    setMessage(null);
    try {
      const run = await api.runEvaluation();
      setRuns((prev) => [run, ...prev]);
      if (firebaseUser) {
        await saveEvaluationRunToCloud(firebaseUser, run);
        setCloudRuns(await listCloudEvaluationRuns(firebaseUser.uid));
      }
      setMessage('Labeled benchmark evaluation completed using live extraction & validation pipelines.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunningEval(false);
    }
  };

  const latest = runs[0];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Settings, Evaluation & Stack Reference</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Configure deterministic validation tolerances, execute the live labeled benchmark dataset, and inspect deployment architecture.
        </p>
      </div>

      {message && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">{message}</div>}
      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleSaveSettings} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Organization Configuration {org ? `· ${org.name}` : ''}
          </h3>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Rounding Tolerance (cents, e.g. 2 = $0.02)
            </label>
            <input
              type="number"
              min="0"
              max="500"
              value={tolerance}
              onChange={(e) => setTolerance(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Max Upload Size (MB)</label>
            <input
              type="number"
              min="1"
              max="200"
              value={maxUploadMb}
              onChange={(e) => setMaxUploadMb(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Large PDF Page Batch Size (1,000-page chunking)
            </label>
            <input
              type="number"
              min="1"
              max="100"
              value={batchSize}
              onChange={(e) => setBatchSize(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md inline-flex items-center gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingSettings ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </form>

        {/* Live Labeled Benchmark Evaluation */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Task 7 Labeled Dataset Benchmark</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Measures actual extraction accuracy, validation detection, latency, success rate, and failure rate on real PDF, CSV, XLSX, and corrupted payloads.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunEval}
              disabled={runningEval}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{runningEval ? 'Running Benchmark...' : 'Run Live Evaluation'}</span>
            </button>
          </div>

          {latest ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-xs text-slate-500">Field Accuracy</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900">{latest.field_accuracy}%</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-xs text-slate-500">Invoice Accuracy</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900">{latest.invoice_accuracy}%</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-xs text-slate-500">Validation Detection</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900">{latest.validation_accuracy}%</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-xs text-slate-500">Avg Latency</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900">{latest.avg_processing_ms} ms</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-xs text-slate-500">Document Success Rate</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-emerald-700">{latest.success_rate}%</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-xs text-slate-500">Failure Rate (Corrupt)</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-red-700">{latest.failure_rate}%</p>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-slate-700">Sample</th>
                      <th className="px-3 py-2 text-left font-medium text-slate-700">Outcome</th>
                      <th className="px-3 py-2 text-right font-medium text-slate-700">Fields</th>
                      <th className="px-3 py-2 text-right font-medium text-slate-700">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {latest.samples.map((s, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-mono text-slate-900">{String(s.filename)}</td>
                        <td className="px-3 py-2 font-mono text-slate-700">{String(s.status)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                          {s.field_matches ? String(s.field_matches) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                          {String(s.latency_ms)} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-4">
              Evaluation metrics have not been measured in this workspace yet. Click &ldquo;Run Live Evaluation&rdquo; to execute the benchmark dataset and record real numbers.
            </p>
          )}
        </div>
      </div>

      {/* Cloud Sync (Firestore) */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Cloud Workspace Sync (Firestore)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Save compact invoice summaries and immutable benchmark evaluation records to your private Google-authenticated cloud workspace.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {firebaseUser ? (
              <>
                <span className="text-xs text-slate-600 font-mono">{firebaseUser.email}</span>
                <button
                  type="button"
                  disabled={syncingCloud || documents.length === 0}
                  onClick={handleSyncDocuments}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Cloud className="h-3.5 w-3.5" />
                  <span>{syncingCloud ? 'Syncing...' : `Sync Documents (${documents.length})`}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectGoogle}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={syncingCloud}
                onClick={handleConnectGoogle}
                className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Cloud className="h-3.5 w-3.5 text-blue-600" />
                <span>{syncingCloud ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>
        </div>

        {firebaseUser && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-slate-200 rounded p-3 space-y-2">
              <p className="text-xs font-medium text-slate-700">Synced Document Summaries ({cloudDocs.length})</p>
              {cloudDocs.length === 0 ? (
                <p className="text-xs text-slate-500">No document summaries synced yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {cloudDocs.map((d) => (
                    <li key={d.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-800 truncate">{d.filename}</p>
                        <p className="text-slate-500 font-mono truncate">
                          {d.invoiceNumber ?? 'null'} · {d.status}
                          {d.total !== null ? ` · ${d.total.toFixed(2)} ${d.currency ?? ''}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${d.filename} from cloud`}
                        onClick={async () => {
                          if (!firebaseUser) return;
                          setError(null);
                          try {
                            await deleteSyncedDocument(firebaseUser.uid, d.id);
                            setCloudDocs((prev) => prev.filter((item) => item.id !== d.id));
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to remove document from cloud.');
                          }
                        }}
                        className="text-slate-400 hover:text-red-600 p-1 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border border-slate-200 rounded p-3 space-y-2">
              <p className="text-xs font-medium text-slate-700">Saved Evaluation Runs ({cloudRuns.length})</p>
              {cloudRuns.length === 0 ? (
                <p className="text-xs text-slate-500">No cloud evaluation runs recorded yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {cloudRuns.map((r) => (
                    <li key={r.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-800 truncate">{r.datasetName}</span>
                      <span className="font-mono text-slate-600 shrink-0">
                        {r.fieldAccuracy}% field · {r.successRate}% ok
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Deliverable Repository Architecture Summary */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">Production Repository Deliverables Included</h3>
        <p className="text-xs text-slate-600">
          Alongside this live preview runtime, the repository includes the complete Django + DRF + Celery + PostgreSQL/pgvector backend (<code className="font-mono">backend/</code>), Next.js App Router frontend (<code className="font-mono">frontend/</code>), Nginx + Gunicorn Docker Compose configuration (<code className="font-mono">docker-compose.yml</code>, <code className="font-mono">docker-compose.prod.yml</code>), automated pytest suite (<code className="font-mono">backend/tests/</code>), and full architecture, ER, evaluation, and Ubuntu VPS deployment documentation (<code className="font-mono">docs/</code>, <code className="font-mono">README.md</code>).
        </p>
      </div>
    </div>
  );
}
