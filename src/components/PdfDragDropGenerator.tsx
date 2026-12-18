import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  FileUp,
  Layers,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  extractMaterialTextOnServer,
  generateQuestionsWithAI,
} from '../lib/api-client.ts';
import {
  getCanonicalSectionTitle,
  groupQuestionsBySection,
  type QuestionSectionKey,
} from '../lib/question-sections.ts';
import type {
  BloomLevel,
  GeneratedQuestionDraft,
  Question,
  QuestionDifficulty,
  QuestionType,
} from '../types/examnexus.ts';

interface Props {
  mode: 'student' | 'faculty';
  defaultSubject?: string;
  onSaveExtractedMaterial?: (data: {
    title: string;
    subject: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    pageCount: number;
    extractedText: string;
    chunks: Array<{ page: string; excerpt: string }>;
  }) => Promise<void>;
  onFacultyImportDrafts?: (drafts: GeneratedQuestionDraft[]) => Promise<void>;
  onStudentLaunchPractice?: (questions: Question[], sourceTitle: string) => void;
  selectedExamTitle?: string;
}

const QUESTION_TYPE_OPTIONS: Array<{ value: QuestionType | 'mixed'; label: string }> = [
  { value: 'mixed', label: 'All 6 Formats (Mixed)' },
  { value: 'mcq', label: 'Multiple Choice (MCQ)' },
  { value: 'multi_select', label: 'Multi-Select (Checkbox)' },
  { value: 'true_false', label: 'True / False' },
  { value: 'fill_blank', label: 'Fill in the Blank' },
  { value: 'short_answer', label: 'Short Answer' },
  { value: 'descriptive', label: 'Long Descriptive Essay' },
];

export function PdfDragDropGenerator({
  mode,
  defaultSubject = 'Computer Science',
  onSaveExtractedMaterial,
  onFacultyImportDrafts,
  onStudentLaunchPractice,
  selectedExamTitle,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [fileName, setFileName] = useState('');
  const [subject, setSubject] = useState(defaultSubject);
  const [topic, setTopic] = useState('');
  const [extractedText, setExtractedText] = useState('');
  const [pageCount, setPageCount] = useState(0);
  const [chunks, setChunks] = useState<Array<{ page: string; excerpt: string }>>([]);

  const [questionType, setQuestionType] = useState<QuestionType | 'mixed'>('mixed');
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>('medium');
  const [bloomFocus, setBloomFocus] = useState<BloomLevel>('apply');
  const [count, setCount] = useState(6);
  const [customSplit, setCustomSplit] = useState(false);
  const [mcqCount, setMcqCount] = useState(4);
  const [shortCount, setShortCount] = useState(3);
  const [longCount, setLongCount] = useState(2);
  const [objectiveCount, setObjectiveCount] = useState(2);
  const [drafts, setDrafts] = useState<GeneratedQuestionDraft[]>([]);
  const [activeSectionTab, setActiveSectionTab] = useState<'all' | QuestionSectionKey>('all');
  const [showAnswers, setShowAnswers] = useState(true);

  const processFile = async (file: File) => {
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.pdf') && !ext.endsWith('.txt') && !ext.endsWith('.md')) {
      setError('Please drop a PDF (.pdf), Text (.txt), or Markdown (.md) study document.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('File exceeds the 10 MB upload limit.');
      return;
    }

    setExtracting(true);
    setError(null);
    setNotice(null);

    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode(...bytes.subarray(i, i + step));
      }
      const base64Content = btoa(binary);

      const extracted = await extractMaterialTextOnServer({
        fileName: file.name,
        mimeType: file.type || (ext.endsWith('.pdf') ? 'application/pdf' : 'text/plain'),
        base64Content,
      });

      const cleanTitle = file.name.replace(/\.(pdf|txt|md)$/i, '').replace(/[_-]+/g, ' ');
      setFileName(file.name);
      setExtractedText(extracted.extractedText);
      setPageCount(extracted.pageCount);
      setChunks(extracted.chunks);
      if (!topic.trim()) setTopic(cleanTitle);

      if (mode === 'faculty' && onSaveExtractedMaterial) {
        await onSaveExtractedMaterial({
          title: cleanTitle,
          subject: subject.trim() || defaultSubject,
          fileName: file.name,
          mimeType: file.type || (ext.endsWith('.pdf') ? 'application/pdf' : 'text/plain'),
          sizeBytes: extracted.sizeBytes,
          pageCount: extracted.pageCount,
          extractedText: extracted.extractedText,
          chunks: extracted.chunks,
        });
      }

      setNotice(
        `Extracted ${extracted.pageCount} page(s) and ${extracted.chunks.length} indexed chunks from "${file.name}". Ready to synthesize multi-format questions.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to extract text from document.');
    } finally {
      setExtracting(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  };

  const handleGenerate = async () => {
    if (!extractedText.trim() && !topic.trim()) {
      setError('Drop a PDF/notes file or enter a topic and notes excerpt first.');
      return;
    }
    const sectionCountsPayload =
      customSplit && questionType === 'mixed'
        ? {
            mcq: Math.max(0, Math.min(30, mcqCount)),
            true_false: Math.max(0, Math.min(20, objectiveCount)),
            short_answer: Math.max(0, Math.min(20, shortCount)),
            descriptive: Math.max(0, Math.min(15, longCount)),
          }
        : undefined;
    const requestedTotal = sectionCountsPayload
      ? Math.max(
          1,
          Math.min(
            50,
            (sectionCountsPayload.mcq || 0) +
              (sectionCountsPayload.true_false || 0) +
              (sectionCountsPayload.short_answer || 0) +
              (sectionCountsPayload.descriptive || 0)
          )
        )
      : Math.min(50, Math.max(1, Math.round(Number(count) || 10)));
    if (!sectionCountsPayload && requestedTotal !== count) setCount(requestedTotal);
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const fallbackTopic = fileName.replace(/\.(pdf|txt|md)$/i, '').trim() || 'Core Concepts';
      const resolvedTopic = (topic.trim() || fallbackTopic).slice(0, 180);
      const generated = await generateQuestionsWithAI({
        subject: (subject.trim() || defaultSubject).slice(0, 90),
        topic: resolvedTopic.length >= 2 ? resolvedTopic : 'Core Concepts',
        difficulty,
        count: requestedTotal,
        questionType,
        bloomFocus,
        syllabusContext: extractedText.trim() ? extractedText.trim().slice(0, 24000) : undefined,
        sourceDocument: fileName ? fileName.slice(0, 180) : undefined,
        ...(sectionCountsPayload ? { sectionCounts: sectionCountsPayload } : {}),
      });
      const grouped = groupQuestionsBySection(generated).ordered;
      setDrafts(grouped);
      setActiveSectionTab('all');
      setNotice(
        `Synthesized ${grouped.length} section-separated question(s) grounded in ${fileName || 'your syllabus'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Question generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleLaunchStudentDrill = () => {
    if (!onStudentLaunchPractice || drafts.length === 0) return;
    const groupedDrafts = groupQuestionsBySection(drafts).ordered;
    const practiceQuestions: Question[] = groupedDrafts.map((d, idx) => ({
      id: `pdf_q_${Date.now()}_${idx}`,
      examId: 'pdf_self_practice',
      prompt: d.prompt,
      type: d.type,
      options: d.options || [],
      correctIndex: typeof d.correctIndex === 'number' ? d.correctIndex : -1,
      correctIndices: d.correctIndices,
      correctAnswerText: d.correctAnswerText || '',
      explanation: d.explanation || '',
      topic: d.topic || topic || 'PDF Practice',
      section: d.section || getCanonicalSectionTitle(d.type),
      difficulty: d.difficulty || difficulty,
      bloomLevel: d.bloomLevel || bloomFocus,
      points: d.points || 10,
      orderIndex: idx,
      aiGenerated: true,
      sourceDocument: d.sourceDocument || fileName || 'Uploaded Notes',
      sourcePage: d.sourcePage || 'Page 1',
      createdBy: 'student_self_practice',
    }));
    onStudentLaunchPractice(practiceQuestions, fileName || topic || 'PDF Self-Practice');
  };

  const handleFacultyImport = async () => {
    if (!onFacultyImportDrafts || drafts.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      await onFacultyImportDrafts(drafts);
      setNotice(
        `Added ${drafts.length} question(s) to "${selectedExamTitle || 'selected exam'}". Submit the exam for Admin Approval when ready.`
      );
      setDrafts([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import questions to exam.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="liquid-glass rounded-2xl p-6 space-y-5 border border-cyan-400/20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <UploadCloud className="w-5 h-5 text-cyan-300" />
            <h3 className="font-display text-lg font-semibold text-white">
              {mode === 'student'
                ? 'Drag & Drop PDF → Instant Multi-Format Practice Generator'
                : 'Drag & Drop PDF / Lecture Notes → Multi-Format Question Synthesizer'}
            </h3>
          </div>
          <p className="text-xs text-slate-400">
            {mode === 'student'
              ? 'Drop your lecture slides, PDF notes, or textbook excerpts to generate MCQ, Multi-Select, True/False, Fill-in-Blank, Short Answer, and Descriptive practice questions.'
              : 'Drop PDF/TXT/MD course notes to extract citations and synthesize all 6 question formats for your exam (requires Admin approval before student release).'}
          </p>
        </div>
        <span className="text-[11px] font-mono text-cyan-300 px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-400/25">
          6 Question Formats
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {/* Drag & Drop Upload Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
        className={`rounded-2xl border-2 border-dashed p-7 text-center transition-all cursor-pointer ${
          dragging
            ? 'border-cyan-400 bg-cyan-500/15 scale-[1.005]'
            : 'border-white/[0.16] bg-white/[0.025] hover:border-cyan-400/50 hover:bg-white/[0.04]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void processFile(f);
            e.target.value = '';
          }}
        />
        <div className="flex flex-col items-center gap-2.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500/25 to-violet-500/25 border border-white/[0.14] flex items-center justify-center">
            <FileUp className={`w-6 h-6 ${dragging ? 'text-cyan-200' : 'text-cyan-300'}`} />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">
              {extracting
                ? 'Extracting text & page chunks...'
                : fileName
                  ? `Loaded: ${fileName} (${pageCount} page${pageCount === 1 ? '' : 's'})`
                  : 'Drag & drop PDF, TXT, or Markdown notes here — or click to browse'}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              Supports multi-page PDFs up to 10 MB · Generates MCQ, Multi-Select, True/False, Fill-Blank, Short Answer &amp; Descriptive
            </p>
          </div>
        </div>
      </div>

      {/* Extracted Preview or Direct Notes Paste */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
        <label className="space-y-1 text-xs text-slate-400">
          <span>Subject</span>
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Computer Networks"
            className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
          />
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          <span>Focus Topic</span>
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Raft Consensus & TLS"
            className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
          />
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          <span>Question Format</span>
          <select
            value={questionType}
            onChange={(e) => setQuestionType(e.target.value as QuestionType | 'mixed')}
            className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
          >
            {QUESTION_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-slate-400">
          <span>Difficulty &amp; Bloom</span>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as QuestionDifficulty)}
              className="liquid-input w-full rounded-xl px-2 py-2 text-xs capitalize"
            >
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
            <select
              value={bloomFocus}
              onChange={(e) => setBloomFocus(e.target.value as BloomLevel)}
              className="liquid-input w-full rounded-xl px-2 py-2 text-xs capitalize"
            >
              <option value="remember">Remember</option>
              <option value="understand">Understand</option>
              <option value="apply">Apply</option>
              <option value="analyze">Analyze</option>
              <option value="evaluate">Evaluate</option>
              <option value="create">Create</option>
            </select>
          </div>
        </label>
        <div className="space-y-1 text-xs text-slate-400">
          <div className="flex items-center justify-between gap-2">
            <span>Questions Needed (1–50)</span>
            {questionType === 'mixed' && (
              <button
                type="button"
                onClick={() => setCustomSplit((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-cyan-300 hover:underline cursor-pointer"
              >
                <SlidersHorizontal className="w-3 h-3" />
                {customSplit ? 'Total Mode' : 'Split by Section'}
              </button>
            )}
          </div>
          {customSplit && questionType === 'mixed' ? (
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <label className="flex items-center justify-between gap-1 rounded-lg bg-white/[0.04] px-2 py-1 border border-white/[0.1]">
                <span>MCQ</span>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={mcqCount}
                  onChange={(e) => setMcqCount(Math.max(0, Math.min(30, Number(e.target.value) || 0)))}
                  className="w-10 bg-transparent text-right font-mono text-white focus:outline-none"
                />
              </label>
              <label className="flex items-center justify-between gap-1 rounded-lg bg-white/[0.04] px-2 py-1 border border-white/[0.1]">
                <span>Short</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={shortCount}
                  onChange={(e) => setShortCount(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                  className="w-10 bg-transparent text-right font-mono text-white focus:outline-none"
                />
              </label>
              <label className="flex items-center justify-between gap-1 rounded-lg bg-white/[0.04] px-2 py-1 border border-white/[0.1]">
                <span>Brief/Long</span>
                <input
                  type="number"
                  min={0}
                  max={15}
                  value={longCount}
                  onChange={(e) => setLongCount(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                  className="w-10 bg-transparent text-right font-mono text-white focus:outline-none"
                />
              </label>
              <label className="flex items-center justify-between gap-1 rounded-lg bg-white/[0.04] px-2 py-1 border border-white/[0.1]">
                <span>T/F</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={objectiveCount}
                  onChange={(e) => setObjectiveCount(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                  className="w-10 bg-transparent text-right font-mono text-white focus:outline-none"
                />
              </label>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 flex-wrap">
              {[5, 10, 15, 20, 30, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCount(preset)}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-mono tabular-nums border cursor-pointer transition-colors ${
                    count === preset
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200 font-semibold'
                      : 'bg-white/[0.04] border-white/[0.12] text-slate-300 hover:border-cyan-400/50'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={50}
                value={count}
                onChange={(e) => setCount(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
                aria-label="Custom question count"
                className="liquid-input w-14 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-center"
              />
            </div>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-cyan-300" />
            Extracted Document Context (editable or paste notes directly)
          </span>
          {chunks.length > 0 && (
            <span className="font-mono text-[11px] text-cyan-300">
              {chunks.length} source chunk(s) indexed
            </span>
          )}
        </div>
        <textarea
          rows={3}
          value={extractedText}
          onChange={(e) => setExtractedText(e.target.value)}
          placeholder="Dropped PDF text appears here automatically—or paste study notes to generate non-MCQ & MCQ questions immediately..."
          className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={generating || extracting}
          className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
        >
          <Sparkles className="w-4 h-4" />
          {generating ? 'Synthesizing Questions...' : `Generate ${count} Multi-Format Questions`}
        </button>

        {drafts.length > 0 && mode === 'student' && onStudentLaunchPractice && (
          <button
            type="button"
            onClick={handleLaunchStudentDrill}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-emerald-500/20 border border-emerald-400/40 text-emerald-100 hover:bg-emerald-500/30 transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Start Interactive Practice ({drafts.length} Qs)
          </button>
        )}

        {drafts.length > 0 && mode === 'faculty' && onFacultyImportDrafts && (
          <button
            type="button"
            onClick={() => void handleFacultyImport()}
            disabled={importing}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-violet-500/25 border border-violet-400/45 text-violet-100 hover:bg-violet-500/35 transition-colors cursor-pointer disabled:opacity-60"
          >
            <CheckCircle2 className="w-4 h-4" />
            {importing
              ? 'Importing...'
              : `Import ${drafts.length} Questions to ${selectedExamTitle || 'Selected Exam'}`}
          </button>
        )}
      </div>

      {/* Generated Section-Separated Question Preview List */}
      {drafts.length > 0 && (() => {
        const indexedDrafts = drafts.map((q, originalIdx) => ({ ...q, originalIdx }));
        const { sections } = groupQuestionsBySection(indexedDrafts);
        const visibleSections =
          activeSectionTab === 'all'
            ? sections
            : sections.filter((s) => s.key === activeSectionTab);

        return (
          <div className="space-y-3 pt-3 border-t border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Layers className="w-3.5 h-3.5 text-violet-300" />
                Generated Questions by Section ({drafts.length})
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowAnswers((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 font-medium hover:bg-cyan-500/25 cursor-pointer"
                >
                  {showAnswers ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showAnswers ? 'Hide Answers & Pages' : 'Show Answers with Page Numbers'}
                </button>
                <button
                  type="button"
                  onClick={() => setDrafts([])}
                  className="text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  Clear Preview
                </button>
              </div>
            </div>

            {/* Separate Section Switcher Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveSectionTab('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  activeSectionTab === 'all'
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-white font-semibold'
                    : 'bg-white/[0.03] border-white/[0.1] text-slate-300 hover:text-white'
                }`}
              >
                All Sections ({drafts.length})
              </button>
              {sections.map((sec) => (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => setActiveSectionTab(sec.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                    activeSectionTab === sec.key
                      ? 'bg-cyan-500/20 border-cyan-400/60 text-white font-semibold'
                      : 'bg-white/[0.03] border-white/[0.1] text-slate-300 hover:text-white'
                  }`}
                >
                  {sec.shortLabel} ({sec.items.length})
                </button>
              ))}
            </div>

            <div className="space-y-4 max-h-[34rem] overflow-y-auto pr-1">
              {visibleSections.map((sec) => (
                <div key={sec.key} className="space-y-2.5">
                  <div className="flex items-center justify-between px-1 pt-1">
                    <h4 className="font-display text-xs font-bold uppercase tracking-wider text-cyan-300">
                      {sec.title} · {sec.items.length} item{sec.items.length === 1 ? '' : 's'}
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {sec.items.map((q) => {
                      const idx = q.originalIdx;
                      const directAnswer =
                        q.correctAnswerText ||
                        (q.type === 'multi_select'
                          ? (q.correctIndices || []).map((i) => q.options?.[i]).filter(Boolean).join('; ')
                          : q.options?.[q.correctIndex] || '');
                      return (
                        <div
                          key={`${q.prompt.slice(0, 20)}_${idx}`}
                          className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-mono text-cyan-300">
                              {q.type.replace('_', ' ')} · {q.difficulty} · {q.points} pts
                              {q.sourcePage ? ` · ${q.sourcePage}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-rose-300 cursor-pointer shrink-0"
                              aria-label="Remove generated question"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <p className="text-xs font-medium text-white leading-relaxed">{q.prompt}</p>
                          {q.options && q.options.length > 0 && (
                            <ul className="space-y-1 text-[11px] text-slate-300">
                              {q.options.map((opt, oIdx) => {
                                const isAns =
                                  showAnswers &&
                                  (q.type === 'multi_select'
                                    ? (q.correctIndices || []).includes(oIdx)
                                    : q.correctIndex === oIdx);
                                return (
                                  <li
                                    key={oIdx}
                                    className={isAns ? 'text-emerald-300 font-semibold' : 'text-slate-400'}
                                  >
                                    {String.fromCharCode(65 + oIdx)}. {opt}
                                    {isAns ? ' ✓' : ''}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          {showAnswers && (
                            <div className="pt-2 mt-1 border-t border-white/[0.07] space-y-1 text-[11px]">
                              <p className="text-emerald-300 font-semibold leading-relaxed">
                                Answer ({q.sourcePage || 'Page 1'}): {directAnswer.slice(0, 240)}
                                {directAnswer.length > 240 ? '…' : ''}
                              </p>
                              {q.explanation && (
                                <p className="text-slate-400 leading-relaxed">
                                  {q.explanation}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
