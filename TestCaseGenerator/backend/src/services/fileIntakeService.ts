import path from 'path';
import * as mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { extractPdfText } from '../utils/pdfExtractor';

export const SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.csv', '.xlsx', '.xls'];
export const MAX_FILE_CHARS = 12000;

export interface ExtractedFileContent {
  name: string;
  ext: string;
  sizeBytes: number;
  text: string;
  charCount: number;
  truncated: boolean;
}

/** Extract clean text from an uploaded file buffer for any supported extension */
export async function extractTextFromBuffer(buffer: Buffer, fileName: string): Promise<ExtractedFileContent> {
  const ext = path.extname(fileName).toLowerCase();
  let rawText = '';

  if (ext === '.pdf') {
    rawText = await extractPdfText(buffer);
  } else if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    rawText = result.value || '';
  } else if (ext === '.txt' || ext === '.md' || ext === '.csv') {
    rawText = buffer.toString('utf-8');
  } else if (ext === '.xlsx' || ext === '.xls') {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetsText: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
      if (csv) {
        sheetsText.push(`=== Sheet: ${sheetName} ===\n${csv}`);
      }
    }
    rawText = sheetsText.join('\n\n');
  } else {
    throw new Error(`Unsupported file type "${ext}". Supported formats: ${SUPPORTED_EXTENSIONS.join(', ')}`);
  }

  const cleaned = rawText.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const charCount = cleaned.length;
  const truncated = charCount > MAX_FILE_CHARS;
  const text = truncated
    ? cleaned.slice(0, MAX_FILE_CHARS) + '\n\n[...document truncated to stay within LLM token limit]'
    : cleaned;

  return {
    name: path.basename(fileName),
    ext,
    sizeBytes: buffer.length,
    text,
    charCount,
    truncated
  };
}
