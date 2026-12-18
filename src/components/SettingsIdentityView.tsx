import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Contrast,
  Copy,
  Download,
  KeyRound,
  Lock,
  Mail,
  Moon,
  QrCode,
  Save,
  ShieldCheck,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import { changeAccountPasswordOnServer } from '../lib/api-client.ts';
import {
  buildIdentityQrPayload,
  generateQrMatrix,
  generateQrPngDataUrl,
} from '../lib/qrcode.ts';
import { updateOwnProfile } from '../lib/firestore-service.ts';
import { isServerSessionActive } from '../lib/session-token.ts';
import type { UserProfile } from '../types/examnexus.ts';

interface Props {
  profile: UserProfile;
}

const SECTION_PRESETS = [
  'Section A',
  'Section B',
  'Section C',
  'Section D',
  'Faculty · Systems',
  'Faculty · AI & ML',
  'Faculty · General',
  'Administration',
];

function resizeImageToDataUrl(file: File, maxDim = 200): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ratio = Math.min(maxDim / img.width, maxDim / img.height, 1);
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('Unable to read image file.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Failed to load selected image.'));
    reader.readAsDataURL(file);
  });
}

export function IdentityQrCode({
  srn,
  displayName,
  role,
  section,
  compact = false,
}: {
  srn: string;
  displayName?: string;
  role?: string;
  section?: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const payload = useMemo(
    () => buildIdentityQrPayload({ srn, displayName, role, section }),
    [srn, displayName, role, section]
  );
  const qr = useMemo(() => generateQrMatrix(payload, 2), [payload]);

  const handleCopyPayload = () => {
    void navigator.clipboard?.writeText(payload).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  if (compact) {
    return (
      <div className="inline-flex items-center gap-2.5 rounded-xl bg-white text-slate-950 px-2.5 py-2 border border-slate-200/80 shadow-sm shrink-0">
        <svg
          viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
          className="w-12 h-12 shrink-0"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`Identity QR code for ${qr.normalizedSrn}`}
        >
          <rect width={qr.viewBoxSize} height={qr.viewBoxSize} fill="#ffffff" />
          <path d={qr.pathData} fill="#090d16" />
        </svg>
        <div className="text-left leading-tight pr-0.5">
          <p className="text-[9px] font-mono uppercase tracking-wider text-slate-500 font-semibold">
            QR Verified
          </p>
          <p className="font-mono text-[10px] font-bold text-slate-900 tracking-wide">
            {qr.normalizedSrn}
          </p>
          {role && (
            <p className="text-[9px] font-mono uppercase text-blue-700 font-semibold mt-0.5">
              {role}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white text-slate-950 p-4 flex flex-col sm:flex-row items-center gap-4 border border-slate-200 shadow-inner">
      <div className="p-1.5 rounded-xl bg-white border border-slate-200 shrink-0">
        <svg
          viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
          className="w-28 h-28"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`Identity QR code for ${qr.normalizedSrn}`}
        >
          <rect width={qr.viewBoxSize} height={qr.viewBoxSize} fill="#ffffff" />
          <path d={qr.pathData} fill="#090d16" />
        </svg>
      </div>
      <div className="min-w-0 flex-1 text-center sm:text-left space-y-1.5">
        <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-slate-500 font-semibold">
          Scannable Identity QR
        </p>
        <p className="font-mono text-sm font-bold text-slate-950 tracking-wider truncate">
          {qr.normalizedSrn}
        </p>
        <p className="text-[11px] text-slate-600 leading-snug">
          Encodes SRN, verified role, section, and full holder identity for campus check-in.
        </p>
        <button
          type="button"
          onClick={handleCopyPayload}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-mono font-medium text-slate-800 transition-colors cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
          {copied ? 'QR Payload Copied' : 'Copy QR Payload'}
        </button>
      </div>
    </div>
  );
}

export function SettingsIdentityView({ profile }: Props) {
  const { refreshProfile, isDemoSession } = useAuth();
  const { theme, reducedTransparency, toggleTheme, toggleReducedTransparency } = useTheme();
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const defaultSrn =
    profile.srn ||
    `EXN-2026-${profile.role === 'admin' ? 'ADM' : profile.role === 'faculty' ? 'FAC' : 'CS'}-${profile.uid.slice(-4).toUpperCase()}`;

  const [displayName, setDisplayName] = useState(profile.displayName);
  const [srn, setSrn] = useState(defaultSrn);
  const [section, setSection] = useState(
    profile.section ||
      (profile.role === 'admin'
        ? 'Administration'
        : profile.role === 'faculty'
          ? 'Faculty · Systems'
          : 'Section A')
  );
  const [department, setDepartment] = useState(profile.department);
  const [photoUrl, setPhotoUrl] = useState(profile.photoUrl || '');

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Password Change State
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdNotice, setPwdNotice] = useState<string | null>(null);
  const [pwdError, setPwdError] = useState<string | null>(null);

  const handlePhotoUpload = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setProfileError('Please choose a valid PNG, JPG, or WebP profile photo.');
      return;
    }
    setProfileError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file, 220);
      setPhotoUrl(dataUrl);
      setProfileNotice('Profile picture ready — click "Save Identity Settings" to apply.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileError(null);
    setProfileNotice(null);
    try {
      await updateOwnProfile(profile.uid, {
        displayName: displayName.trim(),
        department: department.trim(),
        srn: srn.trim().toUpperCase(),
        section: section.trim(),
        photoUrl,
      });
      await refreshProfile();
      setProfileNotice('Identity profile, section, SRN, and QR code saved.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to update profile settings.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdNotice(null);
    if (newPassword.length < 8) {
      setPwdError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('New password and confirmation do not match.');
      return;
    }
    setChangingPwd(true);
    try {
      const res = await changeAccountPasswordOnServer({
        currentPassword,
        newPassword,
      });
      setPwdNotice(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setChangingPwd(false);
    }
  };

  const handleDownloadBadgeSvg = () => {
    const payload = buildIdentityQrPayload({
      srn,
      displayName,
      role: profile.role,
      section,
    });
    const qr = generateQrMatrix(payload, 2);
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="580" height="330" viewBox="0 0 580 330">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0a1638"/>
      <stop offset="50%" stop-color="#131c48"/>
      <stop offset="100%" stop-color="#071226"/>
    </linearGradient>
  </defs>
  <rect width="580" height="330" rx="22" fill="url(#bg)" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="2"/>
  <text x="28" y="42" fill="#38bdf8" font-family="sans-serif" font-size="13" font-weight="700" letter-spacing="2">EXAMNEXUS AI · OFFICIAL QR IDENTITY PASS</text>
  <text x="28" y="96" fill="#ffffff" font-family="sans-serif" font-size="24" font-weight="700">${esc(displayName)}</text>
  <text x="28" y="124" fill="#cbd5e1" font-family="sans-serif" font-size="13">${esc(profile.role.toUpperCase())} · ${esc(department)}</text>
  <text x="28" y="146" fill="#a5f3fc" font-family="sans-serif" font-size="13" font-weight="600">${esc(section)}</text>
  <text x="28" y="182" fill="#94a3b8" font-family="monospace" font-size="12">EMAIL: ${esc(profile.email)}</text>
  <text x="28" y="206" fill="#38bdf8" font-family="monospace" font-size="14" font-weight="700">SRN: ${esc(qr.normalizedSrn)}</text>
  <text x="28" y="286" fill="#6ee7b7" font-family="monospace" font-size="11">VERIFIED CAMPUS QR CREDENTIAL</text>
  <rect x="372" y="74" width="180" height="218" rx="16" fill="#ffffff"/>
  <svg x="386" y="88" width="152" height="152" viewBox="0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}" shape-rendering="crispEdges">
    <rect width="${qr.viewBoxSize}" height="${qr.viewBoxSize}" fill="#ffffff"/>
    <path d="${qr.pathData}" fill="#090d16"/>
  </svg>
  <text x="462" y="268" text-anchor="middle" fill="#0f172a" font-family="monospace" font-size="12" font-weight="700" letter-spacing="1.5">${esc(qr.normalizedSrn)}</text>
</svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ExamNexus_QR_ID_${qr.normalizedSrn}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadQrPng = async () => {
    const payload = buildIdentityQrPayload({
      srn,
      displayName,
      role: profile.role,
      section,
    });
    const dataUrl = await generateQrPngDataUrl(payload, 420);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `ExamNexus_QR_${srn.trim().toUpperCase() || 'PASS'}.png`;
    a.click();
  };

  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white">
            Settings &amp; Digital QR Identity Pass
          </h2>
          <p className="text-sm text-slate-400">
            Manage your profile picture, SRN, section, scannable identity QR code, theme, and
            account password.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadQrPng()}
            className="liquid-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-cyan-200 cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5" />
            Download QR (PNG)
          </button>
          <button
            type="button"
            onClick={handleDownloadBadgeSvg}
            className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-cyan-200 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download ID Card (SVG)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Official Liquid Glass Digital Identity Card with QR Code */}
        <div className="lg:col-span-5 space-y-5">
          <div className="surface-dark rounded-3xl p-6 relative overflow-hidden border border-cyan-400/30 bg-gradient-to-br from-[#0b183a] via-[#131d4a] to-[#081329] shadow-2xl space-y-5">
            <div className="absolute -top-20 -right-20 w-56 h-56 rounded-full bg-cyan-500/15 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -left-16 w-56 h-56 rounded-full bg-violet-500/15 blur-3xl pointer-events-none" />

            <div className="relative flex items-center justify-between">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-cyan-300 font-semibold">
                  ExamNexus AI · ID Pass
                </p>
                <p className="text-[11px] text-slate-400">Verified Institutional Credential</p>
              </div>
              <span className="px-2.5 py-1 rounded-lg text-[11px] font-mono uppercase font-semibold bg-white/[0.08] border border-white/[0.15] text-white">
                {profile.role}
              </span>
            </div>

            {/* Avatar + Primary Identity */}
            <div className="relative flex items-center gap-4">
              <div className="relative group shrink-0">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="w-20 h-20 rounded-2xl overflow-hidden border-2 border-cyan-400/45 bg-gradient-to-br from-blue-600/40 to-violet-600/40 flex items-center justify-center relative cursor-pointer"
                  title="Click to upload profile photo"
                >
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt={displayName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="font-display text-2xl font-bold text-white">
                      {initials || <User className="w-8 h-8 text-cyan-200" />}
                    </span>
                  )}
                  <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <Camera className="w-5 h-5 text-white" />
                  </div>
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handlePhotoUpload(f);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="min-w-0 space-y-1">
                <h3 className="font-display text-lg font-bold text-white truncate">
                  {displayName}
                </h3>
                <p className="text-xs text-cyan-200 font-mono font-semibold truncate">{srn}</p>
                <p className="text-xs text-slate-300 truncate">
                  {section} · {department}
                </p>
                <p className="text-[11px] text-slate-400 truncate">{profile.email}</p>
              </div>
            </div>

            {/* Identity Metadata Grid */}
            <div className="relative grid grid-cols-2 gap-2.5 pt-2 border-t border-white/[0.1] text-xs">
              <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">SRN / ID</p>
                <p className="font-mono font-semibold text-white truncate mt-0.5">{srn}</p>
              </div>
              <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2">
                <p className="text-[10px] uppercase tracking-wider text-slate-400">Section</p>
                <p className="font-semibold text-white truncate mt-0.5">{section}</p>
              </div>
            </div>

            {/* Scannable Identity QR Code */}
            <div className="relative space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-300">
                <span>Identity QR Code (ISO-18004)</span>
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <ShieldCheck className="w-3 h-3" /> Verified
                </span>
              </div>
              <IdentityQrCode
                srn={srn}
                displayName={displayName}
                role={profile.role}
                section={section}
              />
            </div>

            <div className="relative flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="text-xs text-cyan-300 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                Change Photo
              </button>
              {photoUrl && (
                <button
                  type="button"
                  onClick={() => setPhotoUrl('')}
                  className="text-xs text-rose-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Photo
                </button>
              )}
            </div>
          </div>

          {/* Appearance & Accessibility Preferences */}
          <div className="liquid-glass rounded-2xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-white">
              Appearance &amp; Accessibility
            </h3>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-white">Interface Theme</p>
                <p className="text-xs text-slate-400">
                  Switch between Midnight Liquid Glass and Light Glass mode.
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="liquid-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
              <div>
                <p className="text-sm font-medium text-white">Reduced Transparency</p>
                <p className="text-xs text-slate-400">
                  Increases surface opacity for high-contrast readability.
                </p>
              </div>
              <button
                type="button"
                onClick={toggleReducedTransparency}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium border cursor-pointer ${
                  reducedTransparency
                    ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                    : 'border-white/[0.12] bg-white/[0.04] text-slate-300'
                }`}
              >
                <Contrast className="w-3.5 h-3.5" />
                {reducedTransparency ? 'Enabled' : 'Standard'}
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Profile Details Form + Change Password Form */}
        <div className="lg:col-span-7 space-y-6">
          <form onSubmit={handleSaveProfile} className="liquid-glass rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-white">
                Identity &amp; Academic Profile
              </h3>
              <span className="text-xs text-slate-400 font-mono">UID: {profile.uid.slice(0, 14)}</span>
            </div>

            {profileError && (
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {profileError}
              </div>
            )}
            {profileNotice && (
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {profileNotice}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1.5 text-xs text-slate-300">
                <span>Full Name</span>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </label>

              <label className="space-y-1.5 text-xs text-slate-300">
                <span>SRN / Registration Number (Encodes QR Code)</span>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={srn}
                  onChange={(e) => setSrn(e.target.value.toUpperCase())}
                  placeholder="EXN-2026-CS-101"
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase"
                />
              </label>

              <label className="space-y-1.5 text-xs text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-cyan-300" />
                  Verified Email
                </span>
                <input
                  type="email"
                  disabled
                  value={profile.email}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm opacity-70 cursor-not-allowed"
                />
              </label>

              <label className="space-y-1.5 text-xs text-slate-300">
                <span>Section / Cohort</span>
                <select
                  value={SECTION_PRESETS.includes(section) ? section : '__custom'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom') setSection(e.target.value);
                  }}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  {SECTION_PRESETS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                  {!SECTION_PRESETS.includes(section) && (
                    <option value="__custom">{section}</option>
                  )}
                </select>
              </label>

              <label className="space-y-1.5 text-xs text-slate-300 sm:col-span-2">
                <span>Department</span>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </label>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                {savingProfile ? 'Saving...' : 'Save Identity Settings'}
              </button>
            </div>
          </form>

          {/* Security & Change Password */}
          <form onSubmit={handleChangePassword} className="liquid-glass rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-violet-300" />
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Password &amp; Account Security
                </h3>
                <p className="text-xs text-slate-400">
                  {isDemoSession || isServerSessionActive()
                    ? 'Update your portal login password (salted scrypt hash verified on the server).'
                    : 'Your live cloud session is authenticated with Google SSO. Manage Google password in your Google Account security settings.'}
                </p>
              </div>
            </div>

            {pwdError && (
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
                {pwdError}
              </div>
            )}
            {pwdNotice && (
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {pwdNotice}
              </div>
            )}

            {(isDemoSession || isServerSessionActive()) && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1 text-xs text-slate-300">
                    <span>Current Password (if set)</span>
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Leave blank if first time"
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-slate-300">
                    <span>New Password</span>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Min 8 characters"
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-slate-300">
                    <span>Confirm New Password</span>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={changingPwd}
                    className="liquid-btn-secondary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-violet-200 cursor-pointer disabled:opacity-60"
                  >
                    <Lock className="w-4 h-4" />
                    {changingPwd ? 'Updating Password...' : 'Update Password'}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
