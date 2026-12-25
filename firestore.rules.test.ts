import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number; pattern?: string }> }>;
  firestore: Record<string, unknown>;
};

test('Firestore rules enforce default-deny catch-all and rules_version 2', () => {
  assert.match(rules, /^rules_version = '2';/);
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('Every blueprint collection has an explicit match block and no blanket reads', () => {
  for (const collectionPath of Object.keys(blueprint.firestore)) {
    assert.ok(rules.includes(`match ${collectionPath}`), `Missing match block for ${collectionPath}`);
  }
  assert.doesNotMatch(rules, /allow (read|list|get): if isSignedIn\(\);/);
});

test('Dirty Dozen security invariants are encoded in firestore.rules', () => {
  // 1 & 2. Profile PII isolation & list blocked
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*?allow list: if false;/);
  // 3. Identity spoofing check
  assert.match(rules, /data\.uid == request\.auth\.uid/);
  assert.match(rules, /data\.ownerId == request\.auth\.uid/);
  // 4. Shadow field guard (hasAll + hasOnly)
  assert.match(rules, /hasAll\(/);
  assert.match(rules, /hasOnly\(/);
  // 5. ID poisoning regex guard
  assert.match(rules, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
  // 6. Verified email required on writes
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  // 7. Server timestamp enforcement
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  // 8. Parent user existence check (Master Gate)
  assert.match(rules, /hasUserProfile\(userId\)/);
  // 9. Owner immutability on update
  assert.match(rules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  // 10. Validation helper wraps update blocks
  assert.match(rules, /allow update: if isVerified\(\)\s*&& isValidSyncedDocument\(incoming\(\)\)/);
  assert.match(rules, /allow update: if isVerified\(\)\s*&& isValidUserProfile\(incoming\(\)\)/);
  // 11. Terminal immutable audit log
  assert.match(rules, /match \/workspaces\/\{userId\}\/evaluationRuns\/\{runId\}[\s\S]*?allow update, delete: if false;/);
  // 12. Scoped list query check
  assert.match(rules, /allow list: if isOwner\(userId\)\s*&& existing\(\)\.ownerId == request\.auth\.uid;/);
});

test('Blueprint maxLength bounds are enforced verbatim in rules', () => {
  assert.ok(rules.includes(`size() <= ${blueprint.entities.UserProfile.properties.displayName.maxLength}`));
  assert.ok(rules.includes(`size() <= ${blueprint.entities.UserProfile.properties.email.maxLength}`));
  assert.ok(rules.includes(`size() <= ${blueprint.entities.SyncedDocument.properties.filename.maxLength}`));
  assert.ok(rules.includes(`size() <= ${blueprint.entities.EvaluationRunRecord.properties.datasetName.maxLength}`));
});
