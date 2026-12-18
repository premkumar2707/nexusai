import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Firestore Security Rules & Blueprint Invariants (Dirty Dozen Verification)', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
  const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

  const getRules = () => {
    const activePath = fs.existsSync(rulesPath) ? rulesPath : draftPath;
    return fs.readFileSync(activePath, 'utf-8');
  };

  it('enforces rules_version 2 and global default-deny catch-all at top', () => {
    const rules = getRules();
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toContain('match /{document=**}');
    expect(rules).toContain('allow read, write: if false;');
  });

  it('covers every collection declared in firebase-blueprint.json', () => {
    const rules = getRules();
    const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8'));
    const paths = Object.keys(blueprint.firestore);
    expect(paths.length).toBeGreaterThanOrEqual(9);
    expect(rules).toContain('match /users/{userId}');
    expect(rules).toContain('match /userDirectory/{userId}');
    expect(rules).toContain('match /exams/{examId}');
    expect(rules).toContain('match /questions/{questionId}');
    expect(rules).toContain('match /attempts/{attemptId}');
    expect(rules).toContain('match /proctorLogs/{logId}');
    expect(rules).toContain('match /studyPlans/{planId}');
    expect(rules).toContain('match /materials/{materialId}');
    expect(rules).toContain('match /notifications/{notificationId}');
    expect(rules).toContain('match /auditLogs/{logId}');
  });

  it('blocks self-role escalation and email spoofing (Dirty Dozen #1, #2, #3)', () => {
    const rules = getRules();
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain("incoming().role == 'student'");
    expect(rules).toContain('incoming().role == existing().role');
  });

  it('enforces PII isolation on /users and forbids blanket signed-in reads (Dirty Dozen #4)', () => {
    const rules = getRules();
    expect(rules).not.toMatch(/allow\s+(read|get|list):\s*if\s+isSignedIn\(\);/);
    expect(rules).toContain('allow get: if isSignedIn() && isValidId(userId) && (isOwner(userId) || isAdmin());');
  });

  it('prevents shadow/ghost fields via hasAll + hasOnly blueprints and affectedKeys (Dirty Dozen #5)', () => {
    const rules = getRules();
    expect(rules).toContain('data.keys().hasAll(');
    expect(rules).toContain('data.keys().hasOnly(');
    expect(rules).toContain('incoming().diff(existing()).affectedKeys().hasOnly(');
  });

  it('gates student access to published exams and subcollection questions via Master Gate (Dirty Dozen #6, #7, #8)', () => {
    const rules = getRules();
    expect(rules).toContain("resource.data.status == 'published' || isFacultyOrAdmin()");
    expect(rules).toContain("get(/databases/$(database)/documents/exams/$(examId)).data.status == 'published'");
  });

  it('enforces attempt ownership, terminal state locking, and immutable proctor/audit logs (Dirty Dozen #9, #10, #11)', () => {
    const rules = getRules();
    expect(rules).toContain("existing().status == 'in_progress'");
    expect(rules).toContain('incoming().studentId == request.auth.uid');
    expect(rules).toContain('allow update: if false;');
  });

  it('enforces path ID hardening and server-side request.time temporal integrity (Dirty Dozen #12)', () => {
    const rules = getRules();
    expect(rules).toContain("id.matches('^[a-zA-Z0-9_\\\\-]+$')");
    expect(rules).toContain('incoming().createdAt == request.time');
    expect(rules).toContain('incoming().updatedAt == request.time');
  });
});
