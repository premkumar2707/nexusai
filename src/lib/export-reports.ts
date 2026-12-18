import type { ExamAttempt, KnowledgeGapDiagnostic } from '../types/examnexus.ts';
import { formatDuration } from './analytics.ts';

/**
 * Escapes CSV cell values safely and defends against spreadsheet formula injection.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildAttemptsCsv(attempts: ExamAttempt[]): string {
  const headers = [
    'Attempt ID',
    'Student',
    'Examination',
    'Subject',
    'Status',
    'Score',
    'Max Score',
    'Percentage',
    'Passed',
    'Time Spent',
    'Tab Switches',
    'Integrity Alerts',
  ];

  const rows = attempts.map((a) => [
    a.id,
    a.studentName,
    a.examTitle,
    a.examSubject,
    a.status,
    a.score,
    a.maxScore,
    `${a.percentage}%`,
    a.passed ? 'Yes' : 'No',
    formatDuration(a.timeSpentSeconds || 0),
    a.tabSwitches || 0,
    a.integrityEventsCount || 0,
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Generates a clean printable HTML document and triggers the browser's Print-to-PDF dialog
 * via a hidden iframe (never uses window.open, compatible with sandboxed iframes).
 */
export function printReportAsPdf(params: {
  title: string;
  subtitle: string;
  kpis: Array<{ label: string; value: string }>;
  attempts: ExamAttempt[];
  knowledgeGaps?: KnowledgeGapDiagnostic[];
}): void {
  const esc = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const kpiCards = params.kpis
    .map(
      (k) => `
      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px;background:#f8fafc;">
        <div style="font-size:11px;text-transform:uppercase;color:#475569;letter-spacing:0.06em;">${esc(k.label)}</div>
        <div style="font-size:20px;font-weight:700;color:#0f172a;margin-top:4px;">${esc(k.value)}</div>
      </div>`
    )
    .join('');

  const attemptRows = params.attempts
    .slice(0, 60)
    .map(
      (a) => `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(a.studentName)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(a.examTitle)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(a.score)}/${esc(a.maxScore)} (${esc(a.percentage)}%)</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${a.passed ? 'Passed' : 'Below Target'}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(formatDuration(a.timeSpentSeconds || 0))}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(a.integrityEventsCount || 0)}</td>
      </tr>`
    )
    .join('');

  const gapSection =
    params.knowledgeGaps && params.knowledgeGaps.length > 0
      ? `
      <h2 style="font-size:15px;margin:24px 0 10px;color:#0f172a;">Knowledge-Gap Diagnostics</h2>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>
          <tr style="background:#f1f5f9;text-align:left;">
            <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Topic</th>
            <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Classification</th>
            <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Accuracy</th>
            <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Recommended Action</th>
          </tr>
        </thead>
        <tbody>
          ${params.knowledgeGaps
            .map(
              (g) => `
            <tr>
              <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:600;">${esc(g.topic)}</td>
              <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(g.level)}</td>
              <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(g.accuracy)}% (${esc(g.questionExposure)} items)</td>
              <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${esc(g.recommendedAction)}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`
      : '';

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(params.title)}</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;color:#0f172a;padding:28px;max-width:960px;margin:0 auto;">
  <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1e293b;padding-bottom:12px;">
    <div>
      <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;color:#2563eb;text-transform:uppercase;">EXAMNEXUS AI · Official Performance Report</div>
      <h1 style="font-size:22px;margin:4px 0 2px;">${esc(params.title)}</h1>
      <div style="font-size:12px;color:#475569;">${esc(params.subtitle)}</div>
    </div>
    <div style="font-size:11px;color:#64748b;">Generated ${esc(new Date().toLocaleString())}</div>
  </div>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0;">
    ${kpiCards}
  </div>
  ${gapSection}
  <h2 style="font-size:15px;margin:24px 0 10px;color:#0f172a;">Recorded Examination Attempts (${params.attempts.length})</h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;">
    <thead>
      <tr style="background:#f1f5f9;text-align:left;">
        <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Student</th>
        <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Examination</th>
        <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Score</th>
        <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Outcome</th>
        <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Time</th>
        <th style="padding:8px;border-bottom:1px solid #cbd5e1;">Integrity Alerts</th>
      </tr>
    </thead>
    <tbody>
      ${attemptRows || '<tr><td colspan="6" style="padding:12px;color:#64748b;">No completed attempts recorded yet.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  iframe.contentWindow?.focus();
  setTimeout(() => {
    iframe.contentWindow?.print();
    setTimeout(() => {
      if (iframe.parentNode) document.body.removeChild(iframe);
    }, 1500);
  }, 250);
}
