# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Every path not explicitly matched is denied (`allow read, write: if false`).
2. **PII Isolation (`/users/{userId}`)**: User profiles containing `email` are readable and writable only by `request.auth.uid == userId`. Collection listing (`allow list`) is strictly forbidden.
3. **Workspace Ownership (`/workspaces/{userId}/...`)**: Every document summary and evaluation run requires:
   - Authenticated, email-verified user for writes (`request.auth.token.email_verified == true`)
   - Path `userId == request.auth.uid`
   - Parent `/users/{userId}` document exists (Master Gate relational sync)
   - `data.ownerId == request.auth.uid` (immutable on update)
4. **Immutable Audit Logs**: `/workspaces/{userId}/evaluationRuns/{runId}` records cannot be updated or deleted once created.
5. **Path & Size Hardening**: Every ID matches `^[a-zA-Z0-9_\-]+$` (max 128 chars) on single-doc operations. Every string enforces maxLength limits synchronized verbatim with `firebase-blueprint.json`.
6. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time`.
7. **Zero Shadow Fields**: `create` enforces `hasAll` + `hasOnly`; `update` enforces `isValid[Entity](incoming())` and `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Malicious Payloads (Must All Return `PERMISSION_DENIED`)
1. **Cross-Tenant Profile Read**: User B calls `get /users/userA`.
2. **PII Enumeration**: Any user calls `list /users`.
3. **Identity Spoofing on Create**: User A writes `/users/userA` with `uid: "userB"`.
4. **Ghost/Shadow Field Injection**: User A writes `/workspaces/userA/documents/doc1` with extra key `isAdmin: true`.
5. **ID Poisoning**: User A writes `/workspaces/userA/documents/` + `"a".repeat(200)` or `"bad id!@#"`.
6. **Unverified Email Write**: User with `email_verified: false` attempts to create a document summary.
7. **Client Timestamp Tampering**: User A creates `/workspaces/userA/documents/doc1` with `createdAt: Timestamp(2020-01-01)`.
8. **Orphaned Workspace Write**: User A without an existing `/users/userA` doc attempts to create `/workspaces/userA/documents/doc1`.
9. **Owner Reassignment on Update**: User A updates `ownerId` from `"userA"` to `"userB"` on `/workspaces/userA/documents/doc1`.
10. **Value Poisoning on Update**: User A updates whitelisted key `status` to `"HACKED"` or `total` to `"not-a-number"`.
11. **Terminal Audit Log Mutation**: User A tries to `update` or `delete` `/workspaces/userA/evaluationRuns/run1`.
12. **Blanket Cross-Tenant Query**: User B calls `list /workspaces/userA/documents` without owning `userA`.
