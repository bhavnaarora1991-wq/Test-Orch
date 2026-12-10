import React, { useState, useMemo } from 'react';
import { Eye, EyeOff, Upload, Loader2, AlertTriangle } from 'lucide-react';
import { TestCase } from '../types/testCase';
import { extractTestDataFields, TestDataField } from '../utils/testDataExtractor';

interface Props {
  testCases: TestCase[];
  testDataMap: Record<string, Record<string, string>>;
  onTestDataChange: (tcId: string, fieldKey: string, value: string) => void;
  fileNamesMap?: Record<string, Record<string, string>>;
  onFileUpload?: (tcId: string, fieldKey: string, file: File | null) => Promise<void>;
  uploadingKey?: string | null;
}

function TypeBadge({ t }: { t: string }) {
  return (
    <span className={`badge ${t === 'Functional' ? 'badge-func' : 'badge-nfunc'}`}>{t}</span>
  );
}

export default function TestCaseTable({
  testCases,
  testDataMap,
  onTestDataChange,
  fileNamesMap = {},
  onFileUpload,
  uploadingKey = null
}: Props) {
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});

  // Pre-compute required Test Data fields for every test case from its test steps
  const fieldsByTestId = useMemo(() => {
    const map: Record<string, TestDataField[]> = {};
    for (const tc of testCases) {
      map[tc.id] = extractTestDataFields(tc);
    }
    return map;
  }, [testCases]);

  // Grouping cases by category
  const groupedCases = testCases.reduce((acc, tc) => {
    const category = tc.category || 'General';
    if (!acc[category]) acc[category] = [];
    acc[category].push(tc);
    return acc;
  }, {} as Record<string, TestCase[]>);

  const categories = Object.keys(groupedCases);

  const renderFieldInput = (tcId: string, field: TestDataField) => {
    const currentVal = testDataMap[tcId]?.[field.key] ?? '';
    const isMissing = field.required && !currentVal.trim();
    const passKey = `${tcId}_${field.key}`;
    const showPass = Boolean(visiblePasswords[passKey]);

    if (field.type === 'file') {
      const uploadedDisplay = fileNamesMap[tcId]?.[field.key];
      const isUploading = uploadingKey === passKey;
      return (
        <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <label style={{ fontSize: '0.73rem', fontWeight: 600, color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
            {field.label}
            {field.required && <span style={{ color: '#c0392b' }}>*</span>}
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '4px 8px',
                fontSize: '0.74rem',
                borderRadius: 5,
                border: `1px solid ${isMissing ? '#e67e22' : 'var(--border)'}`,
                background: isMissing ? 'rgba(230, 126, 34, 0.06)' : 'var(--surface)',
                cursor: 'pointer',
                color: 'var(--secondary)',
                fontWeight: 500,
                whiteSpace: 'nowrap'
              }}
            >
              {isUploading ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
              {isUploading ? 'Uploading...' : currentVal ? 'Change File' : 'Choose File'}
              <input
                type="file"
                style={{ display: 'none' }}
                onChange={(e) => onFileUpload && onFileUpload(tcId, field.key, e.target.files?.[0] || null)}
              />
            </label>
            {uploadedDisplay ? (
              <span style={{ fontSize: '0.72rem', color: '#27ae60', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={uploadedDisplay}>
                {uploadedDisplay}
              </span>
            ) : currentVal ? (
              <span style={{ fontSize: '0.72rem', color: '#27ae60', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={currentVal}>
                {currentVal.split(/[/\\]/).pop()}
              </span>
            ) : (
              <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>No file selected</span>
            )}
          </div>
        </div>
      );
    }

    return (
      <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <label style={{ fontSize: '0.73rem', fontWeight: 600, color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
          {field.label}
          {field.required ? (
            <span style={{ color: '#c0392b' }}>*</span>
          ) : (
            <span style={{ fontSize: '0.68rem', fontWeight: 400, color: 'var(--muted)' }}>(leave blank)</span>
          )}
        </label>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <input
            type={field.type === 'password' ? (showPass ? 'text' : 'password') : field.type === 'email' ? 'email' : 'text'}
            value={currentVal}
            onChange={(e) => onTestDataChange(tcId, field.key, e.target.value)}
            placeholder={field.placeholder}
            style={{
              width: '100%',
              padding: field.type === 'password' ? '4px 26px 4px 8px' : '4px 8px',
              fontSize: '0.78rem',
              borderRadius: 5,
              border: `1px solid ${isMissing ? '#e67e22' : 'var(--border)'}`,
              background: !field.required && !currentVal ? '#f8fafc' : isMissing ? 'rgba(230, 126, 34, 0.05)' : 'var(--surface)',
              color: 'var(--text)'
            }}
          />
          {field.type === 'password' && (
            <button
              type="button"
              onClick={() => setVisiblePasswords(prev => ({ ...prev, [passKey]: !prev[passKey] }))}
              style={{
                position: 'absolute',
                right: 5,
                background: 'transparent',
                border: 'none',
                padding: 2,
                cursor: 'pointer',
                color: 'var(--muted)',
                display: 'flex',
                alignItems: 'center'
              }}
              title={showPass ? 'Hide password' : 'Show password'}
            >
              {showPass ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="table-wrap">
      {categories.map(category => (
        <div key={category} className="category-section" style={{ marginBottom: '32px' }}>
          <div style={{
            background: 'var(--primary)',
            color: 'white',
            padding: '8px 16px',
            borderRadius: '6px 6px 0 0',
            fontWeight: 700,
            fontSize: '1.1rem',
            display: 'inline-block',
            marginBottom: '-1px'
          }}>
            {category.toUpperCase()} ({groupedCases[category].length})
          </div>
          <table className="test-table" style={{ borderTop: '2px solid var(--primary)' }}>
            <thead>
              <tr>
                <th style={{ width: '75px' }}>ID</th>
                <th style={{ minWidth: '160px' }}>Summary</th>
                <th style={{ minWidth: '140px' }}>Preconditions</th>
                <th style={{ width: '22%', minWidth: '180px' }}>Test Steps</th>
                <th style={{ width: '220px', minWidth: '210px' }}>Test Data</th>
                <th style={{ minWidth: '160px' }}>Expected Result</th>
                <th style={{ width: '110px' }}>Type</th>
              </tr>
            </thead>
            <tbody>
              {groupedCases[category].map((tc) => {
                const fields = fieldsByTestId[tc.id] || [];
                const missingFields = fields.filter(
                  f => f.required && !(testDataMap[tc.id]?.[f.key] || '').trim()
                );
                return (
                  <tr key={tc.id} style={{ verticalAlign: 'top' }}>
                    <td><span className="tc-id">{tc.id}</span></td>
                    <td><span className="tc-summary" style={{ fontWeight: 600 }}>{tc.summary}</span></td>
                    <td>{tc.preconditions}</td>
                    <td>
                      <div className="tc-steps" style={{ whiteSpace: 'pre-line' }}>{tc.testSteps}</div>
                    </td>
                    <td>
                      {fields.length === 0 ? (
                        <span style={{
                          display: 'inline-block',
                          fontSize: '0.74rem',
                          color: 'var(--muted)',
                          background: 'var(--chip-bg)',
                          padding: '4px 10px',
                          borderRadius: 12,
                          fontStyle: 'italic'
                        }}>
                          No input data required
                        </span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {fields.map(f => renderFieldInput(tc.id, f))}
                          {missingFields.length > 0 && (
                            <span style={{ fontSize: '0.69rem', color: '#d35400', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <AlertTriangle size={11} /> Required for execution
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>{tc.expectedResult}</td>
                    <td><TypeBadge t={tc.testType} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
