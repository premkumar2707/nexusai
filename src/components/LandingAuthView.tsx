import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  GraduationCap,
  KeyRound,
  Lock,
  Mail,
  Shield,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  claimDemoPasswords,
  fetchDemoAuthStatus,
  type DemoAuthStatus,
} from '../lib/api-client.ts';
import {
  getRingImageUrl,
  RING_CHAPTERS,
  RING_PICTURES,
} from '../lib/infinite-ring-data.ts';
import {
  WebGLInfiniteZoomEngine,
  type RingEngineSnapshot,
} from '../lib/webgl-infinite-zoom.ts';
import type { UserRole } from '../types/examnexus.ts';

const RULER_MAX_M = 240;
const RULER_TICKS = Array.from({ length: 25 }, (_, i) => i * 10); // 0, 10, ..., 240

export function LandingAuthView() {
  const { signInWithGoogle, signInWithDemoRole, signInWithEmail, signingIn, authError } =
    useAuth();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WebGLInfiniteZoomEngine | null>(null);

  const [loadProgress, setLoadProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [loaderGone, setLoaderGone] = useState(false);

  const [ringState, setRingState] = useState<RingEngineSnapshot>({
    t: 4.02,
    dominantIndex: 4,
    nextIndex: 5,
    chapterIndex: 0,
    heightMeters: 234,
    speed: 0.022,
    paused: false,
    ready: false,
    loadProgress: 0,
    hasInteracted: false,
  });

  // Next card subtle fade on picture change
  const [cardSwapOpacity, setCardSwapOpacity] = useState(1);
  const [shownNextIdx, setShownNextIdx] = useState(5);
  const cardTimerRef = useRef<number | null>(null);

  // Portal Access Auth Modal
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState<'demo' | 'email' | 'setup'>('demo');
  const [demoStatus, setDemoStatus] = useState<DemoAuthStatus | null>(null);
  const [email, setEmail] = useState('admin.demo@examnexus.edu');
  const [password, setPassword] = useState('');

  // First-run password claim state
  const [adminPwd, setAdminPwd] = useState('');
  const [facultyPwd, setFacultyPwd] = useState('');
  const [studentPwd, setStudentPwd] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimMessage, setClaimMessage] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);

  // Mount WebGL 2 Endless Zoom Ring Engine
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WebGLInfiniteZoomEngine(canvas, {
      onLoadProgress: (p) => setLoadProgress(p),
      onReady: () => {
        setReady(true);
        window.setTimeout(() => setLoaderGone(true), 700);
      },
      onStateChange: (snap) => setRingState(snap),
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Lock WebGL wheel/drag/key events while Auth Modal is open
  useEffect(() => {
    engineRef.current?.setInputLocked(authModalOpen);
  }, [authModalOpen]);

  // Close modal on Escape
  useEffect(() => {
    if (!authModalOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAuthModalOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [authModalOpen]);

  // Chapter transition is driven smoothly via AnimatePresence keyed by ringState.chapterIndex

  // Quick fade when NEXT picture card changes
  useEffect(() => {
    if (ringState.nextIndex === shownNextIdx) return;
    if (cardTimerRef.current !== null) window.clearTimeout(cardTimerRef.current);
    setCardSwapOpacity(0);
    const nextTarget = ringState.nextIndex;
    cardTimerRef.current = window.setTimeout(() => {
      setShownNextIdx(nextTarget);
      setCardSwapOpacity(1);
    }, 150);
    return () => {
      if (cardTimerRef.current !== null) window.clearTimeout(cardTimerRef.current);
    };
  }, [ringState.nextIndex, shownNextIdx]);

  // Load demo auth status
  useEffect(() => {
    void fetchDemoAuthStatus()
      .then((status) => setDemoStatus(status))
      .catch(() => null);
  }, []);

  const openPortalModal = (tab: 'demo' | 'email' | 'setup' = 'demo', presetEmail?: string) => {
    setAuthTab(tab);
    if (presetEmail) setEmail(presetEmail);
    setAuthModalOpen(true);
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    await signInWithEmail(email.trim(), password);
  };

  const handleClaimPasswords = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaiming(true);
    setClaimError(null);
    setClaimMessage(null);
    try {
      const res = await claimDemoPasswords({
        adminPassword: adminPwd,
        facultyPassword: facultyPwd,
        studentPassword: studentPwd,
      });
      setClaimMessage(res.message);
      setAdminPwd('');
      setFacultyPwd('');
      setStudentPwd('');
      const refreshed = await fetchDemoAuthStatus().catch(() => null);
      if (refreshed) setDemoStatus(refreshed);
      setAuthTab('email');
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : 'Unable to save demo passwords.');
    } finally {
      setClaiming(false);
    }
  };

  const chapter = RING_CHAPTERS[ringState.chapterIndex] || RING_CHAPTERS[0];
  const nextPic = RING_PICTURES[shownNextIdx] || RING_PICTURES[5];
  const heightRounded = Math.round(ringState.heightMeters);
  const rulerDotPct = Math.max(0, Math.min(100, (ringState.heightMeters / RULER_MAX_M) * 100));

  const roleCards: Array<{
    role: UserRole;
    title: string;
    email: string;
    subtitle: string;
    accent: string;
    icon: React.ReactNode;
  }> = [
    {
      role: 'admin',
      title: 'Demo Admin',
      email: 'admin.demo@examnexus.edu',
      subtitle: 'Approve faculty exams, section-wise student & faculty directory, Supabase sync',
      accent: 'text-blue-300 border-blue-400/25 hover:border-blue-400/50',
      icon: <Shield className="w-5 h-5 text-blue-300" />,
    },
    {
      role: 'faculty',
      title: 'Demo Faculty',
      email: 'faculty.demo@examnexus.edu',
      subtitle: 'Drag-drop PDF question synthesis, submit for Admin approval, live proctoring',
      accent: 'text-violet-300 border-violet-400/25 hover:border-violet-400/50',
      icon: <BookOpen className="w-5 h-5 text-violet-300" />,
    },
    {
      role: 'student',
      title: 'Demo Student',
      email: 'student.demo@examnexus.edu',
      subtitle: 'Take timed exams, drop PDFs for multi-format drills, SRN digital QR ID pass',
      accent: 'text-cyan-300 border-cyan-400/25 hover:border-cyan-400/50',
      icon: <GraduationCap className="w-5 h-5 text-cyan-300" />,
    },
  ];

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#0e1628] font-editorial select-none">
      {/* Full-Viewport Single-Pass WebGL 2 Infinite Zoom Canvas */}
      <canvas
        ref={canvasRef}
        className="fixed inset-0 z-0 w-full h-full block touch-none"
        aria-label="Endless sky-to-world architectural dive"
      />

      {/* Top & Bottom Legibility Shades */}
      <div
        className="fixed inset-0 z-10 pointer-events-none"
        style={{
          background:
            'linear-gradient(to bottom, rgba(8,14,26,0.36) 0%, rgba(8,14,26,0) 24%), linear-gradient(to top, rgba(6,10,20,0.52) 0%, rgba(6,10,20,0) 44%)',
        }}
      />

      {/* TOP NAVIGATION BAR */}
      <header
        className="surface-dark fixed top-0 left-0 right-0 z-20 pointer-events-none"
        style={{
          paddingTop: '30px',
          paddingLeft: '6.5vw',
          paddingRight: '6.5vw',
          opacity: ready ? 1 : 0,
          transform: ready ? 'translateY(0)' : 'translateY(16px)',
          transition:
            'opacity 0.9s cubic-bezier(0.16, 1, 0.3, 1) 0.15s, transform 0.9s cubic-bezier(0.16, 1, 0.3, 1) 0.15s',
        }}
      >
        <div className="relative flex items-center justify-between">
          {/* Left Navigation Links (hidden below 760px) */}
          <nav
            className="hidden min-[760px]:flex items-center pointer-events-auto text-[13px] font-medium text-white"
            style={{ gap: 'clamp(18px, 3vw, 52px)' }}
            aria-label="Primary portal navigation"
          >
            <button
              type="button"
              onClick={() => openPortalModal('demo', 'student.demo@examnexus.edu')}
              className="ring-nav-link cursor-pointer"
            >
              Student Portal
            </button>
            <button
              type="button"
              onClick={() => openPortalModal('demo', 'faculty.demo@examnexus.edu')}
              className="ring-nav-link cursor-pointer"
            >
              Faculty Studio
            </button>
          </nav>

          {/* Centered Wordmark (Marcellus) */}
          <div className="mx-auto min-[760px]:mx-0 min-[760px]:absolute min-[760px]:left-1/2 min-[760px]:-translate-x-1/2 text-center pointer-events-auto">
            <button
              type="button"
              onClick={() => openPortalModal('demo')}
              className="cursor-pointer group focus:outline-none"
              aria-label="Open ExamNexus AI Portal Access"
            >
              <span
                className="font-wordmark block leading-none text-white"
                style={{
                  fontSize: 'clamp(30px, 3.1vw, 46px)',
                  letterSpacing: '0.2em',
                  paddingLeft: '0.2em',
                }}
              >
                EXAMNEXUS
              </span>
              <span
                className="block mt-1.5 text-[10px] font-semibold uppercase text-white/90"
                style={{ letterSpacing: '0.42em', paddingLeft: '0.42em' }}
              >
                AI · SMART EDUCATION
              </span>
            </button>
          </div>

          {/* Right Navigation Links (hidden below 760px) */}
          <nav
            className="hidden min-[760px]:flex items-center pointer-events-auto text-[13px] font-medium text-white"
            style={{ gap: 'clamp(18px, 3vw, 52px)' }}
            aria-label="Workspace actions"
          >
            <button
              type="button"
              onClick={() => openPortalModal('demo', 'admin.demo@examnexus.edu')}
              className="ring-nav-link cursor-pointer"
            >
              Admin Governance
            </button>
            <button
              type="button"
              onClick={() => openPortalModal('email')}
              className="ring-nav-link cursor-pointer"
            >
              Sign In
            </button>
          </nav>

          {/* Compact Sign In Trigger on Small Screens (<760px) */}
          <button
            type="button"
            onClick={() => openPortalModal('demo')}
            className="min-[760px]:hidden absolute right-0 top-1/2 -translate-y-1/2 pointer-events-auto px-3.5 py-1.5 rounded-full bg-white/15 backdrop-blur-md border border-white/25 text-xs font-medium text-white cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </header>

      {/* BOTTOM-LEFT CHAPTER LABEL, WORLD STEPPER & TWO-LINE HEADLINE */}
      <section
        className="surface-dark fixed z-20 pointer-events-none left-[20px] right-[20px] bottom-[126px] min-[760px]:right-auto min-[760px]:left-[4.2vw] min-[760px]:bottom-[clamp(26px,5.4vh,56px)] max-w-[92vw]"
        style={{
          opacity: ready ? 1 : 0,
          transform: ready ? 'translateY(0)' : 'translateY(16px)',
          transition:
            'opacity 0.95s cubic-bezier(0.16, 1, 0.3, 1) 0.3s, transform 0.95s cubic-bezier(0.16, 1, 0.3, 1) 0.3s',
        }}
      >
        <div>
          {/* Interactive Study World Stage Selector (clickable or driven by scroll) */}
          <div className="flex items-center gap-1.5 mb-3 pointer-events-auto">
            {RING_CHAPTERS.map((ch) => {
              const active = ch.index === ringState.chapterIndex;
              return (
                <button
                  key={ch.index}
                  type="button"
                  onClick={() => engineRef.current?.jumpToChapter(ch.index)}
                  title={`${ch.label}: ${ch.line1} ${ch.line2}`}
                  aria-label={`Jump to stage ${ch.label}`}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    active
                      ? 'w-7 bg-white shadow-[0_0_10px_rgba(255,255,255,0.8)]'
                      : 'w-2 bg-white/40 hover:bg-white/75'
                  }`}
                />
              );
            })}
            <span className="ml-2 text-[10px] font-mono text-white/90 tabular-nums drop-shadow">
              0{ringState.chapterIndex + 1} / 0{RING_CHAPTERS.length}
            </span>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={chapter.index}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              {/* Hairline + Chapter Label */}
              <div className="flex items-center gap-3.5 mb-2.5 whitespace-nowrap">
                <span className="inline-block w-[28px] h-px bg-white/90 shrink-0" />
                <span
                  className="text-[12px] font-semibold uppercase text-white whitespace-nowrap drop-shadow"
                  style={{ letterSpacing: '0.26em' }}
                >
                  {chapter.label}
                </span>
              </div>

              {/* Two-Line Education Headline */}
              <h1
                className="font-editorial font-bold text-white text-[clamp(32px,8.5vw,48px)] min-[760px]:text-[clamp(44px,6.1vw,104px)]"
                style={{
                  lineHeight: 1.0,
                  letterSpacing: '-0.03em',
                  textShadow: '0 4px 28px rgba(0,0,0,0.45)',
                }}
              >
                <span className="block">{chapter.line1}</span>
                <span className="block">{chapter.line2}</span>
              </h1>
            </motion.div>
          </AnimatePresence>
        </div>
      </section>

      {/* BOTTOM-RIGHT FLOATING WHITE CARDS (NEXT + HEIGHT) */}
      <section
        className="fixed z-20 pointer-events-auto left-[20px] right-[20px] bottom-[20px] flex items-stretch gap-[10px] min-[760px]:left-auto min-[760px]:right-[4.2vw] min-[760px]:bottom-[clamp(26px,5.4vh,56px)] min-[760px]:gap-[16px]"
        style={{
          opacity: ready ? 1 : 0,
          transform: ready ? 'translateY(0)' : 'translateY(16px)',
          transition:
            'opacity 0.95s cubic-bezier(0.16, 1, 0.3, 1) 0.45s, transform 0.95s cubic-bezier(0.16, 1, 0.3, 1) 0.45s',
        }}
      >
        {/* Card 1: NEXT Picture Preview (click gives +1.5 speed push) */}
        <button
          type="button"
          onClick={() => engineRef.current?.pushSpeed(1.5, true)}
          className="ring-card relative flex-1 min-w-0 min-[760px]:flex-none min-[760px]:min-w-[270px] p-3 min-[760px]:p-3.5 flex items-center gap-3 min-[760px]:gap-3.5 text-left cursor-pointer"
          aria-label={`Dive forward to ${nextPic.title}`}
        >
          <img
            src={getRingImageUrl(nextPic.index, 512)}
            alt={nextPic.title}
            className="w-[64px] h-[52px] min-[760px]:w-[96px] min-[760px]:h-[74px] rounded-[13px] object-cover shrink-0 bg-[#0d1420]"
            loading="eager"
          />
          <div
            className="min-w-0 flex-1 pr-0 min-[760px]:pr-7"
            style={{
              opacity: cardSwapOpacity,
              transition: 'opacity 0.16s ease',
            }}
          >
            <span
              className="block text-[10px] font-semibold uppercase text-[#9aa1ad]"
              style={{ letterSpacing: '0.22em' }}
            >
              NEXT
            </span>
            <span className="block text-[15px] font-semibold text-[#121418] truncate mt-0.5 leading-snug">
              {nextPic.title}
            </span>
            <span className="block text-[11px] text-[#6b7280] truncate mt-0.5">
              {nextPic.cardLine}
            </span>
          </div>

          {/* 24px black round arrow button top-right (hidden below 760px) */}
          <span
            aria-hidden="true"
            className="hidden min-[760px]:inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#121418] text-white absolute top-3.5 right-3.5"
          >
            <ArrowRight className="w-3.5 h-3.5 ring-card-arrow" />
          </span>
        </button>

        {/* Card 2: Learning Elevation Readout */}
        <div className="ring-card shrink-0 px-4 py-3 min-[760px]:px-6 min-[760px]:py-4 flex flex-col justify-center min-w-[118px] min-[760px]:min-w-[146px]">
          <div className="flex items-baseline gap-1 leading-none">
            <span className="text-[28px] min-[760px]:text-[34px] font-semibold text-[#121418] tabular-nums tracking-tight">
              {heightRounded}
            </span>
            <span className="text-sm font-medium text-[#6b7280]">pts</span>
          </div>
          <span className="block text-[11px] min-[760px]:text-[12px] text-[#6b7280] mt-1.5 whitespace-nowrap">
            study elevation
          </span>
        </div>
      </section>

      {/* RIGHT-EDGE VERTICAL HEIGHT RULER (0m to 240m, hidden below 760px) */}
      <aside
        aria-label={`Elevation ${heightRounded} metres above sea level`}
        className="surface-dark hidden min-[760px]:block fixed z-20 pointer-events-none"
        style={{
          right: '2.1vw',
          top: '18vh',
          bottom: '30vh',
          opacity: ready ? 1 : 0,
          transform: ready ? 'translateY(0)' : 'translateY(16px)',
          transition:
            'opacity 1s cubic-bezier(0.16, 1, 0.3, 1) 0.6s, transform 1s cubic-bezier(0.16, 1, 0.3, 1) 0.6s',
        }}
      >
        <div className="relative h-full w-14 flex justify-end">
          {/* 1px white vertical rail at 55% opacity */}
          <div className="relative h-full w-px bg-white/55">
            {RULER_TICKS.map((meters) => {
              const isMajor = meters % 60 === 0;
              const bottomPct = (meters / RULER_MAX_M) * 100;
              return (
                <div
                  key={meters}
                  className="absolute right-0 flex items-center"
                  style={{ bottom: `${bottomPct}%`, transform: 'translateY(50%)' }}
                >
                  {isMajor && (
                    <span className="mr-2.5 text-[10px] font-medium text-white/80 tabular-nums whitespace-nowrap">
                      {meters} m
                    </span>
                  )}
                  <span
                    className={`block h-px bg-white/75 ${isMajor ? 'w-3' : 'w-1.5 opacity-60'}`}
                  />
                </div>
              );
            })}

            {/* 11px white glowing dot tracking height smoothly */}
            <span
              className="absolute left-1/2 w-[11px] h-[11px] rounded-full bg-white"
              style={{
                bottom: `${rulerDotPct}%`,
                transform: 'translate(-50%, 50%)',
                boxShadow:
                  '0 0 14px 3px rgba(255, 224, 166, 0.85), 0 0 4px 1px rgba(255, 255, 255, 0.95)',
              }}
            />
          </div>
        </div>
      </aside>

      {/* BOTTOM-CENTER SCROLL HINT (hidden below 980px, fades away on first interaction) */}
      <div
        className="surface-dark hidden min-[980px]:flex fixed left-1/2 -translate-x-1/2 z-20 pointer-events-none flex-col items-center gap-2.5"
        style={{
          bottom: 'clamp(26px, 5.4vh, 56px)',
          opacity: ready && !ringState.hasInteracted ? 1 : 0,
          transform: ready && !ringState.hasInteracted ? 'translate(-50%, 0)' : 'translate(-50%, 10px)',
          transition: 'opacity 0.65s ease, transform 0.65s ease',
        }}
      >
        <div className="w-[20px] h-[32px] rounded-full border border-white/85 flex justify-center pt-[6px]">
          <span className="w-[3px] h-[3px] rounded-full bg-white ring-mouse-dot" />
        </div>
        <span
          className="text-[11px] font-semibold uppercase text-white/90 whitespace-nowrap"
          style={{ letterSpacing: '0.3em' }}
        >
          SCROLL TO EXPLORE
        </span>
      </div>

      {/* FULL-SCREEN LOADER */}
      {!loaderGone && (
        <div
          className="surface-dark fixed inset-0 z-40 bg-[#0e1628] flex flex-col items-center justify-center gap-6"
          style={{
            opacity: ready ? 0 : 1,
            pointerEvents: ready ? 'none' : 'auto',
            transition: 'opacity 1s ease',
          }}
        >
          <div className="text-center">
            <span
              className="font-wordmark block text-[40px] leading-none text-white"
              style={{ letterSpacing: '0.2em', paddingLeft: '0.2em' }}
            >
              EXAMNEXUS
            </span>
            <span
              className="block mt-2 text-[10px] font-semibold uppercase text-white/60"
              style={{ letterSpacing: '0.42em', paddingLeft: '0.42em' }}
            >
              AI · SMART EDUCATION
            </span>
          </div>
          <div className="w-[160px] h-px bg-white/15 overflow-hidden relative">
            <div
              className="absolute inset-y-0 left-0 bg-white"
              style={{
                width: `${Math.round(loadProgress * 100)}%`,
                transition: 'width 0.18s ease-out',
              }}
            />
          </div>
        </div>
      )}

      {/* LIQUID GLASS PORTAL ACCESS & AUTHENTICATION MODAL */}
      <AnimatePresence>
        {authModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="fixed inset-0 z-50 bg-[#050914]/75 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 overflow-y-auto select-text"
            onClick={(e) => {
              if (e.target === e.currentTarget) setAuthModalOpen(false);
            }}
          >
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="liquid-glass-elevated relative w-full max-w-2xl rounded-3xl border border-white/[0.15] p-6 sm:p-8 space-y-6 my-auto"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-cyan-300">
                    ExamNexus AI · Enterprise Workspace
                  </p>
                  <h2 className="font-display text-2xl font-bold text-white mt-1">
                    Enter Student, Faculty &amp; Admin Portals
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white transition-colors cursor-pointer"
                  aria-label="Close portal access modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Mode Tabs */}
              <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-white/[0.04] border border-white/[0.08]">
                {(
                  [
                    { id: 'demo', label: 'One-Click Demo Sandbox' },
                    { id: 'email', label: 'Email & Password' },
                    { id: 'setup', label: 'Set Role Passwords' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAuthTab(tab.id)}
                    className={`flex-1 min-w-[140px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      authTab === tab.id
                        ? 'liquid-btn-primary text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {authError && (
                <div className="rounded-xl border border-rose-400/30 bg-rose-500/12 px-4 py-3 text-xs text-rose-200">
                  {authError}
                </div>
              )}

              {claimMessage && (
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{claimMessage}</span>
                </div>
              )}

              {/* TAB 1: One-Click Demo Sandbox */}
              {authTab === 'demo' && (
                <div className="space-y-4">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Launch directly into the full server-backed sandbox with seeded examinations,
                    section-separated students &amp; faculty, a pending Admin approval queue,
                    drag-and-drop PDF multi-format question synthesis, and SRN QR identity passes.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    {roleCards.map((card) => (
                      <button
                        key={card.role}
                        type="button"
                        disabled={signingIn}
                        onClick={() => void signInWithDemoRole(card.role)}
                        className={`text-left rounded-2xl p-4 bg-white/[0.03] border transition-all flex flex-col justify-between gap-3 cursor-pointer disabled:opacity-50 ${card.accent}`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            {card.icon}
                            <ArrowRight className="w-4 h-4 opacity-70" />
                          </div>
                          <h3 className="font-display text-base font-semibold text-white">
                            {card.title}
                          </h3>
                          <p className="text-[11px] font-mono text-slate-400 truncate">
                            {card.email}
                          </p>
                          <p className="text-xs text-slate-300 leading-relaxed">{card.subtitle}</p>
                        </div>
                        <span className="text-xs font-semibold text-cyan-200 inline-flex items-center gap-1">
                          <Sparkles className="w-3.5 h-3.5" />
                          Launch Portal
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 2: Email & Password */}
              {authTab === 'email' && (
                <form onSubmit={handleEmailSubmit} className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: 'Admin', email: 'admin.demo@examnexus.edu' },
                      { label: 'Faculty', email: 'faculty.demo@examnexus.edu' },
                      { label: 'Student', email: 'student.demo@examnexus.edu' },
                    ].map((preset) => (
                      <button
                        key={preset.email}
                        type="button"
                        onClick={() => setEmail(preset.email)}
                        className={`px-3 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
                          email === preset.email
                            ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                            : 'border-white/10 bg-white/[0.03] text-slate-300 hover:text-white'
                        }`}
                      >
                        {preset.label}: {preset.email}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <label className="block space-y-1.5">
                      <span className="text-xs text-slate-300">Institutional Email</span>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="liquid-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm"
                        />
                      </div>
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs text-slate-300">Password</span>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your configured role password"
                          className="liquid-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm"
                        />
                      </div>
                    </label>
                  </div>

                  {demoStatus && !demoStatus.passwordsConfigured && (
                    <p className="text-xs text-amber-200">
                      Passwords are not set yet. Switch to <strong>Set Role Passwords</strong> or
                      use <strong>One-Click Demo Sandbox</strong>.
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={signingIn}
                    className="liquid-btn-primary w-full py-3 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                  >
                    {signingIn ? 'Verifying Credentials...' : 'Sign In with Email & Password'}
                  </button>
                </form>
              )}

              {/* TAB 3: First-Run Role Password Setup */}
              {authTab === 'setup' && (
                <form onSubmit={handleClaimPasswords} className="space-y-4">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Configure private passwords for Admin, Faculty, and Student accounts (hashed on
                    the server with salted <code className="text-cyan-200">scrypt</code>).
                  </p>
                  {claimError && (
                    <div className="rounded-xl border border-rose-400/30 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200">
                      {claimError}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="space-y-1 text-xs text-slate-300">
                      <span>Admin Password</span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={adminPwd}
                        onChange={(e) => setAdminPwd(e.target.value)}
                        placeholder="Min 8 chars"
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="space-y-1 text-xs text-slate-300">
                      <span>Faculty Password</span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={facultyPwd}
                        onChange={(e) => setFacultyPwd(e.target.value)}
                        placeholder="Min 8 chars"
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="space-y-1 text-xs text-slate-300">
                      <span>Student Password</span>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={studentPwd}
                        onChange={(e) => setStudentPwd(e.target.value)}
                        placeholder="Min 8 chars"
                        className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={claiming || (demoStatus !== null && !demoStatus.claimAvailable)}
                    className="liquid-btn-primary w-full py-2.5 rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="w-4 h-4" />
                    {claiming ? 'Securing Passwords...' : 'Save Hashed Role Passwords'}
                  </button>
                </form>
              )}

              {/* Google Live Cloud Sign-In Divider */}
              <div className="pt-4 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                  <span>Cloud Firestore &amp; Supabase Live Sync supported</span>
                </div>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void signInWithGoogle()}
                  className="liquid-btn-secondary w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  Continue with Google (Live Cloud)
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
