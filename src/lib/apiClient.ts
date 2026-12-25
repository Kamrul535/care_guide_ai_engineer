import type {
  CrossVerificationItem,
  DashboardStatsResponse,
  DocumentDetailResponse,
  DocumentListItem,
  EvaluationRun,
  ExtractedInvoice,
  Organization,
  ProcessingJobItem,
  User,
  ValidationErrorRecord,
} from '../types/api';

// In-memory JWT token store (never persisted in localStorage/sessionStorage)
let accessToken: string | null = null;
let refreshToken: string | null = null;

export function setAuthTokens(access: string | null, refresh: string | null): void {
  accessToken = access;
  refreshToken = refresh;
}

export function getAccessToken(): string | null {
  return accessToken;
}

async function safeParseJson<T>(res: Response): Promise<{ ok: true; data: T } | { ok: false; text: string }> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const raw = await res.text();
  if (!raw) {
    return { ok: true, data: undefined as T };
  }
  if (!contentType.includes('application/json') && raw.trimStart().startsWith('<')) {
    return { ok: false, text: raw };
  }
  try {
    return { ok: true, data: JSON.parse(raw) as T };
  } catch {
    return { ok: false, text: raw };
  }
}

async function refreshAccessToken(): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const res = await fetch('/api/auth/refresh/', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: refreshToken }),
    });
    if (!res.ok) {
      setAuthTokens(null, null);
      return false;
    }
    const parsed = await safeParseJson<{ access: string; refresh: string }>(res);
    if (!parsed.ok) return false;
    setAuthTokens(parsed.data.access, parsed.data.refresh);
    return true;
  } catch {
    return false;
  }
}

async function fetchWithRetry(url: string, init: RequestInit, maxNetworkRetries = 2): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxNetworkRetries; attempt += 1) {
    try {
      return await fetch(url, { ...init, credentials: 'same-origin' });
    } catch (err) {
      lastError = err;
      if (attempt < maxNetworkRetries) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
  }
  const rawMsg = lastError instanceof Error ? lastError.message : '';
  if (/failed to fetch|networkerror|load failed/i.test(rawMsg)) {
    throw new Error('Unable to reach the server (network error or server restart). Please refresh the page and retry.');
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

async function apiFetch<T>(url: string, init: RequestInit = {}, retryOn401 = true, retryHtml = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetchWithRetry(url, { ...init, headers });
  if (res.status === 401 && retryOn401 && refreshToken) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return apiFetch<T>(url, init, false, retryHtml);
    }
  }

  const parsed = await safeParseJson<T & { detail?: string }>(res);

  // If gateway momentarily returned HTML during a server reload, retry GET once
  const method = (init.method || 'GET').toUpperCase();
  if (!parsed.ok && retryHtml && method === 'GET') {
    await new Promise((r) => setTimeout(r, 700));
    return apiFetch<T>(url, init, retryOn401, false);
  }

  if (!res.ok) {
    if (parsed.ok && parsed.data && typeof parsed.data === 'object' && 'detail' in parsed.data && parsed.data.detail) {
      throw new Error(String(parsed.data.detail));
    }
    throw new Error(
      res.status === 504 || res.status === 502
        ? `Server request timed out or reloaded (HTTP ${res.status}). Please retry.`
        : `Request failed (HTTP ${res.status}).`
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }
  if (!parsed.ok) {
    throw new Error('Unexpected HTML response from server instead of JSON. Please refresh or retry.');
  }
  return parsed.data;
}

export const api = {
  login: async (email: string, password: string) => {
    const data = await apiFetch<{ user: User; access: string; refresh: string }>('/api/auth/login/', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthTokens(data.access, data.refresh);
    return data.user;
  },

  register: async (payload: {
    email: string;
    password: string;
    full_name: string;
    organization_name: string;
  }) => {
    const data = await apiFetch<{ user: User; access: string; refresh: string }>('/api/auth/register/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setAuthTokens(data.access, data.refresh);
    return data.user;
  },

  logout: async () => {
    if (refreshToken) {
      await fetch('/api/auth/logout/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: refreshToken }),
      }).catch(() => {});
    }
    setAuthTokens(null, null);
  },

  getMe: () => apiFetch<{ user: User; organization: Organization }>('/api/auth/me/'),

  updateOrgSettings: (payload: Partial<Pick<Organization, 'rounding_tolerance_cents' | 'max_upload_mb' | 'pdf_batch_size'>>) =>
    apiFetch<Organization>('/api/organization/settings/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getDashboardStats: () => apiFetch<DashboardStatsResponse>('/api/dashboard/statistics/'),

  uploadDocuments: (files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    return apiFetch<{
      uploaded: Array<{
        accepted: boolean;
        document_id?: string;
        job_id?: string;
        filename: string;
        file_type?: string;
        duplicate_warning?: string | null;
        error?: string;
      }>;
    }>('/api/documents/upload/', { method: 'POST', body: form });
  },

  listDocuments: (params?: { status?: string; q?: string }) => {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString();
    return apiFetch<{ count: number; results: DocumentListItem[] }>(`/api/documents/${qs ? `?${qs}` : ''}`);
  },

  getDocument: (id: string) => apiFetch<DocumentDetailResponse>(`/api/documents/${id}/`),

  fetchDocumentPreviewBlobUrl: async (id: string): Promise<string> => {
    const headers = new Headers();
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    const res = await fetchWithRetry(`/api/documents/${id}/preview/`, { headers });
    if (!res.ok) throw new Error('Unable to load document preview.');
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  deleteDocument: (id: string) => apiFetch<void>(`/api/documents/${id}/`, { method: 'DELETE' }),

  reprocessDocument: (id: string) =>
    apiFetch<{ document_id: string; job_id: string; status: string }>(`/api/documents/${id}/reprocess/`, {
      method: 'POST',
    }),

  listJobs: () => apiFetch<{ results: ProcessingJobItem[] }>('/api/processing/'),

  getExtraction: (id: string) =>
    apiFetch<{
      invoice: ExtractedInvoice;
      corrections: Array<{
        id: string;
        field_name: string;
        old_value: string | null;
        new_value: string | null;
        reason: string | null;
        corrected_by_email: string | null;
        created_at: string;
      }>;
    }>(`/api/documents/${id}/extraction/`),

  saveExtractionCorrections: (id: string, payload: Record<string, unknown>) =>
    apiFetch<{ invoice: ExtractedInvoice; validation_issues: ValidationErrorRecord[] }>(
      `/api/documents/${id}/extraction/`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  getValidation: (id: string) =>
    apiFetch<{ document: { id: string; status: string }; issues: ValidationErrorRecord[] }>(
      `/api/documents/${id}/validation/`
    ),

  revalidateDocument: (id: string) =>
    apiFetch<{ requires_manual_review: boolean; issues: ValidationErrorRecord[] }>(
      `/api/documents/${id}/validate/`,
      { method: 'POST' }
    ),

  listReviews: () => apiFetch<{ results: Array<Record<string, unknown>> }>('/api/reviews/'),

  approveReview: (documentId: string) =>
    apiFetch<{ status: string }>(`/api/reviews/${documentId}/approve/`, { method: 'POST', body: '{}' }),

  listVerifications: () => apiFetch<{ results: CrossVerificationItem[] }>('/api/verification/'),

  getVerification: (id: string) => apiFetch<CrossVerificationItem>(`/api/verification/${id}/`),

  verifyPdfToPdf: (primaryDocumentId: string, targetDocumentIds: string[]) =>
    apiFetch<{ verifications: CrossVerificationItem[] }>('/api/verification/pdf-pdf/', {
      method: 'POST',
      body: JSON.stringify({
        primary_document_id: primaryDocumentId,
        target_document_ids: targetDocumentIds,
      }),
    }),

  verifyPdfToExcel: (pdfDocumentId: string, excelDocumentId: string, columnMapping: Record<string, string>) =>
    apiFetch<CrossVerificationItem>('/api/verification/pdf-excel/', {
      method: 'POST',
      body: JSON.stringify({
        pdf_document_id: pdfDocumentId,
        excel_document_id: excelDocumentId,
        column_mapping: columnMapping,
      }),
    }),

  keywordSearch: (params: Record<string, string>) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v.trim()) sp.set(k, v.trim());
    });
    return apiFetch<{ mode: string; count: number; results: DocumentListItem[] }>(
      `/api/search/keyword/?${sp.toString()}`
    );
  },

  semanticSearch: (query: string, filters?: { currency?: string; supplier?: string }) =>
    apiFetch<{ mode: string; disclaimer?: string; results: DocumentListItem[] }>('/api/search/semantic/', {
      method: 'POST',
      body: JSON.stringify({ query, ...filters }),
    }),

  listEvaluationRuns: () => apiFetch<{ runs: EvaluationRun[] }>('/api/evaluation/'),

  runEvaluation: () => apiFetch<EvaluationRun>('/api/evaluation/run/', { method: 'POST', body: '{}' }),
};
