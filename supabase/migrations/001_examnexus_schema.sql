-- ============================================================================
-- ExamNexus AI — Full v2 PostgreSQL / Supabase Schema Migration (001)
-- Mirrors the live application data model with Row-Level Security (RLS)
-- Ready to run directly in the Supabase SQL Editor or via `supabase db push`
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enumerations (idempotent creation)
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('student', 'faculty', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE exam_difficulty AS ENUM ('foundational', 'intermediate', 'advanced');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE exam_status AS ENUM ('draft', 'pending_approval', 'published', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE question_type AS ENUM (
    'mcq',
    'multi_select',
    'true_false',
    'fill_blank',
    'short_answer',
    'descriptive'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE question_difficulty AS ENUM ('easy', 'medium', 'hard');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE bloom_level AS ENUM ('remember', 'understand', 'apply', 'analyze', 'evaluate', 'create');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE attempt_status AS ENUM ('in_progress', 'submitted', 'graded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE proctor_severity AS ENUM ('info', 'warning', 'critical');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_category AS ENUM ('exam', 'result', 'announcement', 'proctor', 'adaptive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================================
-- Core Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  role user_role NOT NULL DEFAULT 'student',
  department TEXT NOT NULL DEFAULT 'Computer Science',
  srn TEXT DEFAULT '',
  section TEXT DEFAULT 'Section A',
  photo_url TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.exams (
  id TEXT PRIMARY KEY DEFAULT ('exam_' || replace(gen_random_uuid()::text, '-', '')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 240),
  passing_score INTEGER NOT NULL CHECK (passing_score BETWEEN 1 AND 100),
  difficulty exam_difficulty NOT NULL DEFAULT 'intermediate',
  status exam_status NOT NULL DEFAULT 'draft',
  shuffle_questions BOOLEAN NOT NULL DEFAULT TRUE,
  shuffle_options BOOLEAN NOT NULL DEFAULT FALSE,
  proctoring_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  negative_marking NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (negative_marking BETWEEN 0 AND 2),
  results_published BOOLEAN NOT NULL DEFAULT TRUE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT NOT NULL REFERENCES public.users(uid) ON DELETE RESTRICT,
  creator_name TEXT NOT NULL,
  question_count INTEGER NOT NULL DEFAULT 0,
  total_points INTEGER NOT NULL DEFAULT 0,
  approval_notes TEXT DEFAULT '',
  approved_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.questions (
  id TEXT PRIMARY KEY DEFAULT ('q_' || replace(gen_random_uuid()::text, '-', '')),
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 3 AND 2000),
  type question_type NOT NULL DEFAULT 'mcq',
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_index INTEGER NOT NULL DEFAULT -1,
  correct_indices JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_answer_text TEXT NOT NULL DEFAULT '',
  accepted_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  explanation TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT 'Core Assessment',
  difficulty question_difficulty NOT NULL DEFAULT 'medium',
  bloom_level bloom_level NOT NULL DEFAULT 'apply',
  points INTEGER NOT NULL DEFAULT 10 CHECK (points BETWEEN 1 AND 100),
  order_index INTEGER NOT NULL DEFAULT 0,
  ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
  source_document TEXT DEFAULT '',
  source_page TEXT DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT NOT NULL REFERENCES public.users(uid) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.attempts (
  id TEXT PRIMARY KEY DEFAULT ('att_' || replace(gen_random_uuid()::text, '-', '')),
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  exam_title TEXT NOT NULL,
  exam_subject TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  student_name TEXT NOT NULL,
  status attempt_status NOT NULL DEFAULT 'in_progress',
  time_spent_seconds INTEGER NOT NULL DEFAULT 0 CHECK (time_spent_seconds >= 0),
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  score NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
  passed BOOLEAN NOT NULL DEFAULT FALSE,
  topic_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  integrity_events_count INTEGER NOT NULL DEFAULT 0,
  tab_switches INTEGER NOT NULL DEFAULT 0,
  adaptive_summary TEXT NOT NULL DEFAULT '',
  manual_review_pending BOOLEAN NOT NULL DEFAULT FALSE,
  override_reason TEXT DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.proctor_logs (
  id TEXT PRIMARY KEY DEFAULT ('plog_' || replace(gen_random_uuid()::text, '-', '')),
  attempt_id TEXT NOT NULL REFERENCES public.attempts(id) ON DELETE CASCADE,
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  student_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  severity proctor_severity NOT NULL DEFAULT 'info',
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.study_plans (
  id TEXT PRIMARY KEY DEFAULT ('plan_' || replace(gen_random_uuid()::text, '-', '')),
  student_id TEXT NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  exam_id TEXT NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  exam_title TEXT NOT NULL,
  summary TEXT NOT NULL,
  weak_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
  strong_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommendations JSONB NOT NULL DEFAULT '[]'::jsonb,
  tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  target_score INTEGER NOT NULL DEFAULT 85 CHECK (target_score BETWEEN 1 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.study_materials (
  id TEXT PRIMARY KEY DEFAULT ('mat_' || replace(gen_random_uuid()::text, '-', '')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
  subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 2 AND 80),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes BETWEEN 0 AND 10485760),
  page_count INTEGER NOT NULL DEFAULT 1 CHECK (page_count BETWEEN 1 AND 500),
  extracted_text TEXT NOT NULL DEFAULT '',
  chunks JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_by TEXT NOT NULL REFERENCES public.users(uid) ON DELETE RESTRICT,
  uploader_name TEXT NOT NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY DEFAULT ('notif_' || replace(gen_random_uuid()::text, '-', '')),
  recipient_id TEXT NOT NULL DEFAULT 'all',
  recipient_role TEXT NOT NULL DEFAULT 'all',
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 140),
  message TEXT NOT NULL CHECK (char_length(message) <= 600),
  category notification_category NOT NULL DEFAULT 'announcement',
  read_by JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT NOT NULL REFERENCES public.users(uid) ON DELETE RESTRICT,
  creator_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY DEFAULT ('audit_' || replace(gen_random_uuid()::text, '-', '')),
  actor_id TEXT NOT NULL REFERENCES public.users(uid) ON DELETE RESTRICT,
  actor_name TEXT NOT NULL,
  actor_role user_role NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Performance Indexes
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_exams_status ON public.exams(status);
CREATE INDEX IF NOT EXISTS idx_exams_demo ON public.exams(is_demo);
CREATE INDEX IF NOT EXISTS idx_questions_exam_id ON public.questions(exam_id, order_index);
CREATE INDEX IF NOT EXISTS idx_attempts_student ON public.attempts(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON public.attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_pending ON public.attempts(manual_review_pending) WHERE manual_review_pending = TRUE;
CREATE INDEX IF NOT EXISTS idx_proctor_logs_attempt ON public.proctor_logs(attempt_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_materials_subject ON public.study_materials(subject);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON public.notifications(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- ============================================================================
-- Updated-At Trigger
-- ============================================================================
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_updated ON public.users;
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_exams_updated ON public.exams;
CREATE TRIGGER trg_exams_updated BEFORE UPDATE ON public.exams
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_attempts_updated ON public.attempts;
CREATE TRIGGER trg_attempts_updated BEFORE UPDATE ON public.attempts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_study_plans_updated ON public.study_plans;
CREATE TRIGGER trg_study_plans_updated BEFORE UPDATE ON public.study_plans
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================================
-- Row-Level Security (RLS) Helpers & Policies (Supabase Auth Ready)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS user_role LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role FROM public.users WHERE uid = auth.uid()::text LIMIT 1;
$$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proctor_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Users: self read/update (cannot self-escalate role); admin manages all
DROP POLICY IF EXISTS users_select_self_or_admin ON public.users;
CREATE POLICY users_select_self_or_admin ON public.users
  FOR SELECT USING (uid = auth.uid()::text OR public.current_user_role() = 'admin');

DROP POLICY IF EXISTS users_insert_self_student ON public.users;
CREATE POLICY users_insert_self_student ON public.users
  FOR INSERT WITH CHECK (uid = auth.uid()::text AND role = 'student');

DROP POLICY IF EXISTS users_update_self_or_admin ON public.users;
CREATE POLICY users_update_self_or_admin ON public.users
  FOR UPDATE USING (uid = auth.uid()::text OR public.current_user_role() = 'admin')
  WITH CHECK (
    public.current_user_role() = 'admin'
    OR (uid = auth.uid()::text AND role = (SELECT role FROM public.users WHERE uid = auth.uid()::text))
  );

-- Exams: students read published only; faculty/admin read & write
DROP POLICY IF EXISTS exams_select_published_or_staff ON public.exams;
CREATE POLICY exams_select_published_or_staff ON public.exams
  FOR SELECT USING (status = 'published' OR public.current_user_role() IN ('faculty', 'admin'));

DROP POLICY IF EXISTS exams_write_staff ON public.exams;
CREATE POLICY exams_write_staff ON public.exams
  FOR ALL USING (public.current_user_role() IN ('faculty', 'admin'))
  WITH CHECK (public.current_user_role() IN ('faculty', 'admin'));

-- Questions: gated by parent exam published status or staff role
DROP POLICY IF EXISTS questions_select_published_or_staff ON public.questions;
CREATE POLICY questions_select_published_or_staff ON public.questions
  FOR SELECT USING (
    public.current_user_role() IN ('faculty', 'admin')
    OR EXISTS (SELECT 1 FROM public.exams e WHERE e.id = questions.exam_id AND e.status = 'published')
  );

DROP POLICY IF EXISTS questions_write_staff ON public.questions;
CREATE POLICY questions_write_staff ON public.questions
  FOR ALL USING (public.current_user_role() IN ('faculty', 'admin'))
  WITH CHECK (public.current_user_role() IN ('faculty', 'admin'));

-- Attempts: students own their attempts; faculty/admin can read & grade
DROP POLICY IF EXISTS attempts_select_owner_or_staff ON public.attempts;
CREATE POLICY attempts_select_owner_or_staff ON public.attempts
  FOR SELECT USING (student_id = auth.uid()::text OR public.current_user_role() IN ('faculty', 'admin'));

DROP POLICY IF EXISTS attempts_insert_owner ON public.attempts;
CREATE POLICY attempts_insert_owner ON public.attempts
  FOR INSERT WITH CHECK (student_id = auth.uid()::text AND status = 'in_progress');

DROP POLICY IF EXISTS attempts_update_owner_or_staff ON public.attempts;
CREATE POLICY attempts_update_owner_or_staff ON public.attempts
  FOR UPDATE USING (
    (student_id = auth.uid()::text AND status = 'in_progress')
    OR public.current_user_role() IN ('faculty', 'admin')
  );

-- Proctor Logs: append-only by student owner; read by owner/staff
DROP POLICY IF EXISTS proctor_select_owner_or_staff ON public.proctor_logs;
CREATE POLICY proctor_select_owner_or_staff ON public.proctor_logs
  FOR SELECT USING (student_id = auth.uid()::text OR public.current_user_role() IN ('faculty', 'admin'));

DROP POLICY IF EXISTS proctor_insert_owner ON public.proctor_logs;
CREATE POLICY proctor_insert_owner ON public.proctor_logs
  FOR INSERT WITH CHECK (student_id = auth.uid()::text);

-- Study Plans: owner full access; staff read
DROP POLICY IF EXISTS plans_owner_all ON public.study_plans;
CREATE POLICY plans_owner_all ON public.study_plans
  FOR ALL USING (student_id = auth.uid()::text OR public.current_user_role() IN ('faculty', 'admin'))
  WITH CHECK (student_id = auth.uid()::text);

-- Study Materials: signed-in read; faculty/admin manage
DROP POLICY IF EXISTS materials_select_auth ON public.study_materials;
CREATE POLICY materials_select_auth ON public.study_materials
  FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS materials_write_staff ON public.study_materials;
CREATE POLICY materials_write_staff ON public.study_materials
  FOR ALL USING (public.current_user_role() IN ('faculty', 'admin'))
  WITH CHECK (public.current_user_role() IN ('faculty', 'admin'));

-- Notifications: direct recipient, broadcast, or admin
DROP POLICY IF EXISTS notifications_select_target ON public.notifications;
CREATE POLICY notifications_select_target ON public.notifications
  FOR SELECT USING (
    recipient_id = auth.uid()::text
    OR recipient_id = 'all'
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS notifications_write_staff ON public.notifications;
CREATE POLICY notifications_write_staff ON public.notifications
  FOR INSERT WITH CHECK (public.current_user_role() IN ('faculty', 'admin') OR recipient_id = auth.uid()::text);

DROP POLICY IF EXISTS notifications_update_read ON public.notifications;
CREATE POLICY notifications_update_read ON public.notifications
  FOR UPDATE USING (recipient_id = auth.uid()::text OR recipient_id = 'all');

-- Audit Logs: immutable; admin read, verified append
DROP POLICY IF EXISTS audit_select_admin ON public.audit_logs;
CREATE POLICY audit_select_admin ON public.audit_logs
  FOR SELECT USING (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS audit_insert_auth ON public.audit_logs;
CREATE POLICY audit_insert_auth ON public.audit_logs
  FOR INSERT WITH CHECK (actor_id = auth.uid()::text);
