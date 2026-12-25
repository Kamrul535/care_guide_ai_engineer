import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { DocumentListItem, EvaluationRun } from '../types/api';
import { handleFirestoreError, OperationType } from './firestoreErrors';

// Verbatim bounds synchronized with firebase-blueprint.json & firestore.rules
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const MAX_DISPLAY_NAME = 120;
const MAX_EMAIL = 254;
const MAX_PHOTO_URL = 512;
const MAX_FILENAME = 255;
const MAX_INVOICE_NUMBER = 120;
const MAX_SUPPLIER_NAME = 200;
const MAX_CURRENCY = 10;
const MAX_DATASET_NAME = 160;
const MAX_SYNC_BATCH = 25;

const ALLOWED_FILE_TYPES = new Set(['pdf', 'image', 'spreadsheet']);
const ALLOWED_STATUSES = new Set([
  'UPLOADED',
  'QUEUED',
  'EXTRACTING',
  'AI_PROCESSING',
  'VALIDATING',
  'INDEXING',
  'NEEDS_REVIEW',
  'COMPLETED',
  'APPROVED',
  'FAILED',
]);

function clampString(val: string | null | undefined, maxLen: number): string | null {
  if (val === null || val === undefined) return null;
  const trimmed = val.trim();
  return trimmed.slice(0, maxLen);
}

function normalizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (!cleaned || !SAFE_ID_REGEX.test(cleaned)) {
    throw new Error('Invalid document identifier for cloud sync.');
  }
  return cleaned;
}

export interface CloudDocumentSummary {
  id: string;
  ownerId: string;
  filename: string;
  fileType: 'pdf' | 'image' | 'spreadsheet';
  status: string;
  invoiceNumber: string | null;
  supplierName: string | null;
  currency: string | null;
  total: number | null;
  confidenceScore: number | null;
}

export interface CloudEvaluationSummary {
  id: string;
  ownerId: string;
  datasetName: string;
  totalSamples: number;
  fieldAccuracy: number;
  invoiceAccuracy: number;
  validationAccuracy: number;
  avgProcessingMs: number;
  successRate: number;
  failureRate: number;
}

export async function ensureUserProfile(user: FirebaseUser): Promise<void> {
  const uid = normalizeId(user.uid);
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  try {
    const snap = await getDoc(ref);
    const displayName = clampString(user.displayName || user.email?.split('@')[0] || 'User', MAX_DISPLAY_NAME) || 'User';
    const email = clampString(user.email, MAX_EMAIL);
    const photoUrl = clampString(user.photoURL, MAX_PHOTO_URL);

    if (!snap.exists()) {
      if (!email || email.length < 3) {
        throw new Error('Verified Google email is required to initialize a cloud workspace profile.');
      }
      await setDoc(ref, {
        uid,
        email,
        displayName,
        photoUrl: photoUrl ?? null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      if (existing.displayName !== displayName || (existing.photoUrl ?? null) !== (photoUrl ?? null)) {
        await updateDoc(ref, {
          displayName,
          photoUrl: photoUrl ?? null,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncDocumentSummaries(user: FirebaseUser, docs: DocumentListItem[]): Promise<number> {
  const uid = normalizeId(user.uid);
  await ensureUserProfile(user);

  const bounded = docs.slice(0, MAX_SYNC_BATCH);
  let synced = 0;

  for (const d of bounded) {
    const docId = normalizeId(d.id);
    const path = `workspaces/${uid}/documents/${docId}`;
    const ref = doc(db, 'workspaces', uid, 'documents', docId);
    const fileType = ALLOWED_FILE_TYPES.has(d.file_type) ? d.file_type : 'pdf';
    const status = ALLOWED_STATUSES.has(d.status) ? d.status : 'UPLOADED';
    const filename = clampString(d.filename, MAX_FILENAME) || 'document';
    const confidence =
      typeof d.confidence_score === 'number' && Number.isFinite(d.confidence_score)
        ? Math.max(0, Math.min(1, d.confidence_score))
        : null;
    const total = typeof d.total === 'number' && Number.isFinite(d.total) ? d.total : null;

    try {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          id: docId,
          ownerId: uid,
          filename,
          fileType,
          status,
          invoiceNumber: clampString(d.invoice_number, MAX_INVOICE_NUMBER),
          supplierName: clampString(d.supplier_name, MAX_SUPPLIER_NAME),
          currency: clampString(d.currency, MAX_CURRENCY),
          total,
          confidenceScore: confidence,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          filename,
          status,
          invoiceNumber: clampString(d.invoice_number, MAX_INVOICE_NUMBER),
          supplierName: clampString(d.supplier_name, MAX_SUPPLIER_NAME),
          currency: clampString(d.currency, MAX_CURRENCY),
          total,
          confidenceScore: confidence,
          updatedAt: serverTimestamp(),
        });
      }
      synced += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return synced;
}

export async function listSyncedDocuments(uidRaw: string): Promise<CloudDocumentSummary[]> {
  const uid = normalizeId(uidRaw);
  const path = `workspaces/${uid}/documents`;
  try {
    const q = query(collection(db, 'workspaces', uid, 'documents'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        id: String(data.id ?? docSnap.id),
        ownerId: String(data.ownerId ?? uid),
        filename: String(data.filename ?? ''),
        fileType: (ALLOWED_FILE_TYPES.has(String(data.fileType)) ? data.fileType : 'pdf') as
          | 'pdf'
          | 'image'
          | 'spreadsheet',
        status: String(data.status ?? 'UPLOADED'),
        invoiceNumber: data.invoiceNumber ? String(data.invoiceNumber) : null,
        supplierName: data.supplierName ? String(data.supplierName) : null,
        currency: data.currency ? String(data.currency) : null,
        total: typeof data.total === 'number' ? data.total : null,
        confidenceScore: typeof data.confidenceScore === 'number' ? data.confidenceScore : null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteSyncedDocument(uidRaw: string, docIdRaw: string): Promise<void> {
  const uid = normalizeId(uidRaw);
  const docId = normalizeId(docIdRaw);
  const path = `workspaces/${uid}/documents/${docId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', uid, 'documents', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveEvaluationRunToCloud(user: FirebaseUser, run: EvaluationRun): Promise<void> {
  const uid = normalizeId(user.uid);
  const runId = normalizeId(run.id);
  await ensureUserProfile(user);

  const path = `workspaces/${uid}/evaluationRuns/${runId}`;
  try {
    const clampPct = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));
    await setDoc(doc(db, 'workspaces', uid, 'evaluationRuns', runId), {
      id: runId,
      ownerId: uid,
      datasetName: clampString(run.dataset_name, MAX_DATASET_NAME) || 'evaluation-dataset',
      totalSamples: Math.max(0, Math.min(100000, Number.isFinite(run.total_samples) ? run.total_samples : 0)),
      fieldAccuracy: clampPct(run.field_accuracy),
      invoiceAccuracy: clampPct(run.invoice_accuracy),
      validationAccuracy: clampPct(run.validation_accuracy),
      avgProcessingMs: Math.max(0, Number.isFinite(run.avg_processing_ms) ? run.avg_processing_ms : 0),
      successRate: clampPct(run.success_rate),
      failureRate: clampPct(run.failure_rate),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCloudEvaluationRuns(uidRaw: string): Promise<CloudEvaluationSummary[]> {
  const uid = normalizeId(uidRaw);
  const path = `workspaces/${uid}/evaluationRuns`;
  try {
    const q = query(collection(db, 'workspaces', uid, 'evaluationRuns'), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: String(d.id ?? docSnap.id),
        ownerId: String(d.ownerId ?? uid),
        datasetName: String(d.datasetName ?? ''),
        totalSamples: Number(d.totalSamples ?? 0),
        fieldAccuracy: Number(d.fieldAccuracy ?? 0),
        invoiceAccuracy: Number(d.invoiceAccuracy ?? 0),
        validationAccuracy: Number(d.validationAccuracy ?? 0),
        avgProcessingMs: Number(d.avgProcessingMs ?? 0),
        successRate: Number(d.successRate ?? 0),
        failureRate: Number(d.failureRate ?? 0),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
