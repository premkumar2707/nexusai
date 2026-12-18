/**
 * Scannable QR Code Generator & Identity Payload Engine for ExamNexus AI
 * Uses ISO/IEC 18004 QR matrices via `qrcode` for pure vector SVG & PNG pass rendering.
 */
import QRCode from 'qrcode';

export interface IdentityQrPayloadInput {
  srn: string;
  displayName?: string;
  role?: string;
  section?: string;
}

export interface QrMatrixResult {
  size: number;
  quietZone: number;
  viewBoxSize: number;
  pathData: string;
  value: string;
  normalizedSrn: string;
}

export interface ParsedIdentityQr {
  srn: string;
  role?: string;
  section?: string;
  name?: string;
}

export function normalizeSrn(raw: string): string {
  const cleaned = (raw || '')
    .toUpperCase()
    .trim()
    .replace(/[^A-Z0-9\-_]/g, '');
  return cleaned || 'EXN-UNASSIGNED';
}

export function buildIdentityQrPayload(input: IdentityQrPayloadInput): string {
  const srn = normalizeSrn(input.srn);
  const params = new URLSearchParams();
  params.set('srn', srn);
  if (input.role) params.set('role', input.role.toUpperCase());
  if (input.section) params.set('sec', input.section.trim());
  if (input.displayName) params.set('name', input.displayName.trim());
  return `EXAMNEXUS://ID?${params.toString()}`;
}

export function parseIdentityQrPayload(raw: string): ParsedIdentityQr | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (trimmed.toUpperCase().startsWith('EXAMNEXUS://ID?')) {
    const queryPart = trimmed.slice('EXAMNEXUS://ID?'.length);
    const params = new URLSearchParams(queryPart);
    const srn = normalizeSrn(params.get('srn') || '');
    if (srn === 'EXN-UNASSIGNED') return null;
    return {
      srn,
      role: params.get('role') || undefined,
      section: params.get('sec') || undefined,
      name: params.get('name') || undefined,
    };
  }
  const srn = normalizeSrn(trimmed);
  return srn === 'EXN-UNASSIGNED' ? null : { srn };
}

export function generateQrMatrix(value: string, quietZone = 2): QrMatrixResult {
  const text = (value || '').trim() || 'EXAMNEXUS://ID?srn=EXN-UNASSIGNED';
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;

  const segments: string[] = [];
  for (let row = 0; row < size; row++) {
    let col = 0;
    while (col < size) {
      if (data[row * size + col]) {
        const startCol = col;
        while (col < size && data[row * size + col]) {
          col++;
        }
        const runLen = col - startCol;
        segments.push(`M${startCol + quietZone},${row + quietZone}h${runLen}v1h-${runLen}z`);
      } else {
        col++;
      }
    }
  }

  const parsed = parseIdentityQrPayload(text);
  return {
    size,
    quietZone,
    viewBoxSize: size + quietZone * 2,
    pathData: segments.join(''),
    value: text,
    normalizedSrn: parsed?.srn || normalizeSrn(text),
  };
}

export async function generateQrPngDataUrl(value: string, width = 360): Promise<string> {
  return QRCode.toDataURL(value || 'EXAMNEXUS://ID?srn=EXN-UNASSIGNED', {
    errorCorrectionLevel: 'M',
    margin: 2,
    width,
    color: {
      dark: '#090d16ff',
      light: '#ffffffff',
    },
  });
}
