import { useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingAuthView } from './components/LandingAuthView.tsx';
import { WorkspaceShell } from './components/WorkspaceShell.tsx';
import { StudentPortal } from './components/StudentPortal.tsx';
import { FacultyPortal } from './components/FacultyPortal.tsx';
import { AdminPortal } from './components/AdminPortal.tsx';
import { ExamTakingRoom } from './components/ExamTakingRoom.tsx';
import type { Exam } from './types/examnexus.ts';

function ExamNexusApp() {
  const { firebaseUser, isDemoSession, profile, authReady, activePortal } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [activeExam, setActiveExam] = useState<Exam | null>(null);
  const [studentRefresh, setStudentRefresh] = useState(0);

  if (!authReady) {
    return (
      <div className="min-h-screen liquid-canvas flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
      </div>
    );
  }

  if ((!firebaseUser && !isDemoSession) || !profile) {
    return <LandingAuthView />;
  }

  if (activeExam) {
    return (
      <ExamTakingRoom
        exam={activeExam}
        student={profile}
        onExit={() => {
          setActiveExam(null);
          setStudentRefresh((n) => n + 1);
        }}
      />
    );
  }

  return (
    <WorkspaceShell activeTab={activeTab} onTabChange={setActiveTab}>
      {activePortal === 'student' && (
        <StudentPortal
          profile={profile}
          activeTab={activeTab}
          onLaunchExam={(exam) => setActiveExam(exam)}
          onTabChange={setActiveTab}
          refreshSignal={studentRefresh}
        />
      )}
      {activePortal === 'faculty' && (
        <FacultyPortal profile={profile} activeTab={activeTab} />
      )}
      {activePortal === 'admin' && <AdminPortal profile={profile} activeTab={activeTab} />}
    </WorkspaceShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ThemeProvider>
          <AuthProvider>
            <ExamNexusApp />
          </AuthProvider>
        </ThemeProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
