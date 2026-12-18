import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Contrast,
  Eye,
  FileCheck2,
  Flame,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  Target,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import {
  listNotificationsForUser,
  markNotificationRead,
} from '../lib/firestore-service.ts';
import type { NotificationItem, UserRole } from '../types/examnexus.ts';

interface NavItem {
  id: string;
  label: string;
  keywords?: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PORTAL_NAV: Record<UserRole, NavItem[]> = {
  student: [
    { id: 'overview', label: 'Dashboard', keywords: 'home summary kpi mastery', icon: LayoutDashboard },
    { id: 'exams', label: 'Examinations', keywords: 'tests launch timed exam', icon: BookOpen },
    { id: 'practice', label: 'Practice & PDF AI', keywords: 'pdf upload drag drop quiz drills', icon: Target },
    { id: 'attempts', label: 'My Results', keywords: 'history scores grades report', icon: ClipboardCheck },
    { id: 'adaptive', label: 'Study Planner', keywords: 'tasks checklist revision plan', icon: Brain },
    { id: 'assistant', label: 'AI Learning Hub', keywords: 'tutor chat help notes', icon: MessageSquareText },
    { id: 'analytics', label: 'Analytics', keywords: 'charts knowledge gaps trends', icon: BarChart3 },
    { id: 'achievements', label: 'Achievements', keywords: 'badges milestones streak', icon: Award },
    { id: 'settings', label: 'Settings & ID', keywords: 'profile photo srn qr code pass password section', icon: Settings },
  ],
  faculty: [
    { id: 'overview', label: 'Dashboard', keywords: 'home summary overview', icon: LayoutDashboard },
    { id: 'exams', label: 'Exam Studio', keywords: 'create questions approval submit', icon: BookOpen },
    { id: 'ai-studio', label: 'PDF & AI Studio', keywords: 'pdf drag drop upload generate', icon: Sparkles },
    { id: 'grading', label: 'Evaluation Queue', keywords: 'grade manual descriptive essays', icon: FileCheck2 },
    { id: 'proctoring', label: 'Live Proctoring', keywords: 'socket monitor integrity alerts', icon: Eye },
    { id: 'analytics', label: 'Cohort Analytics', keywords: 'item quality discrimination csv', icon: BarChart3 },
    { id: 'settings', label: 'Settings & ID', keywords: 'profile photo srn qr code pass password section', icon: Settings },
  ],
  admin: [
    { id: 'overview', label: 'Dashboard', keywords: 'home executive summary supabase', icon: LayoutDashboard },
    { id: 'governance', label: 'Exam Approvals', keywords: 'approve publish pending faculty exams', icon: CheckCircle2 },
    { id: 'users', label: 'Sections & Faculty', keywords: 'students sections faculty roles directory qr verifier', icon: Users },
    { id: 'analytics', label: 'Org Analytics', keywords: 'institutional reports pdf csv', icon: BarChart3 },
    { id: 'audit', label: 'Audit Trail', keywords: 'security logs immutable compliance', icon: ShieldAlert },
    { id: 'settings', label: 'Settings & ID', keywords: 'profile photo srn qr code pass password section', icon: Settings },
  ],
};

interface Props {
  activeTab: string;
  onTabChange: (tab: string) => void;
  children: React.ReactNode;
}

export function WorkspaceShell({ activeTab, onTabChange, children }: Props) {
  const { profile, activePortal, allowedPortals, setActivePortal, logout } = useAuth();
  const { theme, reducedTransparency, toggleTheme, toggleReducedTransparency } = useTheme();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const loadNotifications = useCallback(async () => {
    if (!profile) return;
    try {
      const items = await listNotificationsForUser(profile.uid, activePortal);
      setNotifications(items);
    } catch {
      // Non-blocking
    }
  }, [profile, activePortal]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  // Global Ctrl+K / Cmd+K shortcut for Quick Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const navItems = useMemo(() => PORTAL_NAV[activePortal], [activePortal]);

  const filteredNav = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return navItems;
    return navItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || (item.keywords || '').toLowerCase().includes(q)
    );
  }, [navItems, searchTerm]);

  if (!profile) return null;

  const activeNav = navItems.find((n) => n.id === activeTab) || navItems[0];
  const unreadCount = notifications.filter((n) => !(n.readBy || []).includes(profile.uid)).length;

  const handlePortalSwitch = (portal: UserRole) => {
    setActivePortal(portal);
    onTabChange('overview');
    setMobileMenuOpen(false);
  };

  const handleMarkRead = async (item: NotificationItem) => {
    if ((item.readBy || []).includes(profile.uid)) return;
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === item.id ? { ...n, readBy: [...(n.readBy || []), profile.uid] } : n
      )
    );
    try {
      await markNotificationRead(item.id, profile.uid);
    } catch {
      // Non-blocking
    }
  };

  const portalAccent =
    activePortal === 'faculty'
      ? 'from-violet-500/35 via-indigo-500/25 to-blue-500/15 border-violet-400/35 shadow-[0_0_20px_-6px_rgba(139,92,246,0.55)]'
      : activePortal === 'admin'
        ? 'from-cyan-500/35 via-blue-500/25 to-indigo-500/15 border-cyan-400/35 shadow-[0_0_20px_-6px_rgba(34,211,238,0.5)]'
        : 'from-blue-500/35 via-indigo-500/25 to-cyan-500/15 border-blue-400/40 shadow-[0_0_22px_-6px_rgba(59,130,246,0.65)]';

  const initials = profile.displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-4 overflow-y-auto">
      <div className="space-y-5">
        {/* Brand Lockup */}
        <div className="flex items-center justify-between px-1.5 pt-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 via-indigo-500 to-cyan-400 flex items-center justify-center text-xs font-extrabold text-white shadow-lg shadow-blue-500/30 shrink-0">
              EN
            </div>
            <div className="min-w-0">
              <span className="font-display text-sm font-bold tracking-wide text-white block truncate uppercase">
                ExamNexus AI
              </span>
              <span className="text-[10px] text-slate-400 block truncate">
                Learn · Practice · Excel
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Role-Authorized Portal Switcher */}
        {allowedPortals.length > 1 && (
          <div className="space-y-1.5">
            <p className="text-[11px] text-slate-400 px-1.5 uppercase tracking-wider font-mono">
              Workspace Mode
            </p>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
              {allowedPortals.map((portal) => (
                <button
                  key={portal}
                  type="button"
                  onClick={() => handlePortalSwitch(portal)}
                  className={`py-1.5 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                    activePortal === portal
                      ? 'bg-blue-500/40 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {portal}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Primary Portal Navigation */}
        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onTabChange(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap cursor-pointer border ${
                  isActive
                    ? `bg-gradient-to-r ${portalAccent} text-white`
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.05] border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-200' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Identity & Motivation Card + Sign Out */}
      <div className="pt-4 mt-4 border-t border-white/[0.08] space-y-2.5">
        <button
          type="button"
          onClick={() => {
            onTabChange('settings');
            setMobileMenuOpen(false);
          }}
          className="w-full text-left rounded-2xl p-3 bg-gradient-to-br from-blue-500/15 via-violet-500/15 to-cyan-500/10 border border-white/[0.12] hover:border-cyan-400/40 transition-colors space-y-2 cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            {profile.photoUrl ? (
              <img
                src={profile.photoUrl}
                alt={profile.displayName}
                className="w-9 h-9 rounded-full object-cover border border-cyan-400/40 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500/50 to-violet-500/50 border border-white/[0.2] flex items-center justify-center text-xs font-bold text-white shrink-0">
                {initials || <User className="w-4 h-4" />}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{profile.displayName}</p>
              <p className="text-[11px] font-mono text-cyan-300 truncate">
                {profile.srn || `ID-${profile.uid.slice(0, 6).toUpperCase()}`}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-300 pt-1 border-t border-white/[0.08]">
            <span className="truncate">{profile.section || profile.department}</span>
            <span className="inline-flex items-center gap-1 text-amber-300 shrink-0">
              <Flame className="w-3 h-3" /> ID Pass
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => void logout()}
          className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-rose-200 hover:bg-rose-500/10 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen liquid-canvas flex">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-white/[0.08] liquid-sidebar sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-[#02050d]/75 backdrop-blur-sm"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.aside
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ duration: 0.2 }}
              className="relative z-10 w-72 max-w-[85vw] liquid-sidebar border-r border-white/[0.1] h-full"
            >
              {sidebarContent}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 border-b border-white/[0.08] liquid-chrome px-4 sm:px-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-white/[0.1] text-slate-200 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="hidden sm:flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 capitalize">{activePortal}</span>
              <span className="text-slate-600">/</span>
              <span className="font-semibold text-white truncate">{activeNav.label}</span>
            </div>
          </div>

          {/* Center Interactive Search Bar (Ctrl + K) */}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex-1 max-w-md flex items-center justify-between gap-3 px-4 py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.08] border border-white/[0.12] text-xs text-slate-400 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="truncate">Search tabs, PDF AI, settings...</span>
            </span>
            <span className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-slate-300 shrink-0">
              Ctrl + K
            </span>
          </button>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-xs font-medium text-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Live
            </span>

            <button
              type="button"
              onClick={toggleReducedTransparency}
              title={
                reducedTransparency
                  ? 'Disable Reduced Transparency'
                  : 'Enable Reduced Transparency (High Legibility)'
              }
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                reducedTransparency
                  ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-300'
                  : 'border-white/[0.1] text-slate-300 hover:text-white'
              }`}
              aria-label="Toggle reduced transparency"
            >
              <Contrast className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to Light Glass Theme' : 'Switch to Midnight Dark Theme'}
              className="p-2 rounded-xl border border-white/[0.1] text-slate-300 hover:text-white transition-colors cursor-pointer"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setNotificationsOpen(true);
                void loadNotifications();
              }}
              className="relative p-2 rounded-xl border border-white/[0.1] text-slate-300 hover:text-white transition-colors cursor-pointer"
              aria-label="Open notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-[10px] font-mono font-bold text-white flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onTabChange('settings')}
              className="hidden sm:flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-full border border-white/[0.1] hover:border-cyan-400/40 bg-white/[0.04] transition-colors cursor-pointer"
              title="Open Settings & Digital ID Card"
            >
              {profile.photoUrl ? (
                <img
                  src={profile.photoUrl}
                  alt={profile.displayName}
                  className="w-7 h-7 rounded-full object-cover"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-blue-500 to-violet-500 flex items-center justify-center text-[11px] font-bold text-white">
                  {initials || 'U'}
                </div>
              )}
              <div className="text-left leading-tight">
                <p className="text-xs font-semibold text-white max-w-[110px] truncate">
                  {profile.displayName.split(' (')[0]}
                </p>
                <p className="text-[10px] text-slate-400 capitalize">{activePortal}</p>
              </div>
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-7 py-6">
          <motion.div
            key={activePortal}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16 }}
          >
            {children}
          </motion.div>
        </main>

        <footer className="border-t border-white/[0.06] py-3 px-6 text-center text-[11px] text-slate-400">
          <span className="font-display font-semibold text-slate-300 tracking-wide">
            EXAMNEXUS AI
          </span>{' '}
          | Smarter Learning. Brighter Future.
        </footer>
      </div>

      {/* Global Quick Search Modal (Ctrl + K) */}
      <AnimatePresence>
        {searchOpen && (
          <div className="fixed inset-0 z-50 bg-[#02050d]/75 backdrop-blur-md flex items-start justify-center pt-20 p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: -8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: -8 }}
              className="liquid-glass-elevated rounded-2xl max-w-lg w-full overflow-hidden border border-white/[0.15]"
            >
              <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
                <Search className="w-4 h-4 text-cyan-300 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Jump to Examinations, PDF AI, Approvals, Sections, Settings..."
                  className="bg-transparent text-sm text-white placeholder:text-slate-400 outline-none flex-1"
                />
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-2 max-h-80 overflow-y-auto space-y-1">
                {filteredNav.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onTabChange(item.id);
                        setSearchOpen(false);
                        setSearchTerm('');
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left text-sm text-slate-200 hover:bg-blue-500/20 hover:text-white transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-3">
                        <Icon className="w-4 h-4 text-cyan-300" />
                        <span>{item.label}</span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 capitalize">
                        {activePortal}
                      </span>
                    </button>
                  );
                })}
                {allowedPortals.length > 1 && (
                  <div className="pt-2 mt-2 border-t border-white/[0.08] px-2 pb-1">
                    <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400 px-2 pb-1.5">
                      Switch Workspace
                    </p>
                    <div className="flex gap-2">
                      {allowedPortals.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            handlePortalSwitch(p);
                            setSearchOpen(false);
                          }}
                          className="flex-1 py-1.5 rounded-lg text-xs capitalize bg-white/[0.05] hover:bg-blue-500/25 text-slate-200 cursor-pointer"
                        >
                          {p} Portal
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Notifications Drawer */}
      <AnimatePresence>
        {notificationsOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setNotificationsOpen(false)}
              className="fixed inset-0 bg-[#02050d]/65 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: 360 }}
              animate={{ x: 0 }}
              exit={{ x: 360 }}
              transition={{ duration: 0.2 }}
              className="relative z-10 w-full max-w-md liquid-sidebar border-l border-white/[0.1] h-full flex flex-col"
            >
              <div className="h-16 px-6 border-b border-white/[0.08] flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">Notifications</h3>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {unreadCount} unread · {notifications.length} total
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-5 space-y-3">
                {notifications.length === 0 ? (
                  <p className="text-sm text-slate-400 py-8 text-center">
                    No notifications yet. Exam approvals, results, and announcements appear here.
                  </p>
                ) : (
                  notifications.map((n) => {
                    const isRead = (n.readBy || []).includes(profile.uid);
                    return (
                      <div
                        key={n.id}
                        className={`rounded-xl p-4 border space-y-1.5 transition-colors ${
                          isRead
                            ? 'border-white/[0.07] bg-white/[0.02] opacity-80'
                            : 'border-cyan-400/35 bg-cyan-500/8'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-semibold text-white">{n.title}</p>
                          {!isRead && (
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(n)}
                              className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline shrink-0 cursor-pointer"
                            >
                              <Check className="w-3 h-3" /> Read
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">{n.message}</p>
                        <p className="text-[11px] text-slate-400 capitalize">
                          {n.category} · {n.creatorName}
                        </p>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
