import path from 'path';
import * as mammoth from 'mammoth';
import readXlsxFile from 'read-excel-file/node';
import { extractPdfText } from '../utils/pdfExtractor';

export const SUPPORTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.csv', '.xlsx'];
export const MAX_FILE_CHARS = 12000;

export interface ExtractedFileContent {
  name: string;
  ext: string;
  sizeBytes: number;
  text: string;
  charCount: number;
  truncated: boolean;
}

/** Format a cell value safely into plain text */
function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().split('T')[0];
  return String(val).replace(/\r?\n/g, ' ').trim();
}

/** Extract clean text from an uploaded file buffer for any supported extension */
export async function extractTextFromBuffer(buffer: Buffer, fileName: string): Promise<ExtractedFileContent> {
  const safeName = path.basename(fileName || 'file');
  const ext = path.extname(safeName).toLowerCase();
  let rawText = '';

  if (ext === '.pdf') {
    rawText = await extractPdfText(buffer);
  } else if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    rawText = result.value || '';
  } else if (ext === '.txt' || ext === '.md' || ext === '.csv') {
    rawText = buffer.toString('utf-8');
  } else if (ext === '.xlsx') {
    const sheets = await readXlsxFile(buffer);
    const sheetsText: string[] = [];
    for (const { sheet: sheetName, data: rows } of sheets) {
      const lines = rows
        .map(row => row.map(cellToString).join(', '))
        .map(line => line.trim())
        .filter(line => line.replace(/,/g, '').trim().length > 0);
      if (lines.length > 0) {
        sheetsText.push(`=== Sheet: ${sheetName} ===\n${lines.join('\n')}`);
      }
    }
    rawText = sheetsText.join('\n\n');
  } else if (ext === '.xls') {
    throw new Error('Legacy binary .xls files are blocked for security. Please save the workbook as .xlsx or .csv and upload again.');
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
    name: safeName,
    ext,
    sizeBytes: buffer.length,
    text,
    charCount,
    truncated
  };
}
