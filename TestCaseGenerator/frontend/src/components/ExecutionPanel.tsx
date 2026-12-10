import React, { useState, useEffect, useMemo } from 'react';
import {
  Play,
  Save,
  CheckCircle,
  XCircle,
  AlertCircle,
  Clock,
  MinusCircle,
  RotateCcw,
  Globe,
  Code,
  FileText,
  Camera,
  X,
  Copy,
  Check,
  FastForward,
  Loader2,
  Eye,
  EyeOff,
  Upload,
  AlertTriangle,
  KeyRound,
  Pencil
} from 'lucide-react';
import { TestCase } from '../types/testCase';
import { apiFetch, ensureSessionToken, getAuthorizedAssetUrl } from '../utils/apiClient';
import { extractTestDataFields, TestDataField } from '../utils/testDataExtractor';

export type ExecutionStatus = 'Not Started' | 'In Progress' | 'Pass' | 'Fail' | 'Blocked' | 'Not Applicable';

export interface TestExecutionDetail {
  status: 'Pass' | 'Fail';
  displayStatus?: ExecutionStatus;
  durationFormatted: string;
  logs: string[];
  screenshotUrl?: string;
  error?: string;
  script?: string;
  targetUrl?: string;
  missingFields?: string[];
}

interface Props {
  testCases: TestCase[];
  results: Record<string, ExecutionStatus>;
  executionDetails?: Record<string, TestExecutionDetail>;
  onSaveExecutionDetail?: (tcId: string, detail: TestExecutionDetail) => void;
  onClearExecutionDetails?: () => void;
  onStatusChange: (id: string, status: ExecutionStatus) => void;
  onUpdateTestCase?: (tcId: string, updates: Partial<TestCase>) => void;
  onResetAll?: () => void;
  targetUrl: string;
  onTargetUrlChange: (url: string) => void;
  validCredentials: { username: string; password: string };
  onValidCredentialsChange: (creds: { username: string; password: string }) => void;
  testDataMap: Record<string, Record<string, string>>;
  onTestDataChange: (tcId: string, fieldKey: string, value: string) => void;
  fileNamesMap?: Record<string, Record<string, string>>;
  onFileUpload?: (tcId: string, fieldKey: string, file: File | null) => Promise<void>;
  uploadingKey?: string | null;
  onGoToCreateCases?: () => void;
}

export default function ExecutionPanel({
  testCases,
  results,
  executionDetails: externalExecutionDetails,
  onSaveExecutionDetail,
  onClearExecutionDetails,
  onStatusChange,
  onUpdateTestCase,
  onResetAll,
  targetUrl,
  onTargetUrlChange,
  validCredentials,
  onValidCredentialsChange,
  testDataMap,
  onTestDataChange,
  fileNamesMap = {},
  onFileUpload,
  uploadingKey = null,
  onGoToCreateCases
}: Props) {
  const [mode, setMode] = useState<'manual' | 'automation'>('automation');
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [isRunningAll, setIsRunningAll] = useState(false);
  const [headless, setHeadless] = useState(true);
  const [keepSession, setKeepSession] = useState(true);
  const [showValidPwd, setShowValidPwd] = useState(false);

  // Show/hide password toggle inside edit/prompt modal
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});

  // Stored execution details (lifted to App.tsx when provided so switching tabs during Run All never drops reports)
  const [localExecutionDetails, setLocalExecutionDetails] = useState<Record<string, TestExecutionDetail>>(() => {
    try {
      return JSON.parse(localStorage.getItem('playwright_execution_details') || '{}');
    } catch {
      return {};
    }
  });
  const executionDetails = externalExecutionDetails ?? localExecutionDetails;

  const saveDetail = (tcId: string, detail: TestExecutionDetail) => {
    if (onSaveExecutionDetail) {
      onSaveExecutionDetail(tcId, detail);
    } else {
      setLocalExecutionDetails(prev => {
        const next = { ...prev, [tcId]: detail };
        try {
          localStorage.setItem('playwright_execution_details', JSON.stringify(next));
        } catch {}
        return next;
      });
    }
  };

  const clearDetails = () => {
    if (onClearExecutionDetails) {
      onClearExecutionDetails();
    } else {
      setLocalExecutionDetails({});
      localStorage.removeItem('playwright_execution_details');
    }
  };

  // Modal states
  const [activeScriptModal, setActiveScriptModal] = useState<{ id: string; script: string; summary: string } | null>(null);
  const [activeReportModal, setActiveReportModal] = useState<{ id: string; summary: string; detail: TestExecutionDetail } | null>(null);
  const [promptDataModal, setPromptDataModal] = useState<{ tc: TestCase; fields: TestDataField[]; runAfterSave: boolean } | null>(null);
  const [editScenarioModal, setEditScenarioModal] = useState<{
    id: string;
    summary: string;
    testSteps: string;
    expectedResult: string;
    actualResult: string;
  } | null>(null);
  const [actualTooltip, setActualTooltip] = useState<{
    text: string;
    top: number;
    left: number;
    placeAbove: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [, setTokenTick] = useState(0);

  // Ensure session token is ready so screenshot <img> URLs always carry the live token
  useEffect(() => {
    ensureSessionToken().then(() => setTokenTick(t => t + 1)).catch(() => {});
  }, []);

  // Pre-compute extracted test data fields for every test case
  const fieldsByTestId = useMemo(() => {
    const map: Record<string, TestDataField[]> = {};
    for (const tc of testCases) {
      map[tc.id] = extractTestDataFields(tc);
    }
    return map;
  }, [testCases]);

  // Sync fallback local state only when not controlled by App.tsx
  useEffect(() => {
    if (externalExecutionDetails !== undefined) return;
    try {
      localStorage.setItem('playwright_execution_details', JSON.stringify(localExecutionDetails));
    } catch {}
  }, [localExecutionDetails, externalExecutionDetails]);

  const getMissingRequiredFields = (tcId: string): TestDataField[] => {
    const fields = fieldsByTestId[tcId] || [];
    const data = testDataMap[tcId] || {};
    return fields.filter(f => f.required && (!data[f.key] || !String(data[f.key]).trim()));
  };

  const statusOptions: ExecutionStatus[] = [
    'Not Started',
    'In Progress',
    'Pass',
    'Fail',
    'Blocked',
    'Not Applicable'
  ];

  const getStatusIcon = (status: ExecutionStatus) => {
    switch (status) {
      case 'Pass': return <CheckCircle size={16} color="#27ae60" />;
      case 'Fail': return <XCircle size={16} color="#c0392b" />;
      case 'Blocked': return <AlertCircle size={16} color="#f39c12" />;
      case 'In Progress': return <Loader2 size={16} color="#2980b9" className="animate-spin" />;
      case 'Not Applicable': return <MinusCircle size={16} color="#7f8c8d" />;
      default: return <Clock size={16} color="#bdc3c7" />;
    }
  };

  /** Execute a single test case with Playwright using saved Test Data + remembered Valid Credentials */
  const executePlaywright = async (tc: TestCase): Promise<boolean> => {
    if (!targetUrl.trim()) {
      alert('Please enter a Target App URL before running Playwright automation.');
      return false;
    }

    setExecutingId(tc.id);
    onStatusChange(tc.id, 'In Progress');

    const activeData = testDataMap[tc.id] ?? {};

    try {
      const res = await apiFetch('/api/automation/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          testCase: tc,
          targetUrl: targetUrl.trim(),
          headless,
          keepSession,
          testData: activeData,
          validCredentials
        })
      });

      const data = await res.json();

      if (res.ok && data.success) {
        const statusResult: ExecutionStatus = data.status === 'Pass' ? 'Pass' : 'Fail';
        onStatusChange(tc.id, statusResult);

        if (onUpdateTestCase) {
          if (data.status === 'Pass') {
            const passLog = (data.logs || []).find((l: string) => l.includes('PASS ('));
            const cleanPass = passLog
              ? passLog.replace(/^\[[^\]]+\]\s*/, '')
              : `Passed — All steps and assertions verified (${data.durationFormatted || '0.00s'}).`;
            onUpdateTestCase(tc.id, { actualResult: cleanPass });
          } else {
            onUpdateTestCase(tc.id, { actualResult: data.error || 'Execution failed' });
          }
        }

        saveDetail(tc.id, {
          status: data.status === 'Pass' ? 'Pass' : 'Fail',
          displayStatus: statusResult,
          durationFormatted: data.durationFormatted || '0.00s',
          logs: data.logs || [],
          screenshotUrl: data.screenshotUrl || undefined,
          error: data.error,
          script: data.script,
          targetUrl: data.targetUrl || targetUrl,
          missingFields: data.missingFields
        });

        return data.status === 'Pass';
      } else {
        onStatusChange(tc.id, 'Fail');
        if (onUpdateTestCase) {
          onUpdateTestCase(tc.id, { actualResult: data.error || 'Failed to execute test' });
        }
        saveDetail(tc.id, {
          status: 'Fail',
          displayStatus: 'Fail',
          durationFormatted: '0.00s',
          logs: [`Execution failed to start: ${data.error || 'Server error'}`],
          error: data.error || 'Failed to execute test',
          targetUrl
        });
        return false;
      }
    } catch (err: any) {
      onStatusChange(tc.id, 'Fail');
      saveDetail(tc.id, {
        status: 'Fail',
        displayStatus: 'Fail',
        durationFormatted: '0.00s',
        logs: [`Network error communicating with backend: ${err?.message}`],
        error: err?.message || 'Network error',
        targetUrl
      });
      return false;
    } finally {
      setExecutingId(null);
    }
  };

  /** Handle clicking Run on a single row */
  const handleRunSingle = (tc: TestCase) => {
    const missing = getMissingRequiredFields(tc.id);
    if (missing.length > 0) {
      setPromptDataModal({
        tc,
        fields: fieldsByTestId[tc.id] || [],
        runAfterSave: true
      });
      return;
    }
    executePlaywright(tc);
  };

  /** Execute all test cases sequentially */
  const runAllAutomation = async () => {
    if (isRunningAll || executingId) return;
    if (!targetUrl.trim()) {
      alert('Please enter a Target App URL before running Playwright automation.');
      return;
    }
    setIsRunningAll(true);

    for (const tc of testCases) {
      await executePlaywright(tc);
    }

    setIsRunningAll(false);
  };

  /** Open Playwright script modal */
  const handleViewScript = async (tc: TestCase) => {
    try {
      const res = await apiFetch('/api/automation/generate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          testCase: tc,
          targetUrl: targetUrl || '',
          testData: testDataMap[tc.id] || {}
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setActiveScriptModal({
          id: tc.id,
          summary: tc.summary,
          script: data.fullSpec || data.scriptBody
        });
      } else {
        alert('Could not generate script: ' + (data.error || 'Unknown error'));
      }
    } catch (e: any) {
      alert('Error fetching script: ' + e?.message);
    }
  };

  const handleCopyScript = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = () => {
    alert('Results are automatically saved as you execute!');
  };

  const renderModalFieldInput = (tcId: string, field: TestDataField) => {
    const currentVal = testDataMap[tcId]?.[field.key] ?? '';
    const isMissing = field.required && !currentVal.trim();
    const passKey = `${tcId}_${field.key}`;
    const showPass = Boolean(visiblePasswords[passKey]);

    if (field.type === 'file') {
      const uploadedDisplay = fileNamesMap[tcId]?.[field.key];
      const isUploading = uploadingKey === passKey;
      return (
        <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--secondary)' }}>
            {field.label} {field.required && <span style={{ color: '#c0392b' }}>*</span>}
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 12px',
                fontSize: '0.82rem',
                borderRadius: 6,
                border: `1px solid ${isMissing ? '#e67e22' : 'var(--border)'}`,
                background: isMissing ? 'rgba(230, 126, 34, 0.06)' : 'var(--surface)',
                cursor: 'pointer',
                color: 'var(--secondary)',
                fontWeight: 500
              }}
            >
              {isUploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
              {isUploading ? 'Uploading...' : currentVal ? 'Change File' : 'Choose File'}
              <input
                type="file"
                style={{ display: 'none' }}
                onChange={(e) => onFileUpload && onFileUpload(tcId, field.key, e.target.files?.[0] || null)}
              />
            </label>
            <span style={{ fontSize: '0.8rem', color: currentVal ? '#27ae60' : 'var(--muted)' }}>
              {uploadedDisplay || (currentVal ? currentVal.split(/[/\\]/).pop() : 'No file selected')}
            </span>
          </div>
        </div>
      );
    }

    return (
      <div key={field.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--secondary)' }}>
          {field.label}{' '}
          {field.required ? (
            <span style={{ color: '#c0392b' }}>*</span>
          ) : (
            <span style={{ fontSize: '0.73rem', fontWeight: 400, color: 'var(--muted)' }}>(leave blank per test step)</span>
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
              padding: field.type === 'password' ? '8px 32px 8px 10px' : '8px 10px',
              fontSize: '0.88rem',
              borderRadius: 6,
              border: `1px solid ${isMissing ? '#e67e22' : 'var(--border)'}`,
              background: isMissing ? 'rgba(230, 126, 34, 0.05)' : 'var(--surface)',
              color: 'var(--text)'
            }}
          />
          {field.type === 'password' && (
            <button
              type="button"
              onClick={() => setVisiblePasswords(prev => ({ ...prev, [passKey]: !prev[passKey] }))}
              style={{
                position: 'absolute',
                right: 8,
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
              {showPass ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          )}
        </div>
      </div>
    );
  };

  if (testCases.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', background: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border)' }}>
        <p style={{ color: 'var(--muted)' }}>No test cases available to execute. Please generate test cases first.</p>
      </div>
    );
  }

  return (
    <div className="execution-panel">
      {/* Mode Switcher */}
      <div style={{ display: 'flex', gap: '16px', marginBottom: '24px' }}>
        <button
          className={`btn ${mode === 'manual' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setMode('manual')}
          style={{ flex: 1, padding: '12px', fontSize: '0.95rem', fontWeight: 600 }}
        >
          Execute Manually
        </button>
        <button
          className={`btn ${mode === 'automation' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setMode('automation')}
          style={{ flex: 1, padding: '12px', fontSize: '0.95rem', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
        >
          <Play size={18} /> Execute with Automation (Playwright)
        </button>
      </div>

      {/* Main Results & Controls Card */}
      <div className="results-card" style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 24, boxShadow: 'var(--shadow)' }}>

        {/* Header Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
              {mode === 'manual' ? 'Execute Manually and Save' : 'Playwright Automated Testing Engine'}
            </h2>
            {mode === 'automation' && (
              <p style={{ color: 'var(--muted)', fontSize: '0.85rem', marginTop: 4 }}>
                Uses the <strong>Target URL</strong>, <strong>Valid Credentials</strong>, and <strong>Test Data</strong> remembered from <em>Create Test Cases</em>.
              </p>
            )}
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            {mode === 'automation' && (
              <button
                className="btn btn-primary"
                onClick={runAllAutomation}
                disabled={isRunningAll || executingId !== null}
                style={{ fontSize: '0.85rem', padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 6, background: '#1e3a5f' }}
              >
                {isRunningAll ? <><Loader2 size={15} className="animate-spin" /> Running All Tests...</> : <><FastForward size={15} /> Run All Automation</>}
              </button>
            )}

            <button
              className="btn btn-secondary"
              onClick={() => {
                if (onResetAll) {
                  onResetAll();
                } else {
                  testCases.forEach(tc => onStatusChange(tc.id, 'Not Started'));
                }
                clearDetails();
                apiFetch('/api/automation/clear-session', { method: 'POST' }).catch(() => {});
              }}
              style={{ fontSize: '0.85rem', padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
              title="Reset all test case statuses to Not Started"
            >
              <RotateCcw size={15} /> Reset All to Not Started
            </button>

            {mode === 'manual' && (
              <button className="btn btn-primary" onClick={handleSave} style={{ opacity: 0.8 }}>
                <Save size={18} /> Auto-Saving...
              </button>
            )}
          </div>
        </div>

        {/* Remembered Target URL & Valid Credentials Card */}
        <div style={{
          padding: '14px 18px',
          background: 'rgba(75, 108, 183, 0.05)',
          borderRadius: 10,
          border: '1px solid var(--border)',
          marginBottom: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 12
        }}>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 4 }}>
                <Globe size={14} color="var(--primary)" /> Target App URL
              </label>
              <input
                type="text"
                value={targetUrl}
                onChange={(e) => onTargetUrlChange(e.target.value)}
                placeholder="https://your-app-url.com"
                style={{
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '0.84rem',
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'var(--surface)'
                }}
              />
            </div>

            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 4 }}>
                <KeyRound size={13} color="var(--primary)" /> Valid Username / Email
              </label>
              <input
                type="text"
                value={validCredentials.username}
                onChange={(e) => onValidCredentialsChange({ ...validCredentials, username: e.target.value })}
                placeholder="Remembered from Create Test Cases"
                style={{
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '0.84rem',
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'var(--surface)'
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 4 }}>
                Valid Password
              </label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showValidPwd ? 'text' : 'password'}
                  value={validCredentials.password}
                  onChange={(e) => onValidCredentialsChange({ ...validCredentials, password: e.target.value })}
                  placeholder="Remembered from Create Test Cases"
                  style={{
                    width: '100%',
                    padding: '7px 30px 7px 10px',
                    fontSize: '0.84rem',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    background: 'var(--surface)'
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowValidPwd(prev => !prev)}
                  style={{
                    position: 'absolute',
                    right: 7,
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--muted)',
                    display: 'flex',
                    alignItems: 'center',
                    padding: 2
                  }}
                  title={showValidPwd ? 'Hide password' : 'Show password'}
                >
                  {showValidPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          </div>

          {mode === 'automation' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, paddingTop: 4, borderTop: '1px solid rgba(0,0,0,0.06)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={headless}
                    onChange={(e) => setHeadless(e.target.checked)}
                    style={{ cursor: 'pointer', width: 'auto' }}
                  />
                  <span style={{ fontWeight: 500 }}>Headless Mode</span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                    {headless ? '(Background)' : '(Visible Chrome)'}
                  </span>
                </label>

                <label
                  style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer', userSelect: 'none' }}
                  title="Reuse login cookies across sequential tests and auto-authenticate with valid credentials for post-login scenarios"
                >
                  <input
                    type="checkbox"
                    checked={keepSession}
                    onChange={(e) => setKeepSession(e.target.checked)}
                    style={{ cursor: 'pointer', width: 'auto' }}
                  />
                  <span style={{ fontWeight: 500 }}>Keep Session / Auto-Login for Post-Login Tests</span>
                </label>
              </div>

              {onGoToCreateCases && (
                <button
                  type="button"
                  onClick={onGoToCreateCases}
                  style={{ background: 'transparent', border: 'none', color: 'var(--primary)', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}
                >
                  Edit Test Data on Create Test Cases &rarr;
                </button>
              )}
            </div>
          )}
        </div>

        {/* Test Cases Table */}
        <div className="table-wrapper" style={{ overflowX: 'auto' }}>
          <table className="test-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <thead>
              <tr>
                <th style={{ width: '76px' }}>ID</th>
                <th style={{ width: 'auto' }}>Test Scenario</th>
                <th style={{ width: '250px' }}>Test Data</th>
                <th style={{ width: '215px' }}>Status</th>
                {mode === 'automation' && <th style={{ width: '210px' }}>Automation Actions</th>}
              </tr>
            </thead>
            <tbody>
              {testCases.map((tc) => {
                const currentStatus = results[tc.id] || 'Not Started';
                const storedDetail = executionDetails[tc.id];
                const hasExecuted =
                  Boolean(storedDetail) ||
                  (currentStatus !== 'Not Started' && currentStatus !== 'In Progress') ||
                  Boolean(tc.actualResult && tc.actualResult.trim());
                const detail: TestExecutionDetail | undefined = storedDetail
                  ? storedDetail
                  : hasExecuted
                  ? {
                      status: currentStatus === 'Pass' ? 'Pass' : 'Fail',
                      displayStatus: currentStatus,
                      durationFormatted: '—',
                      logs: [
                        `Status: ${currentStatus}`,
                        ...(tc.expectedResult ? [`Expected Result: ${tc.expectedResult}`] : []),
                        ...(tc.actualResult ? [`Actual Result: ${tc.actualResult}`] : [])
                      ],
                      error: currentStatus === 'Fail' ? tc.actualResult || 'Execution failed' : undefined,
                      targetUrl: targetUrl || undefined
                    }
                  : undefined;
                const isRunningThis = executingId === tc.id;
                const fields = fieldsByTestId[tc.id] || [];
                const tcData = testDataMap[tc.id] || {};
                const missingFields = getMissingRequiredFields(tc.id);
                const fullActual = tc.actualResult || detail?.error || '';
                const isLongActual = fullActual.length > 150;
                const displayedActual = isLongActual ? `${fullActual.slice(0, 150)}...` : fullActual;

                return (
                  <tr key={tc.id} style={{ borderBottom: '1px solid var(--border)', verticalAlign: 'top' }}>
                    <td style={{ paddingTop: 14 }}><strong>{tc.id}</strong></td>
                    <td style={{ paddingTop: 14, paddingBottom: 14, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                      <div style={{ fontWeight: 600, marginBottom: '6px', color: 'var(--text)' }}>{tc.summary}</div>

                      <div style={{ marginBottom: 8 }}>
                        <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--secondary)', textTransform: 'uppercase', letterSpacing: '0.3px', marginBottom: 2 }}>
                          Steps
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--muted)', lineHeight: 1.45, whiteSpace: 'pre-line', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
                          {tc.testSteps || '—'}
                        </div>
                      </div>

                      <div style={{
                        marginBottom: 6,
                        padding: '6px 10px',
                        borderRadius: 6,
                        background: 'var(--surface-muted)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '0.8rem',
                        lineHeight: 1.4,
                        overflowWrap: 'anywhere',
                        wordBreak: 'break-word'
                      }}>
                        <span style={{ fontWeight: 700, color: 'var(--secondary)' }}>Expected Result: </span>
                        <span style={{ color: 'var(--text)' }}>{tc.expectedResult || '—'}</span>
                      </div>

                      <div style={{
                        marginBottom: 6,
                        padding: '6px 10px',
                        borderRadius: 6,
                        background: currentStatus === 'Pass'
                          ? 'rgba(39, 174, 96, 0.08)'
                          : currentStatus === 'Fail'
                          ? 'rgba(192, 57, 43, 0.08)'
                          : 'var(--surface-muted)',
                        border: `1px solid ${
                          currentStatus === 'Pass'
                            ? 'rgba(39, 174, 96, 0.25)'
                            : currentStatus === 'Fail'
                            ? 'rgba(192, 57, 43, 0.25)'
                            : 'var(--border-subtle)'
                        }`,
                        fontSize: '0.8rem',
                        lineHeight: 1.4,
                        overflowWrap: 'anywhere',
                        wordBreak: 'break-word'
                      }}>
                        <span style={{ fontWeight: 700, color: 'var(--secondary)' }}>Actual Result: </span>
                        <span style={{ color: fullActual ? 'var(--text)' : 'var(--muted)', fontStyle: fullActual ? 'normal' : 'italic' }}>
                          {fullActual ? displayedActual : 'Not recorded yet'}
                        </span>
                        {isLongActual && (
                          <span
                            onMouseEnter={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              const tooltipWidth = 440;
                              const maxLeft = Math.max(16, window.innerWidth - tooltipWidth - 16);
                              const left = Math.min(Math.max(16, rect.left), maxLeft);
                              const placeAbove = rect.bottom + 210 > window.innerHeight;
                              setActualTooltip({
                                text: fullActual,
                                top: placeAbove ? rect.top - 8 : rect.bottom + 8,
                                left,
                                placeAbove
                              });
                            }}
                            onMouseLeave={() => setActualTooltip(null)}
                            style={{
                              marginLeft: 6,
                              color: 'var(--primary)',
                              fontWeight: 600,
                              fontSize: '0.76rem',
                              textDecoration: 'underline',
                              cursor: 'pointer',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            See More
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setEditScenarioModal({
                            id: tc.id,
                            summary: tc.summary || '',
                            testSteps: tc.testSteps || '',
                            expectedResult: tc.expectedResult || '',
                            actualResult: tc.actualResult || ''
                          })
                        }
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 0,
                          fontSize: '0.74rem',
                          color: 'var(--primary)',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontWeight: 600
                        }}
                      >
                        <Pencil size={11} /> Edit Steps, Expected &amp; Actual
                      </button>
                    </td>

                    {/* ── Test Data Column (Fetched from Create Test Cases) ── */}
                    <td style={{ paddingTop: 12, paddingBottom: 12 }}>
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
                          {validCredentials.username ? 'Uses remembered session' : 'No input data required'}
                        </span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          {fields.map(field => {
                            const val = tcData[field.key] ?? '';
                            const missing = field.required && !val.trim();
                            const displayVal = !val
                              ? field.required
                                ? 'Missing'
                                : '(blank)'
                              : field.type === 'password'
                              ? '••••••••'
                              : field.type === 'file'
                              ? (fileNamesMap[tc.id]?.[field.key] || val.split(/[/\\]/).pop())
                              : val;
                            return (
                              <div
                                key={field.key}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 6,
                                  fontSize: '0.76rem',
                                  padding: '3px 8px',
                                  borderRadius: 5,
                                  background: missing ? 'rgba(230, 126, 34, 0.1)' : '#f8fafc',
                                  border: `1px solid ${missing ? 'rgba(230, 126, 34, 0.4)' : 'var(--border)'}`
                                }}
                              >
                                <span style={{ fontWeight: 600, color: 'var(--secondary)' }}>{field.label}:</span>
                                <span style={{ color: missing ? '#d35400' : 'var(--text)', fontWeight: missing ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 135 }} title={field.type === 'password' ? 'Hidden' : val}>
                                  {displayVal}
                                </span>
                              </div>
                            );
                          })}
                          <button
                            type="button"
                            onClick={() => setPromptDataModal({ tc, fields, runAfterSave: false })}
                            style={{
                              alignSelf: 'flex-start',
                              marginTop: 2,
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              fontSize: '0.73rem',
                              color: missingFields.length > 0 ? '#d35400' : 'var(--primary)',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontWeight: 600
                            }}
                          >
                            {missingFields.length > 0 ? (
                              <><AlertTriangle size={11} /> Fill Missing Data</>
                            ) : (
                              <><Pencil size={11} /> Edit</>
                            )}
                          </button>
                        </div>
                      )}
                    </td>

                    {/* ── Status Column ── */}
                    <td style={{ paddingTop: 14 }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {getStatusIcon(currentStatus)}
                          {mode === 'manual' ? (
                            <select
                              value={currentStatus}
                              onChange={(e) => onStatusChange(tc.id, e.target.value as ExecutionStatus)}
                              style={{ padding: '4px 8px', fontSize: '0.85rem', borderRadius: 4, border: '1px solid var(--border)' }}
                            >
                              {statusOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                            </select>
                          ) : (
                            <span style={{
                              fontWeight: 600,
                              fontSize: '0.85rem',
                              color: currentStatus === 'Pass' ? '#27ae60' : currentStatus === 'Fail' ? '#c0392b' : currentStatus === 'In Progress' ? '#2980b9' : 'var(--text)'
                            }}>
                              {currentStatus}
                            </span>
                          )}
                        </div>

                        {mode === 'automation' && detail?.durationFormatted && detail.durationFormatted !== '—' && currentStatus !== 'In Progress' && currentStatus !== 'Not Started' && (
                          <span style={{ fontSize: '0.74rem', color: 'var(--muted)', marginLeft: 24 }}>
                            ⏱ {detail.durationFormatted}
                          </span>
                        )}

                        {mode === 'automation' && currentStatus === 'Fail' && detail?.error && (
                          <div
                            onClick={() => setActiveReportModal({ id: tc.id, summary: tc.summary, detail })}
                            title="Click to inspect full failure report & screenshot"
                            style={{
                              marginTop: 4,
                              padding: '5px 8px',
                              borderRadius: 6,
                              background: '#fdecea',
                              border: '1px solid rgba(192, 57, 43, 0.2)',
                              color: '#b91c1c',
                              fontSize: '0.73rem',
                              lineHeight: 1.35,
                              cursor: 'pointer',
                              overflowWrap: 'anywhere',
                              wordBreak: 'break-word'
                            }}
                          >
                            <strong>Reason:</strong>{' '}
                            {detail.error.length > 115 ? `${detail.error.slice(0, 115)}...` : detail.error}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* ── Automation Actions Column ── */}
                    {mode === 'automation' && (
                      <td style={{ paddingTop: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            className="btn btn-primary"
                            style={{
                              padding: '5px 10px',
                              fontSize: '0.8rem',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                              background: isRunningThis ? 'var(--muted)' : 'var(--primary)'
                            }}
                            onClick={() => handleRunSingle(tc)}
                            disabled={isRunningThis || isRunningAll}
                            title="Execute with Playwright"
                          >
                            {isRunningThis ? (
                              <><Loader2 size={13} className="animate-spin" /> Running...</>
                            ) : (
                              <><Play size={13} /> Run</>
                            )}
                          </button>

                          <button
                            className="btn btn-secondary"
                            style={{ padding: '5px 8px', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: 4 }}
                            onClick={() => handleViewScript(tc)}
                            title="View / Copy Playwright Test Script"
                          >
                            <Code size={13} /> Script
                          </button>

                          {detail && (
                            <button
                              className="btn btn-secondary"
                              style={{
                                padding: '5px 8px',
                                fontSize: '0.8rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4,
                                color: detail.status === 'Pass' ? '#27ae60' : '#c0392b',
                                borderColor: detail.status === 'Pass' ? 'rgba(39, 174, 96, 0.35)' : 'rgba(192, 57, 43, 0.35)'
                              }}
                              onClick={() => setActiveReportModal({ id: tc.id, summary: tc.summary, detail })}
                              title="View Logs & Screenshot"
                            >
                              <Camera size={13} /> Report
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── Hover Tooltip Box for Full Actual Result ───────── */}
      {actualTooltip && (
        <div
          style={{
            position: 'fixed',
            top: actualTooltip.top,
            left: actualTooltip.left,
            transform: actualTooltip.placeAbove ? 'translateY(-100%)' : 'none',
            width: '440px',
            maxWidth: 'calc(100vw - 32px)',
            maxHeight: '260px',
            overflowY: 'auto',
            padding: '12px 14px',
            background: 'var(--surface)',
            color: 'var(--text)',
            border: '1.5px solid var(--border)',
            borderRadius: 10,
            boxShadow: '0 14px 32px rgba(24, 40, 72, 0.22)',
            fontSize: '0.8rem',
            lineHeight: 1.5,
            zIndex: 2500,
            pointerEvents: 'none',
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
            whiteSpace: 'pre-wrap'
          }}
        >
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--secondary)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
            Full Actual Result
          </div>
          {actualTooltip.text}
        </div>
      )}

      {/* ─── Modal 0A: Edit Test Scenario (Steps, Expected & Actual Results) ───────── */}
      {editScenarioModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.55)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1050,
          padding: 20
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: 12,
            width: '100%',
            maxWidth: 640,
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            border: '1px solid var(--border)'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)'
            }}>
              <div>
                <h3 style={{ fontSize: '1.08rem', color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Pencil size={17} color="var(--primary)" />
                  Edit Test Scenario ({editScenarioModal.id})
                </h3>
                <p style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 2 }}>
                  {editScenarioModal.summary}
                </p>
              </div>
              <button
                onClick={() => setEditScenarioModal(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 6 }}>
                  Test Steps
                </label>
                <textarea
                  rows={5}
                  value={editScenarioModal.testSteps}
                  onChange={(e) => setEditScenarioModal(prev => (prev ? { ...prev, testSteps: e.target.value } : null))}
                  placeholder="1. Enter username&#10;2. Enter password&#10;3. Click Login"
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    fontSize: '0.86rem',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    fontFamily: 'inherit',
                    lineHeight: 1.5,
                    resize: 'vertical'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 6 }}>
                  Expected Result
                </label>
                <textarea
                  rows={3}
                  value={editScenarioModal.expectedResult}
                  onChange={(e) => setEditScenarioModal(prev => (prev ? { ...prev, expectedResult: e.target.value } : null))}
                  placeholder="Describe the expected outcome..."
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    fontSize: '0.86rem',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    fontFamily: 'inherit',
                    lineHeight: 1.5,
                    resize: 'vertical'
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 6 }}>
                  Actual Result
                </label>
                <textarea
                  rows={3}
                  value={editScenarioModal.actualResult}
                  onChange={(e) => setEditScenarioModal(prev => (prev ? { ...prev, actualResult: e.target.value } : null))}
                  placeholder="Record the actual observed result..."
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    fontSize: '0.86rem',
                    borderRadius: 6,
                    border: '1px solid var(--border)',
                    fontFamily: 'inherit',
                    lineHeight: 1.5,
                    resize: 'vertical'
                  }}
                />
              </div>
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 10,
              padding: '14px 20px',
              borderTop: '1px solid var(--border)'
            }}>
              <button
                className="btn btn-secondary"
                onClick={() => setEditScenarioModal(null)}
                style={{ fontSize: '0.85rem' }}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  if (onUpdateTestCase && editScenarioModal) {
                    onUpdateTestCase(editScenarioModal.id, {
                      testSteps: editScenarioModal.testSteps,
                      expectedResult: editScenarioModal.expectedResult,
                      actualResult: editScenarioModal.actualResult
                    });
                  }
                  setEditScenarioModal(null);
                }}
                style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem' }}
              >
                <Save size={14} /> Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 0: Edit / Fill Missing Test Data ───────── */}
      {promptDataModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.55)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1050,
          padding: 20
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: 12,
            width: '100%',
            maxWidth: 540,
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            border: '1px solid var(--border)'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)'
            }}>
              <div>
                <h3 style={{ fontSize: '1.08rem', color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={18} color="var(--primary)" />
                  Test Data for {promptDataModal.tc.id}
                </h3>
                <p style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 2 }}>
                  {promptDataModal.tc.summary}
                </p>
              </div>
              <button
                onClick={() => setPromptDataModal(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'rgba(75, 108, 183, 0.06)',
                border: '1px solid var(--border)',
                fontSize: '0.8rem',
                color: 'var(--secondary)',
                whiteSpace: 'pre-line',
                lineHeight: 1.45
              }}>
                <strong>Test Steps:</strong>{'\n'}
                {promptDataModal.tc.testSteps}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {promptDataModal.fields.map(field => renderModalFieldInput(promptDataModal.tc.id, field))}
              </div>
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 10,
              padding: '14px 20px',
              borderTop: '1px solid var(--border)'
            }}>
              <button
                className="btn btn-secondary"
                onClick={() => setPromptDataModal(null)}
                style={{ fontSize: '0.85rem' }}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                disabled={promptDataModal.runAfterSave && getMissingRequiredFields(promptDataModal.tc.id).length > 0}
                onClick={() => {
                  const { tc, runAfterSave } = promptDataModal;
                  setPromptDataModal(null);
                  if (runAfterSave) executePlaywright(tc);
                }}
                style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem' }}
              >
                {promptDataModal.runAfterSave ? <><Play size={14} /> Save &amp; Run Test</> : <><Save size={14} /> Save Test Data</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 1: Playwright Test Script Viewer ────────────────────── */}
      {activeScriptModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: 12,
            width: '100%',
            maxWidth: 750,
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            border: '1px solid var(--border)'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)'
            }}>
              <div>
                <h3 style={{ fontSize: '1.1rem', color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Code size={18} color="var(--primary)" />
                  Playwright Automation Script ({activeScriptModal.id})
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>{activeScriptModal.summary}</p>
              </div>
              <button
                onClick={() => setActiveScriptModal(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: 20, overflowY: 'auto', flex: 1, background: '#1e293b' }}>
              <pre style={{
                margin: 0,
                color: '#e2e8f0',
                fontSize: '0.85rem',
                fontFamily: 'Consolas, Monaco, "Courier New", monospace',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.5
              }}>
                {activeScriptModal.script}
              </pre>
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '14px 20px',
              borderTop: '1px solid var(--border)'
            }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Ready to drop into standard Playwright test suites (`tests/*.spec.ts`)
              </span>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  className="btn btn-primary"
                  onClick={() => handleCopyScript(activeScriptModal.script)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem' }}
                >
                  {copied ? <><Check size={14} /> Copied!</> : <><Copy size={14} /> Copy Script</>}
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => setActiveScriptModal(null)}
                  style={{ fontSize: '0.85rem' }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 2: Playwright Execution Report & Screenshot ─────────── */}
      {activeReportModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: 20
        }}>
          <div style={{
            background: 'var(--surface)',
            borderRadius: 12,
            width: '100%',
            maxWidth: 850,
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            border: '1px solid var(--border)'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px',
              borderBottom: '1px solid var(--border)'
            }}>
              <div>
                <h3 style={{ fontSize: '1.1rem', color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Camera size={18} color="var(--primary)" />
                  Execution Report &amp; Evidence ({activeReportModal.id})
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>{activeReportModal.summary}</p>
              </div>
              <button
                onClick={() => setActiveReportModal(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: 20, overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
              {(() => {
                const reportStatus = activeReportModal.detail.displayStatus || activeReportModal.detail.status;
                const isPass = reportStatus === 'Pass';
                return (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', padding: '12px 16px', background: isPass ? 'rgba(39, 174, 96, 0.08)' : 'rgba(192, 57, 43, 0.08)', borderRadius: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {getStatusIcon(reportStatus)}
                      <strong style={{ color: isPass ? '#27ae60' : '#c0392b' }}>
                        Result: {reportStatus.toUpperCase()}
                      </strong>
                    </div>
                    <span style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
                      Duration: {activeReportModal.detail.durationFormatted || '—'}
                    </span>
                    {activeReportModal.detail.targetUrl && (
                      <span style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
                        Target: {activeReportModal.detail.targetUrl}
                      </span>
                    )}
                  </div>
                );
              })()}

              {activeReportModal.detail.error && (
                <div style={{ padding: 12, borderRadius: 8, background: 'var(--error-bg)', border: '1px solid var(--error-border)', color: 'var(--error-text)', fontSize: '0.85rem' }}>
                  <strong>Failure Reason:</strong>
                  <div style={{ marginTop: 4, fontFamily: 'monospace', whiteSpace: 'pre-wrap' }}>{activeReportModal.detail.error}</div>
                </div>
              )}

              {activeReportModal.detail.screenshotUrl ? (
                <div>
                  <h4 style={{ fontSize: '0.9rem', color: 'var(--secondary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Camera size={14} /> Captured Browser State Screenshot:
                  </h4>
                  <div style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', background: '#000', maxHeight: 350, textAlign: 'center' }}>
                    <img
                      src={getAuthorizedAssetUrl(activeReportModal.detail.screenshotUrl)}
                      alt="Execution Screenshot"
                      style={{ maxWidth: '100%', maxHeight: 350, objectFit: 'contain' }}
                    />
                  </div>
                </div>
              ) : (
                <p style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>No screenshot captured for this run.</p>
              )}

              <div>
                <h4 style={{ fontSize: '0.9rem', color: 'var(--secondary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FileText size={14} /> Execution Logs:
                </h4>
                <div style={{ background: '#0f172a', borderRadius: 8, padding: 12, maxHeight: 200, overflowY: 'auto' }}>
                  {activeReportModal.detail.logs?.map((log, idx) => (
                    <div key={idx} style={{ color: log.includes('FAILED') ? '#f87171' : log.includes('PASS') ? '#4ade80' : log.includes('Error') ? '#fbbf24' : '#94a3b8', fontSize: '0.78rem', fontFamily: 'monospace', marginBottom: 3 }}>
                      {log}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              padding: '14px 20px',
              borderTop: '1px solid var(--border)'
            }}>
              <button
                className="btn btn-secondary"
                onClick={() => setActiveReportModal(null)}
                style={{ fontSize: '0.85rem' }}
              >
                Close Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
