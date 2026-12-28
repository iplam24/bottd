import { fetchWithTimeout } from './http';
import { cleanWhitespace } from './text';

// Import trực tiếp lib/pdf-parse.js để tránh bug tự đọc file test của pdf-parse v1.1.1
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse: (dataBuffer: Buffer) => Promise<{ text: string; numpages: number }> = require('pdf-parse/lib/pdf-parse.js');

export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  try {
    const parsed = await pdfParse(buffer);
    return cleanWhitespace(parsed.text ?? '');
  } catch {
    return '';
  }
}

export async function fetchAndParsePdf(
  pdfUrl: string,
  timeoutMs = 8000
): Promise<{ ok: boolean; text: string; error?: string }> {
  const res = await fetchWithTimeout(pdfUrl, {
    timeoutMs,
    binary: true,
    maxBytes: 5 * 1024 * 1024,
    headers: {
      Accept: 'application/pdf,*/*;q=0.8',
    },
  });

  if (!res.ok || !res.buffer) {
    return { ok: false, text: '', error: res.error ?? `HTTP ${res.status}` };
  }

  const text = await extractTextFromPdfBuffer(res.buffer);
  return { ok: true, text };
}
