-- ============================================================================
-- ExamNexus AI — Supabase Seed Data (Clearly Tagged with is_demo = TRUE)
-- Run AFTER 001_examnexus_schema.sql in the Supabase SQL Editor.
-- Safe to re-run (uses ON CONFLICT DO NOTHING).
-- ============================================================================

INSERT INTO public.users (uid, email, display_name, role, department)
VALUES
  ('demo_admin_uid', 'admin.demo@examnexus.edu', 'Dr. Elena Vance (Demo Admin)', 'admin', 'Academic Governance'),
  ('demo_faculty_uid', 'faculty.demo@examnexus.edu', 'Prof. Marcus Chen (Demo Faculty)', 'faculty', 'Computer Science'),
  ('demo_student_uid', 'student.demo@examnexus.edu', 'Aarav Patel (Demo Student)', 'student', 'Computer Science')
ON CONFLICT (uid) DO NOTHING;

INSERT INTO public.exams (
  id, title, subject, description, duration_minutes, passing_score,
  difficulty, status, shuffle_questions, shuffle_options, proctoring_enabled,
  negative_marking, results_published, is_demo, created_by, creator_name,
  question_count, total_points
)
VALUES (
  'exam_demo_distributed_systems',
  '[DEMO] Distributed Systems & Fault Tolerance Comprehensive',
  'Computer Science',
  'Seeded enterprise demonstration exam covering consensus, replication, CAP tradeoffs, and idempotency across all 6 question formats.',
  45,
  65,
  'advanced',
  'published',
  TRUE,
  FALSE,
  TRUE,
  0.25,
  TRUE,
  TRUE,
  'demo_faculty_uid',
  'Prof. Marcus Chen (Demo Faculty)',
  6,
  65
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.questions (
  id, exam_id, prompt, type, options, correct_index, correct_indices,
  correct_answer_text, explanation, topic, section, difficulty, bloom_level,
  points, order_index, ai_generated, source_document, source_page, is_demo, created_by
)
VALUES
  (
    'q_demo_1', 'exam_demo_distributed_systems',
    'Under the CAP theorem, when a network partition occurs in a replicated datastore, which two properties must a designer trade off?',
    'mcq',
    '["Latency and Durability","Linearizable Consistency and Availability","Encryption and Throughput","Sharding and Normalization"]'::jsonb,
    1, '[]'::jsonb, 'Linearizable Consistency and Availability',
    'During a network partition (P), nodes cannot synchronize synchronously without rejecting requests, forcing a tradeoff between Consistency (C) and Availability (A).',
    'CAP Theorem & Replication', 'Section A · Distributed Theory', 'medium', 'understand',
    10, 0, FALSE, 'Distributed_Systems_Notes.pdf', 'Page 2', TRUE, 'demo_faculty_uid'
  ),
  (
    'q_demo_2', 'exam_demo_distributed_systems',
    'Select ALL properties guaranteed by the Raft consensus protocol under a non-Byzantine crash-fault model with a strict majority quorum.',
    'multi_select',
    '["Election Safety (at most one leader per term)","Log Matching across identical index and term","Zero-latency cross-region writes without quorum","State Machine Safety for committed log entries"]'::jsonb,
    -1, '[0,1,3]'::jsonb, 'Election Safety; Log Matching; State Machine Safety',
    'Raft guarantees Election Safety, Log Matching, Leader Completeness, and State Machine Safety, while requiring quorum round-trips.',
    'Consensus Protocols (Raft)', 'Section A · Distributed Theory', 'hard', 'analyze',
    15, 1, FALSE, 'Distributed_Systems_Notes.pdf', 'Page 4', TRUE, 'demo_faculty_uid'
  ),
  (
    'q_demo_3', 'exam_demo_distributed_systems',
    'True or False: Making an HTTP payment endpoint idempotent ensures that retrying the same request with an identical idempotency key does not double-charge the customer.',
    'true_false',
    '["True","False"]'::jsonb,
    0, '[]'::jsonb, 'True',
    'Idempotency guarantees that repeated identical operations produce the same resulting state as a single execution.',
    'Fault Tolerance & Idempotency', 'Section B · Reliability Patterns', 'easy', 'remember',
    5, 2, FALSE, 'Distributed_Systems_Notes.pdf', 'Page 6', TRUE, 'demo_faculty_uid'
  ),
  (
    'q_demo_4', 'exam_demo_distributed_systems',
    'In a 5-node Raft cluster, what is the minimum number of nodes that must acknowledge a log entry to form a quorum?',
    'fill_blank',
    '[]'::jsonb,
    -1, '[]'::jsonb, '3',
    'A strict majority quorum for N = 5 nodes is floor(N/2) + 1 = 3 nodes.',
    'Consensus Protocols (Raft)', 'Section B · Reliability Patterns', 'easy', 'apply',
    5, 3, FALSE, 'Distributed_Systems_Notes.pdf', 'Page 5', TRUE, 'demo_faculty_uid'
  ),
  (
    'q_demo_5', 'exam_demo_distributed_systems',
    'Briefly explain why Lamport logical clocks cannot by themselves determine whether two events are concurrent without inspecting causal history.',
    'short_answer',
    '[]'::jsonb,
    -1, '[]'::jsonb,
    'Lamport timestamps satisfy A -> B implies L(A) < L(B), but the converse does not hold; L(A) < L(B) does not prove causality, whereas vector clocks capture exact causal ordering.',
    'Lamport clocks provide a partial order homomorphism; vector clocks are needed to detect true concurrency.',
    'Logical Time & Ordering', 'Section C · Written Synthesis', 'medium', 'evaluate',
    10, 4, FALSE, 'Distributed_Systems_Notes.pdf', 'Page 8', TRUE, 'demo_faculty_uid'
  ),
  (
    'q_demo_6', 'exam_demo_distributed_systems',
    'Design an offline-resilient examination answer autosave pipeline. Detail client buffering, idempotent retries, conflict resolution, and server-authoritative submission locking.',
    'descriptive',
    '[]'::jsonb,
    -1, '[]'::jsonb,
    'Key rubric points: local durable buffer (localStorage/IndexedDB), monotonic revision timestamps, idempotent upsert API, reconnection sync queue, and server-enforced terminal submission lock.',
    'Combines client-side durability with server-authoritative state machine transitions.',
    'Fault Tolerance & Idempotency', 'Section C · Written Synthesis', 'hard', 'create',
    20, 5, FALSE, 'Distributed_Systems_Notes.pdf', 'Page 10', TRUE, 'demo_faculty_uid'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.study_materials (
  id, title, subject, file_name, mime_type, size_bytes, page_count,
  extracted_text, chunks, uploaded_by, uploader_name, is_demo
)
VALUES (
  'mat_demo_distributed_notes',
  '[DEMO] Distributed Systems & Consensus Lecture Notes',
  'Computer Science',
  'Distributed_Systems_Notes.pdf',
  'application/pdf',
  4280,
  4,
  'Chapter 1: CAP Theorem states that in the presence of a network partition, a distributed datastore must choose between linearizable consistency and high availability. Chapter 2: Raft Consensus elects a single leader per term using majority quorums (floor(N/2) + 1) and guarantees Election Safety, Log Matching, and State Machine Safety. Chapter 3: Idempotency keys prevent duplicate side effects during network retries. Chapter 4: Lamport clocks preserve happens-before ordering, while vector clocks detect concurrent events.',
  '[{"page":"Page 1-2","excerpt":"CAP Theorem requires choosing between linearizable consistency and availability during partitions."},{"page":"Page 3-4","excerpt":"Raft guarantees Election Safety, Log Matching, and State Machine Safety with majority quorums."}]'::jsonb,
  'demo_faculty_uid',
  'Prof. Marcus Chen (Demo Faculty)',
  TRUE
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.notifications (
  id, recipient_id, recipient_role, title, message, category, created_by, creator_name
)
VALUES (
  'notif_demo_welcome',
  'all',
  'all',
  '[DEMO] Welcome to ExamNexus AI Supabase Environment',
  'Seeded curriculum, all 6 question formats, and lecture materials are ready for end-to-end testing.',
  'announcement',
  'demo_admin_uid',
  'Dr. Elena Vance (Demo Admin)'
)
ON CONFLICT (id) DO NOTHING;
