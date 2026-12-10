import writeXlsxFile from 'write-excel-file/browser';
import { TestCase } from '../types/testCase';
import { sanitizeSpreadsheetCell } from '../utils/apiClient';

interface Props {
  testCases: TestCase[];
}

const HEADERS = [
  'Test Case ID',
  'Summary',
  'Preconditions',
  'Test Steps',
  'Expected Result',
  'Test Type',
  'Priority',
  'Category'
];

function toSafeMatrix(testCases: TestCase[]): string[][] {
  return testCases.map((tc) => [
    sanitizeSpreadsheetCell(tc.id),
    sanitizeSpreadsheetCell(tc.summary),
    sanitizeSpreadsheetCell(tc.preconditions),
    sanitizeSpreadsheetCell(tc.testSteps),
    sanitizeSpreadsheetCell(tc.expectedResult),
    sanitizeSpreadsheetCell(tc.testType),
    sanitizeSpreadsheetCell(tc.priority),
    sanitizeSpreadsheetCell(tc.category)
  ]);
}

function escapeCsvField(val: string): string {
  return `"${val.replace(/"/g, '""')}"`;
}

function downloadCSV(testCases: TestCase[]) {
  const rows = [HEADERS, ...toSafeMatrix(testCases)];
  const csv = rows.map(row => row.map(escapeCsvField).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `test_cases_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function downloadXLSX(testCases: TestCase[]) {
  const headerRow = HEADERS.map((h) => ({ type: String, value: h, fontWeight: 'bold' as const }));
  const dataRows = toSafeMatrix(testCases).map((row) =>
    row.map((cell) => ({ type: String, value: cell }))
  );
  const columns = HEADERS.map((h) => ({ width: Math.max(h.length + 4, 22) }));
  await writeXlsxFile([headerRow, ...dataRows], {
    columns,
    sheet: 'Test Cases'
  }).toFile(`test_cases_${Date.now()}.xlsx`);
}

export default function ExportBar({ testCases }: Props) {
  return (
    <div className="export-bar">
      <span className="export-label">📤 Export:</span>
      <button
        id="export-csv"
        className="btn-export csv"
        onClick={() => downloadCSV(testCases)}
        type="button"
      >
        📄 Download CSV
      </button>
      <button
        id="export-xlsx"
        className="btn-export xlsx"
        onClick={() => downloadXLSX(testCases)}
        type="button"
      >
        📊 Download Excel (.xlsx)
      </button>
    </div>
  );
}
