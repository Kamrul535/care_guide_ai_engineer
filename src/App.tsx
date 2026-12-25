import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  FileText,
  GitCompare,
  LayoutDashboard,
  LogOut,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { AuthView } from './components/AuthView';
import { CrossVerifyView } from './components/CrossVerifyView';
import { DashboardView } from './components/DashboardView';
import { DocumentInspector } from './components/DocumentInspector';
import { SearchView } from './components/SearchView';
import { SettingsEvaluationView } from './components/SettingsEvaluationView';
import { StatusLabel } from './components/StatusLabel';
import { UploadView } from './components/UploadView';
import { auth, signOutFirebase } from './firebase';
import { api } from './lib/apiClient';
import type { DashboardStatsResponse, DocumentListItem, ProcessingJobItem, User } from './types/api';

type NavTab = 'dashboard' | 'upload' | 'documents' | 'processing' | 'reviews' | 'verification' | 'search' | 'settings';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStatsResponse | null>(null);
  const [documents, setDocuments] = useState<DocumentListItem[]>([]);
  const [jobs, setJobs] = useState<ProcessingJobItem[]>([]);
  const [reviews, setReviews] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [statsRes, docsRes, jobsRes, revRes] = await Promise.all([
        api.getDashboardStats(),
        api.listDocuments(),
        api.listJobs(),
        api.listReviews(),
      ]);
      setStats(statsRes);
      setDocuments(docsRes.results);
      setJobs(jobsRes.results);
      setReviews(revRes.results);
    } catch {
      // handled per route if needed
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshWorkspace();
    }
  }, [user, refreshWorkspace]);

  // Poll real backend processing statuses only while jobs are active
  useEffect(() => {
    if (!user) return;
    const hasActive = jobs.some((j) =>
      ['UPLOADED', 'QUEUED', 'EXTRACTING', 'AI_PROCESSING', 'VALIDATING', 'INDEXING'].includes(j.status)
    );
    if (!hasActive) return;

    const timer = setInterval(() => {
      void refreshWorkspace();
    }, 1500);
    return () => clearInterval(timer);
  }, [user, jobs, refreshWorkspace]);

  if (!user) {
    return <AuthView onAuthenticated={setUser} googleEmail={firebaseUser?.email ?? null} />;
  }

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard; count?: number }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'upload', label: 'Upload', icon: Upload },
    { id: 'documents', label: 'Documents', icon: FileText, count: documents.length },
    { id: 'processing', label: 'Processing Jobs', icon: Activity, count: stats?.summary.active_jobs },
    { id: 'reviews', label: 'Validation Review', icon: AlertTriangle, count: reviews.length },
    { id: 'verification', label: 'Cross Verification', icon: GitCompare },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'settings', label: 'Settings & Eval', icon: Settings },
  ];

  const openDocument = (docId: string) => {
    setSelectedDocId(docId);
    setActiveTab('documents');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Workspace Sidebar */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 shrink-0 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 block">DocLedger AI</span>
          <span className="text-xs text-slate-500 block mt-0.5 truncate">{user.email}</span>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id && !selectedDocId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedDocId(null);
                  setActiveTab(item.id);
                }}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.count !== undefined && item.count > 0 && (
                  <span className="font-mono tabular-nums text-slate-500">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 hidden lg:block">
          <button
            type="button"
            onClick={async () => {
              await Promise.allSettled([api.logout(), signOutFirebase()]);
              setUser(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-6">
          <div className="text-xs text-slate-500 truncate">
            <span>Workspace</span>
            <span className="mx-2">/</span>
            <span className="font-medium text-slate-900">
              {selectedDocId ? 'Document Inspector' : navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSelectedDocId(null);
                setActiveTab('upload');
              }}
              className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0"
            >
              Upload Documents
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {selectedDocId ? (
            <DocumentInspector
              documentId={selectedDocId}
              onBack={() => setSelectedDocId(null)}
              onChanged={() => void refreshWorkspace()}
            />
          ) : activeTab === 'dashboard' ? (
            <DashboardView
              stats={stats}
              loading={loading}
              onRefresh={() => void refreshWorkspace()}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
            />
          ) : activeTab === 'upload' ? (
            <UploadView
              onUploaded={() => void refreshWorkspace()}
              onGoToJobs={() => setActiveTab('processing')}
            />
          ) : activeTab === 'documents' ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Document Ledger</h2>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Click any processed file to inspect raw OCR text, extracted invoice JSON, and line items.
                  </p>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Filename</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Type</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Invoice #</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Supplier</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Total</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Conf</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Status</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {documents.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                            No documents uploaded yet. Go to Upload to ingest files.
                          </td>
                        </tr>
                      ) : (
                        documents.map((doc) => (
                          <tr key={doc.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-medium">
                              <button
                                type="button"
                                onClick={() => openDocument(doc.id)}
                                className="text-blue-600 hover:underline text-left"
                              >
                                {doc.filename}
                              </button>
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-600 uppercase">{doc.file_type}</td>
                            <td className="px-4 py-3 font-mono text-slate-700">{doc.invoice_number ?? 'null'}</td>
                            <td className="px-4 py-3 text-slate-700">{doc.supplier_name ?? 'null'}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                              {doc.total !== null ? `${doc.total.toFixed(2)} ${doc.currency || ''}` : 'null'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                              {doc.confidence_score !== null ? `${Math.round(doc.confidence_score * 100)}%` : '—'}
                            </td>
                            <td className="px-4 py-3">
                              <StatusLabel status={doc.status} />
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  await api.deleteDocument(doc.id);
                                  void refreshWorkspace();
                                }}
                                aria-label={`Delete ${doc.filename}`}
                                className="text-slate-400 hover:text-red-600 p-1"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeTab === 'processing' ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Background Processing Queue</h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  Live stage progress across file parsing, OCR, AI extraction, deterministic validation, and embedding indexing.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Document</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Stage</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Progress</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Attempts</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Error</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {jobs.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                            No processing jobs recorded yet.
                          </td>
                        </tr>
                      ) : (
                        jobs.map((job) => (
                          <tr key={job.id}>
                            <td className="px-4 py-3 font-medium">
                              <button
                                type="button"
                                onClick={() => openDocument(job.document_id)}
                                className="text-blue-600 hover:underline"
                              >
                                {job.filename}
                              </button>
                            </td>
                            <td className="px-4 py-3">
                              <StatusLabel status={job.stage} />
                            </td>
                            <td className="px-4 py-3 w-44">
                              <div className="flex items-center gap-2">
                                <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full ${job.status === 'FAILED' ? 'bg-red-600' : 'bg-blue-600'}`}
                                    style={{ width: `${job.progress_pct}%` }}
                                  />
                                </div>
                                <span className="font-mono tabular-nums text-slate-600">{job.progress_pct}%</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                              {job.attempts}
                            </td>
                            <td className="px-4 py-3 text-red-700 max-w-xs truncate">{job.error_message ?? '—'}</td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  await api.reprocessDocument(job.document_id);
                                  void refreshWorkspace();
                                }}
                                className="text-blue-600 hover:underline font-medium whitespace-nowrap"
                              >
                                Reprocess
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeTab === 'reviews' ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Validation Review Queue</h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  Invoices flagged for missing fields, arithmetic mismatches, uncertain OCR values, or duplicate risk.
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Document</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Invoice #</th>
                        <th className="px-4 py-3 text-left font-medium text-slate-700">Supplier</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Total</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Open Issues</th>
                        <th className="px-4 py-3 text-right font-medium text-slate-700">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reviews.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                            No documents currently require manual review.
                          </td>
                        </tr>
                      ) : (
                        reviews.map((rev) => (
                          <tr key={String(rev.document_id)} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-medium text-slate-900">{String(rev.filename)}</td>
                            <td className="px-4 py-3 font-mono text-slate-700">{String(rev.invoice_number ?? 'null')}</td>
                            <td className="px-4 py-3 text-slate-700">{String(rev.supplier_name ?? 'null')}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                              {rev.total !== null ? `${Number(rev.total).toFixed(2)} ${String(rev.currency ?? '')}` : 'null'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700 font-semibold">
                              {String(rev.issue_count)}
                            </td>
                            <td className="px-4 py-3 text-right space-x-3">
                              <button
                                type="button"
                                onClick={() => openDocument(String(rev.document_id))}
                                className="text-blue-600 hover:underline font-medium"
                              >
                                Inspect & Correct
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : activeTab === 'verification' ? (
            <CrossVerifyView documents={documents} />
          ) : activeTab === 'search' ? (
            <SearchView onSelectDocument={openDocument} />
          ) : (
            <SettingsEvaluationView firebaseUser={firebaseUser} authReady={authReady} documents={documents} />
          )}
        </main>
      </div>
    </div>
  );
}
