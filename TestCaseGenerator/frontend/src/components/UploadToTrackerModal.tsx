import React, { useState, useEffect, useMemo } from 'react';
import {
  CloudUpload,
  X,
  Pencil,
  Trash2,
  Save,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Loader2,
  FileText,
  ListChecks,
  AlertTriangle,
  Settings
} from 'lucide-react';
import { TestCase } from '../types/testCase';
import { apiFetch } from '../utils/apiClient';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  testPlanTitle: string;
  testPlanContent: string;
  testCases: TestCase[];
  onSaveTestPlan: (title: string, content: string) => void;
  onDeleteTestPlan: () => void;
  onUpdateTestCase: (tcId: string, updates: Partial<TestCase>) => void;
  onDeleteTestCase: (tcId: string) => void;
  // Saved connection metadata
  adoOrgUrl: string;
  adoProject: string;
  adoPatConfigured: boolean;
  adoPat: string;
  jiraUrl: string;
  jiraProjectKey: string;
  jiraUsername: string;
  jiraTokenConfigured: boolean;
  jiraToken: string;
  onGoToSettings: () => void;
  onUploadSuccess?: (summary: string, uploadedCount?: number) => void;
}

interface UploadResultState {
  platform: 'ado' | 'jira';
  planResult?: {
    success: boolean;
    id?: number;
    key?: string;
    url?: string;
    createdAs?: string;
    note?: string;
    error?: string;
  } | null;
  caseResults: Array<{
    localId: string;
    title: string;
    success: boolean;
    id?: number;
    key?: string;
    url?: string;
    error?: string;
  }>;
  suiteLinked?: boolean;
  error?: string;
}

export default function UploadToTrackerModal({
  isOpen,
  onClose,
  testPlanTitle,
  testPlanContent,
  testCases,
  onSaveTestPlan,
  onDeleteTestPlan,
  onUpdateTestCase,
  onDeleteTestCase,
  adoOrgUrl,
  adoProject,
  adoPatConfigured,
  adoPat,
  jiraUrl,
  jiraProjectKey,
  jiraUsername,
  jiraTokenConfigured,
  jiraToken,
  onGoToSettings,
  onUploadSuccess
}: Props) {
  const adoReady = Boolean(adoOrgUrl && adoProject && (adoPat || adoPatConfigured));
  const jiraReady = Boolean(jiraUrl && jiraUsername && (jiraToken || jiraTokenConfigured));

  const [platform, setPlatform] = useState<'ado' | 'jira'>(() => (adoReady || !jiraReady ? 'ado' : 'jira'));
  const [parentWorkItemId, setParentWorkItemId] = useState('');
  const [overrideProjectKey, setOverrideProjectKey] = useState(jiraProjectKey);
  const [overrideStoryId, setOverrideStoryId] = useState('');

  // Selection states
  const [includePlan, setIncludePlan] = useState(true);
  const [selectedCaseIds, setSelectedCaseIds] = useState<Record<string, boolean>>({});

  // Inline editing states
  const [editingPlan, setEditingPlan] = useState(false);
  const [planDraftTitle, setPlanDraftTitle] = useState('');
  const [planDraftContent, setPlanDraftContent] = useState('');

  const [editingCaseId, setEditingCaseId] = useState<string | null>(null);
  const [caseDraft, setCaseDraft] = useState<Partial<TestCase>>({});

  // Upload states
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadResult, setUploadResult] = useState<UploadResultState | null>(null);
  const [savedNotice, setSavedNotice] = useState('');

  const hasPlan = Boolean(testPlanContent && testPlanContent.trim());

  // Reset modal state whenever opened
  useEffect(() => {
    if (!isOpen) return;
    setPlatform(adoReady || !jiraReady ? 'ado' : 'jira');
    setOverrideProjectKey(jiraProjectKey);
    setIncludePlan(Boolean(testPlanContent && testPlanContent.trim()));
    const initSelected: Record<string, boolean> = {};
    for (const tc of testCases) {
      initSelected[tc.id] = true;
    }
    setSelectedCaseIds(initSelected);
    setEditingPlan(false);
    setEditingCaseId(null);
    setUploadError('');
    setUploadResult(null);
    setSavedNotice('');
  }, [isOpen]);

  // Keep selectedCaseIds synced if testCases are deleted while open
  useEffect(() => {
    setSelectedCaseIds(prev => {
      const next: Record<string, boolean> = {};
      for (const tc of testCases) {
        next[tc.id] = prev[tc.id] !== undefined ? prev[tc.id] : true;
      }
      return next;
    });
  }, [testCases]);

  useEffect(() => {
    if (!savedNotice) return;
    const t = setTimeout(() => setSavedNotice(''), 3000);
    return () => clearTimeout(t);
  }, [savedNotice]);

  const selectedCases = useMemo(
    () => testCases.filter(tc => selectedCaseIds[tc.id]),
    [testCases, selectedCaseIds]
  );

  if (!isOpen) return null;

  const hasUnsavedEdit = editingPlan || editingCaseId !== null;
  const totalSelectedCount = (hasPlan && includePlan ? 1 : 0) + selectedCases.length;
  const activePlatformReady = platform === 'ado' ? adoReady : jiraReady;

  const startEditPlan = () => {
    setEditingCaseId(null);
    setPlanDraftTitle(testPlanTitle || 'AI Generated Test Plan');
    setPlanDraftContent(testPlanContent || '');
    setEditingPlan(true);
  };

  const commitEditPlan = () => {
    if (!planDraftContent.trim()) return;
    onSaveTestPlan(planDraftTitle.trim() || 'AI Generated Test Plan', planDraftContent);
    setEditingPlan(false);
    setSavedNotice('Test Plan changes saved.');
  };

  const startEditCase = (tc: TestCase) => {
    setEditingPlan(false);
    setEditingCaseId(tc.id);
    setCaseDraft({
      summary: tc.summary,
      preconditions: tc.preconditions,
      testSteps: tc.testSteps,
      expectedResult: tc.expectedResult,
      priority: tc.priority,
      testType: tc.testType,
      category: tc.category
    });
  };

  const commitEditCase = () => {
    if (!editingCaseId) return;
    onUpdateTestCase(editingCaseId, {
      summary: (caseDraft.summary || '').trim() || '(no summary)',
      preconditions: caseDraft.preconditions || '',
      testSteps: caseDraft.testSteps || '',
      expectedResult: caseDraft.expectedResult || '',
      priority: (caseDraft.priority as TestCase['priority']) || 'Medium',
      testType: (caseDraft.testType as TestCase['testType']) || 'Functional',
      category: caseDraft.category || ''
    });
    setEditingCaseId(null);
    setCaseDraft({});
    setSavedNotice('Test Case changes saved.');
  };

  const toggleAllCases = () => {
    const allChecked = testCases.length > 0 && testCases.every(tc => selectedCaseIds[tc.id]);
    const next: Record<string, boolean> = {};
    for (const tc of testCases) {
      next[tc.id] = !allChecked;
    }
    setSelectedCaseIds(next);
  };

  const handleUpload = async () => {
    if (hasUnsavedEdit || totalSelectedCount === 0 || !activePlatformReady) return;

    setUploading(true);
    setUploadError('');
    setUploadResult(null);

    try {
      const payloadPlan =
        hasPlan && includePlan
          ? { title: testPlanTitle || 'AI Generated Test Plan', content: testPlanContent }
          : undefined;

      if (platform === 'ado') {
        const res = await apiFetch('/api/upload-ado', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            testPlan: payloadPlan,
            testCases: selectedCases,
            parentWorkItemId: parentWorkItemId.trim() || undefined,
            orgUrl: adoOrgUrl || undefined,
            project: adoProject || undefined,
            pat: adoPat || undefined
          })
        });
        const data = await res.json();
        setUploadResult({
          platform: 'ado',
          planResult: data.planResult || null,
          caseResults: data.caseResults || [],
          suiteLinked: Boolean(data.suiteLinked),
          error: !res.ok ? data.error || 'Failed to upload to Azure DevOps.' : undefined
        });

        if (res.ok && data.success) {
          const parts: string[] = [];
          const count = (data.planResult?.success ? 1 : 0) + (data.uploadedCasesCount || 0);
          if (data.planResult?.success) parts.push(`1 Test Plan (#${data.planResult.id})`);
          if (data.uploadedCasesCount > 0) parts.push(`${data.uploadedCasesCount} Test Case${data.uploadedCasesCount === 1 ? '' : 's'}`);
          onUploadSuccess?.(`Uploaded ${parts.join(' & ')} to Azure DevOps successfully!`, count);
        } else {
          setUploadError(data.error || 'Failed to upload to Azure DevOps.');
        }
      } else {
        const res = await apiFetch('/api/upload-jira', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            testPlan: payloadPlan,
            testCases: selectedCases,
            jiraUrl: jiraUrl || undefined,
            projectKey: overrideProjectKey.trim() || jiraProjectKey || undefined,
            storyId: overrideStoryId.trim() || undefined,
            username: jiraUsername || undefined,
            token: jiraToken || undefined
          })
        });
        const data = await res.json();
        setUploadResult({
          platform: 'jira',
          planResult: data.planResult || null,
          caseResults: data.caseResults || [],
          error: !res.ok ? data.error || 'Failed to upload to Jira.' : undefined
        });

        if (res.ok && data.success) {
          const parts: string[] = [];
          const count = (data.planResult?.success ? 1 : 0) + (data.uploadedCasesCount || 0);
          if (data.planResult?.success) parts.push(`1 Test Plan (${data.planResult.key})`);
          if (data.uploadedCasesCount > 0) parts.push(`${data.uploadedCasesCount} Test Case${data.uploadedCasesCount === 1 ? '' : 's'}`);
          onUploadSuccess?.(`Uploaded ${parts.join(' & ')} to Jira successfully!`, count);
        } else {
          setUploadError(data.error || 'Failed to upload to Jira.');
        }
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Network error while uploading.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
        zIndex: 2200
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !uploading) onClose();
      }}
    >
      <div
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 16,
          width: 'min(920px, 100%)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 24px 56px -12px rgba(0, 0, 0, 0.45)',
          overflow: 'hidden'
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '18px 24px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--surface-muted)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CloudUpload size={22} color="var(--primary)" />
            <div>
              <h3 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--secondary)', fontWeight: 700 }}>
                Review &amp; Upload to ADO / JIRA
              </h3>
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--muted)' }}>
                Review, edit, or delete generated Test Plans and Test Cases before uploading.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            aria-label="Close modal"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--muted)',
              cursor: uploading ? 'not-allowed' : 'pointer',
              padding: 6,
              borderRadius: 8,
              display: 'inline-flex',
              alignItems: 'center'
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Platform Switcher & Target Config */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 12,
              border: '1px solid var(--border-subtle)',
              background: 'var(--surface-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--secondary)' }}>
                Target Platform
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    setPlatform('ado');
                    setUploadError('');
                  }}
                  disabled={uploading}
                  style={{
                    padding: '7px 16px',
                    borderRadius: 20,
                    border: `1.5px solid ${platform === 'ado' ? '#0078d4' : 'var(--border)'}`,
                    background: platform === 'ado' ? 'rgba(0, 120, 212, 0.14)' : 'var(--surface)',
                    color: platform === 'ado' ? '#0078d4' : 'var(--text)',
                    fontWeight: 600,
                    fontSize: '0.84rem',
                    cursor: 'pointer'
                  }}
                >
                  Azure DevOps (ADO)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlatform('jira');
                    setUploadError('');
                  }}
                  disabled={uploading}
                  style={{
                    padding: '7px 16px',
                    borderRadius: 20,
                    border: `1.5px solid ${platform === 'jira' ? 'var(--primary)' : 'var(--border)'}`,
                    background: platform === 'jira' ? 'rgba(75, 108, 183, 0.14)' : 'var(--surface)',
                    color: platform === 'jira' ? 'var(--primary)' : 'var(--text)',
                    fontWeight: 600,
                    fontSize: '0.84rem',
                    cursor: 'pointer'
                  }}
                >
                  Atlassian Jira
                </button>
              </div>
            </div>

            {platform === 'ado' ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                  {adoReady ? (
                    <>
                      Target: <strong style={{ color: 'var(--secondary)' }}>{adoOrgUrl}</strong> /{' '}
                      <strong style={{ color: 'var(--secondary)' }}>{adoProject}</strong>
                      <span style={{ color: '#27ae60', fontWeight: 600, marginLeft: 8 }}>• Connected</span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--error-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={14} /> ADO Org URL, Project, and PAT are not configured in Settings.
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onGoToSettings();
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--primary)',
                          textDecoration: 'underline',
                          cursor: 'pointer',
                          fontWeight: 600,
                          fontSize: '0.82rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3
                        }}
                      >
                        <Settings size={12} /> Open Settings
                      </button>
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', whiteSpace: 'nowrap' }}>
                    Link Parent Story ID (optional):
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. #1830"
                    value={parentWorkItemId}
                    onChange={(e) => setParentWorkItemId(e.target.value)}
                    disabled={uploading}
                    style={{ width: 130, padding: '6px 10px', fontSize: '0.82rem' }}
                  />
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                  {jiraReady ? (
                    <>
                      Target: <strong style={{ color: 'var(--secondary)' }}>{jiraUrl}</strong> ({jiraUsername})
                      <span style={{ color: '#27ae60', fontWeight: 600, marginLeft: 8 }}>• Connected</span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--error-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={14} /> Jira URL, Email, and API Token are not configured in Settings.
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onGoToSettings();
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--primary)',
                          textDecoration: 'underline',
                          cursor: 'pointer',
                          fontWeight: 600,
                          fontSize: '0.82rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3
                        }}
                      >
                        <Settings size={12} /> Open Settings
                      </button>
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    placeholder="Project Key (e.g. PROJ)"
                    value={overrideProjectKey}
                    onChange={(e) => setOverrideProjectKey(e.target.value.toUpperCase())}
                    disabled={uploading}
                    style={{ width: 140, padding: '6px 10px', fontSize: '0.82rem' }}
                  />
                  <input
                    type="text"
                    placeholder="Story ID (optional)"
                    value={overrideStoryId}
                    onChange={(e) => setOverrideStoryId(e.target.value.toUpperCase())}
                    disabled={uploading}
                    style={{ width: 140, padding: '6px 10px', fontSize: '0.82rem' }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Saved notice / Error notice */}
          {savedNotice && (
            <div className="alert-banner alert-success" style={{ marginBottom: 0, padding: '10px 14px', fontSize: '0.84rem' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={15} /> {savedNotice}
              </span>
            </div>
          )}

          {uploadError && (
            <div className="alert-banner alert-error" style={{ marginBottom: 0, padding: '10px 14px', fontSize: '0.84rem' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <XCircle size={15} /> {uploadError}
              </span>
            </div>
          )}

          {/* Upload Results Banner */}
          {uploadResult && (
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 10,
                border: `1px solid ${uploadResult.error ? 'var(--error-border)' : 'var(--success-border)'}`,
                background: uploadResult.error ? 'var(--error-bg)' : 'var(--success-bg)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: '0.84rem'
              }}
            >
              <strong style={{ color: uploadResult.error ? 'var(--error-text)' : 'var(--success-text)' }}>
                {uploadResult.error
                  ? `Upload completed with issues`
                  : `Upload to ${uploadResult.platform === 'ado' ? 'Azure DevOps' : 'Jira'} succeeded!`}
              </strong>

              {uploadResult.planResult && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {uploadResult.planResult.success ? (
                    <>
                      <CheckCircle2 size={14} color="#27ae60" />
                      <span>
                        Test Plan created ({uploadResult.planResult.id ? `#${uploadResult.planResult.id}` : uploadResult.planResult.key})
                      </span>
                      {uploadResult.planResult.url && (
                        <a
                          href={uploadResult.planResult.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: 'var(--primary)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          Open in {uploadResult.platform.toUpperCase()} <ExternalLink size={12} />
                        </a>
                      )}
                      {uploadResult.suiteLinked && (
                        <span style={{ fontSize: '0.76rem', color: '#27ae60', fontWeight: 600 }}>
                          • Test Cases linked to Plan Suite
                        </span>
                      )}
                      {uploadResult.planResult.note && (
                        <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                          ({uploadResult.planResult.note})
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <XCircle size={14} color="#c0392b" />
                      <span style={{ color: 'var(--error-text)' }}>Test Plan failed: {uploadResult.planResult.error}</span>
                    </>
                  )}
                </div>
              )}

              {uploadResult.caseResults.length > 0 && (
                <div style={{ maxHeight: 150, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                  {uploadResult.caseResults.map((r, idx) => (
                    <div key={`${r.localId}-${idx}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
                        {r.success ? <CheckCircle2 size={13} color="#27ae60" /> : <XCircle size={13} color="#c0392b" />}
                        <strong>{r.localId}</strong>: {r.title}
                      </span>
                      {r.success && r.url ? (
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: 'var(--primary)', fontWeight: 600, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                        >
                          {r.id ? `#${r.id}` : r.key} <ExternalLink size={11} />
                        </a>
                      ) : r.error ? (
                        <span style={{ color: 'var(--error-text)', fontSize: '0.76rem' }}>{r.error}</span>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Section 1: Generated Test Plan */}
          <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
            <div
              style={{
                padding: '10px 16px',
                background: 'var(--surface-muted)',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileText size={16} color="var(--accent)" />
                <strong style={{ fontSize: '0.9rem', color: 'var(--secondary)' }}>
                  Test Plan ({hasPlan ? 1 : 0})
                </strong>
              </div>
              {hasPlan && (
                <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                  {includePlan ? 'Selected for upload' : 'Excluded'}
                </span>
              )}
            </div>

            {!hasPlan ? (
              <div style={{ padding: '14px 16px', fontSize: '0.84rem', color: 'var(--muted)' }}>
                No Test Plan generated in this session yet.
              </div>
            ) : editingPlan ? (
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.8rem', marginBottom: 4 }}>Test Plan Title</label>
                  <input
                    type="text"
                    value={planDraftTitle}
                    onChange={(e) => setPlanDraftTitle(e.target.value)}
                    style={{ padding: '8px 12px', fontSize: '0.88rem' }}
                  />
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.8rem', marginBottom: 4 }}>Test Plan Content (Markdown)</label>
                  <textarea
                    value={planDraftContent}
                    onChange={(e) => setPlanDraftContent(e.target.value)}
                    style={{ minHeight: 180, fontSize: '0.84rem', fontFamily: 'inherit', lineHeight: 1.5 }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setEditingPlan(false)}
                    style={{ padding: '6px 14px', fontSize: '0.82rem' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={commitEditPlan}
                    disabled={!planDraftContent.trim()}
                    style={{ padding: '6px 16px', fontSize: '0.82rem' }}
                  >
                    <Save size={14} /> Save Changes
                  </button>
                </div>
              </div>
            ) : (
              <div
                style={{
                  padding: '12px 16px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 12
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: 1, minWidth: 0 }}>
                  <input
                    type="checkbox"
                    checked={includePlan}
                    onChange={(e) => setIncludePlan(e.target.checked)}
                    disabled={uploading}
                    style={{ width: 'auto', marginTop: 4, cursor: 'pointer' }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--secondary)' }}>
                      {testPlanTitle || 'AI Generated Test Plan'}
                    </div>
                    <div
                      style={{
                        fontSize: '0.8rem',
                        color: 'var(--muted)',
                        marginTop: 4,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden'
                      }}
                    >
                      {testPlanContent.replace(/[#*`]/g, '').slice(0, 220)}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={startEditPlan}
                    disabled={uploading}
                    title="Edit Test Plan"
                    style={{
                      background: 'var(--chip-bg)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--primary)',
                      borderRadius: 8,
                      padding: '6px 8px',
                      cursor: uploading ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteTestPlan();
                      setIncludePlan(false);
                    }}
                    disabled={uploading}
                    title="Delete Test Plan"
                    style={{
                      background: 'var(--chip-bg)',
                      border: '1px solid var(--border-subtle)',
                      color: '#c0392b',
                      borderRadius: 8,
                      padding: '6px 8px',
                      cursor: uploading ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Generated Test Cases */}
          <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
            <div
              style={{
                padding: '10px 16px',
                background: 'var(--surface-muted)',
                borderBottom: '1px solid var(--border-subtle)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ListChecks size={16} color="var(--primary)" />
                <strong style={{ fontSize: '0.9rem', color: 'var(--secondary)' }}>
                  Test Cases ({selectedCases.length} of {testCases.length} selected)
                </strong>
              </div>
              {testCases.length > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={toggleAllCases}
                  disabled={uploading}
                  style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                >
                  {testCases.every(tc => selectedCaseIds[tc.id]) ? 'Deselect All' : 'Select All'}
                </button>
              )}
            </div>

            {testCases.length === 0 ? (
              <div style={{ padding: '14px 16px', fontSize: '0.84rem', color: 'var(--muted)' }}>
                No Test Cases generated in this session yet.
              </div>
            ) : (
              <div style={{ maxHeight: 330, overflowY: 'auto' }}>
                {testCases.map((tc, index) => {
                  const isEditing = editingCaseId === tc.id;
                  const isChecked = Boolean(selectedCaseIds[tc.id]);

                  return (
                    <div
                      key={tc.id}
                      style={{
                        padding: '12px 16px',
                        borderBottom: index === testCases.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                        background: isEditing ? 'var(--surface-muted)' : 'transparent'
                      }}
                    >
                      {isEditing ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong style={{ fontSize: '0.84rem', color: 'var(--primary)' }}>Editing {tc.id}</strong>
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Summary / Title</label>
                            <input
                              type="text"
                              value={caseDraft.summary || ''}
                              onChange={(e) => setCaseDraft(prev => ({ ...prev, summary: e.target.value }))}
                              style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                            />
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: 10 }}>
                            <div>
                              <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Priority</label>
                              <select
                                value={caseDraft.priority || 'Medium'}
                                onChange={(e) => setCaseDraft(prev => ({ ...prev, priority: e.target.value as TestCase['priority'] }))}
                                style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                              >
                                <option value="High">High</option>
                                <option value="Medium">Medium</option>
                                <option value="Low">Low</option>
                              </select>
                            </div>
                            <div>
                              <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Type</label>
                              <select
                                value={caseDraft.testType || 'Functional'}
                                onChange={(e) => setCaseDraft(prev => ({ ...prev, testType: e.target.value as TestCase['testType'] }))}
                                style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                              >
                                <option value="Functional">Functional</option>
                                <option value="Non-Functional">Non-Functional</option>
                              </select>
                            </div>
                            <div>
                              <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Category / Story</label>
                              <input
                                type="text"
                                value={caseDraft.category || ''}
                                onChange={(e) => setCaseDraft(prev => ({ ...prev, category: e.target.value }))}
                                style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                              />
                            </div>
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Preconditions</label>
                            <input
                              type="text"
                              value={caseDraft.preconditions || ''}
                              onChange={(e) => setCaseDraft(prev => ({ ...prev, preconditions: e.target.value }))}
                              style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                            />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Test Steps (one per line)</label>
                            <textarea
                              value={caseDraft.testSteps || ''}
                              onChange={(e) => setCaseDraft(prev => ({ ...prev, testSteps: e.target.value }))}
                              style={{ minHeight: 84, padding: '7px 10px', fontSize: '0.82rem' }}
                            />
                          </div>
                          <div>
                            <label className="form-label" style={{ fontSize: '0.76rem', marginBottom: 3 }}>Expected Result</label>
                            <textarea
                              value={caseDraft.expectedResult || ''}
                              onChange={(e) => setCaseDraft(prev => ({ ...prev, expectedResult: e.target.value }))}
                              style={{ minHeight: 60, padding: '7px 10px', fontSize: '0.82rem' }}
                            />
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => {
                                setEditingCaseId(null);
                                setCaseDraft({});
                              }}
                              style={{ padding: '6px 14px', fontSize: '0.8rem' }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={commitEditCase}
                              style={{ padding: '6px 16px', fontSize: '0.8rem' }}
                            >
                              <Save size={14} /> Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: 1, minWidth: 0 }}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) =>
                                setSelectedCaseIds(prev => ({ ...prev, [tc.id]: e.target.checked }))
                              }
                              disabled={uploading}
                              style={{ width: 'auto', marginTop: 4, cursor: 'pointer' }}
                            />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span
                                  style={{
                                    fontSize: '0.74rem',
                                    fontWeight: 700,
                                    color: 'var(--badge-soft-text)',
                                    background: 'var(--badge-soft-bg)',
                                    padding: '2px 8px',
                                    borderRadius: 10
                                  }}
                                >
                                  {tc.id}
                                </span>
                                <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--secondary)' }}>
                                  {tc.summary}
                                </span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5, flexWrap: 'wrap', fontSize: '0.74rem', color: 'var(--muted)' }}>
                                <span style={{ padding: '1px 7px', borderRadius: 8, background: 'var(--chip-bg)', fontWeight: 600 }}>
                                  {tc.priority || 'Medium'}
                                </span>
                                <span style={{ padding: '1px 7px', borderRadius: 8, background: 'var(--chip-bg)' }}>
                                  {tc.testType || 'Functional'}
                                </span>
                                {tc.category && (
                                  <span style={{ color: 'var(--muted)' }}>• {tc.category}</span>
                                )}
                              </div>
                              {tc.testSteps && (
                                <div
                                  style={{
                                    marginTop: 5,
                                    fontSize: '0.78rem',
                                    color: 'var(--muted)',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis'
                                  }}
                                >
                                  Steps: {tc.testSteps.replace(/\s+/g, ' ')}
                                </div>
                              )}
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => startEditCase(tc)}
                              disabled={uploading}
                              title={`Edit ${tc.id}`}
                              style={{
                                background: 'var(--chip-bg)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--primary)',
                                borderRadius: 8,
                                padding: '6px 8px',
                                cursor: uploading ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center'
                              }}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteTestCase(tc.id)}
                              disabled={uploading}
                              title={`Delete ${tc.id}`}
                              style={{
                                background: 'var(--chip-bg)',
                                border: '1px solid var(--border-subtle)',
                                color: '#c0392b',
                                borderRadius: 8,
                                padding: '6px 8px',
                                cursor: uploading ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center'
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '14px 24px',
            borderTop: '1px solid var(--border-subtle)',
            background: 'var(--surface-muted)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12
          }}
        >
          <div style={{ fontSize: '0.82rem', color: hasUnsavedEdit ? '#d35400' : 'var(--muted)', fontWeight: hasUnsavedEdit ? 600 : 400 }}>
            {hasUnsavedEdit
              ? 'Save or cancel your active edit before uploading.'
              : totalSelectedCount === 0
              ? 'Select at least one Test Plan or Test Case to upload.'
              : `Ready to upload ${hasPlan && includePlan ? '1 Test Plan' : ''}${
                  hasPlan && includePlan && selectedCases.length > 0 ? ' & ' : ''
                }${selectedCases.length > 0 ? `${selectedCases.length} Test Case${selectedCases.length === 1 ? '' : 's'}` : ''} to ${
                  platform === 'ado' ? 'Azure DevOps' : 'Jira'
                }.`}
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={uploading}
              style={{ padding: '9px 18px', fontSize: '0.88rem' }}
            >
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleUpload}
              disabled={uploading || hasUnsavedEdit || totalSelectedCount === 0 || !activePlatformReady}
              style={{ padding: '9px 22px', fontSize: '0.88rem' }}
            >
              {uploading ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Uploading...
                </>
              ) : (
                <>
                  <CloudUpload size={16} /> Upload to {platform === 'ado' ? 'ADO' : 'JIRA'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
