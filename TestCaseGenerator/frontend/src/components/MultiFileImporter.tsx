import React, { useState, useMemo, useRef } from 'react';
import {
  UploadCloud,
  Play,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Square,
  ShieldCheck,
  Trash2,
  FileText,
  X
} from 'lucide-react';
import { TestCase } from '../types/testCase';
import { apiFetch } from '../utils/apiClient';

export interface QueuedFileItem {
  id: string;
  name: string;
  ext: string;
  sizeBytes: number;
  text: string;
  charCount: number;
  truncated: boolean;
  extractError?: string;
}

interface ItemRunState {
  status: 'idle' | 'running' | 'done' | 'error' | 'skipped';
  count?: number;
  error?: string;
}

interface Props {
  mode: 'cases' | 'plan';
  provider: string;
  model: string;
  apiKey: string;
  apiKeyConfigured?: boolean;
  endpoint?: string;
  onCasesGenerated: (cases: TestCase[], combinedContext: string, title: string, isNewBatch?: boolean) => void;
  onPlanGenerated: (planMarkdown: string, title: string) => void;
  onStatusMessage?: (msg: { text: string; type: 'success' | 'error' | 'info' | '' }) => void;
}

const ACCEPTED_EXT_STRING = '.pdf,.docx,.txt,.md,.csv,.xlsx';

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function MultiFileImporter({
  mode,
  provider,
  model,
  apiKey,
  apiKeyConfigured = false,
  endpoint,
  onCasesGenerated,
  onPlanGenerated,
  onStatusMessage
}: Props) {
  const [files, setFiles] = useState<QueuedFileItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Preview state
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Generation options & batch progress
  const [combineFiles, setCombineFiles] = useState(false);
  const [includeRag, setIncludeRag] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; label: string } | null>(null);
  const [itemStates, setItemStates] = useState<Record<string, ItemRunState>>({});
  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedFiles = useMemo(() => {
    return files.filter(f => selectedIds[f.id]);
  }, [files, selectedIds]);

  const handleUploadFileList = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    setUploading(true);
    setErrorMsg('');

    try {
      const formData = new FormData();
      for (const f of incoming) {
        formData.append('files', f);
      }

      const res = await apiFetch('/api/files/extract-upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.error || 'Failed to read uploaded files.');
        return;
      }

      const extractedList: any[] = data.files || [];
      const newItems: QueuedFileItem[] = extractedList.map((f, idx) => ({
        id: `upload_${Date.now()}_${idx}_${f.name}`,
        name: f.name,
        ext: f.ext || '',
        sizeBytes: f.sizeBytes || 0,
        text: f.text || '',
        charCount: f.charCount || 0,
        truncated: Boolean(f.truncated),
        extractError: f.success ? undefined : f.error
      }));

      setFiles(prev => [...prev, ...newItems]);
      setSelectedIds(prev => {
        const next = { ...prev };
        for (const item of newItems) {
          next[item.id] = !item.extractError && Boolean(item.text?.trim());
        }
        return next;
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not reach backend server while uploading files.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveFile = (id: string) => {
    setFiles(prev => prev.filter(f => f.id !== id));
    setSelectedIds(prev => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
    if (expandedId === id) setExpandedId(null);
  };

  const handleClearAll = () => {
    setFiles([]);
    setSelectedIds({});
    setItemStates({});
    setErrorMsg('');
    setExpandedId(null);
  };

  const toggleSelectAll = () => {
    const allChecked = files.length > 0 && files.every(f => selectedIds[f.id]);
    const next: Record<string, boolean> = {};
    for (const f of files) {
      next[f.id] = !allChecked;
    }
    setSelectedIds(next);
  };

  const callGenerateApi = async (
    requirementText: string,
    generateType: 'cases' | 'plan',
    storyCategory?: string
  ) => {
    const formData = new FormData();
    formData.append('requirement', requirementText);
    formData.append('model', model);
    formData.append('provider', provider);
    if (apiKey) formData.append('apiKey', apiKey);
    if (endpoint) formData.append('endpoint', endpoint);
    formData.append('type', generateType);
    formData.append('strictMode', 'true');
    formData.append('useRag', includeRag ? 'true' : 'false');
    if (generateType === 'cases' && storyCategory) {
      formData.append('storyCategory', storyCategory);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90000);

    const res = await apiFetch('/api/generate', {
      method: 'POST',
      body: formData,
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Generation failed');
    }
    return data;
  };

  const handleGenerate = async () => {
    const queue = selectedFiles;
    if (queue.length === 0) return;

    if (!apiKey && !apiKeyConfigured) {
      onStatusMessage?.({
        text: `Please configure your ${provider.toUpperCase()} API Key in Settings before generating.`,
        type: 'error'
      });
      return;
    }

    cancelRef.current = false;
    setGenerating(true);
    setErrorMsg('');
    onStatusMessage?.({ text: '', type: '' });

    const initialStates: Record<string, ItemRunState> = {};
    for (const f of queue) initialStates[f.id] = { status: 'idle' };
    setItemStates(initialStates);

    try {
      // Mode A: Test Plan OR "Combine all selected files into one prompt"
      if (mode === 'plan' || (combineFiles && queue.length > 1)) {
        const blocks: string[] = [];
        const usedNames: string[] = [];

        for (const item of queue) {
          if (!item.text?.trim()) {
            setItemStates(prev => ({ ...prev, [item.id]: { status: 'skipped', error: 'No readable text found' } }));
            continue;
          }
          setItemStates(prev => ({ ...prev, [item.id]: { status: 'running' } }));
          blocks.push(`=== Document: ${item.name} ===\n${item.text}`);
          usedNames.push(item.name);
        }

        if (blocks.length === 0) {
          onStatusMessage?.({ text: 'No readable text could be extracted from the selected files.', type: 'error' });
          setGenerating(false);
          setProgress(null);
          return;
        }

        const combinedText = blocks.join('\n\n---\n\n');
        const title = usedNames.length === 1 ? usedNames[0] : `${usedNames.length} Combined Files (${usedNames[0]}...)`;

        setProgress({
          current: 1,
          total: 1,
          label: `Generating ${mode === 'plan' ? 'Test Plan' : 'combined Test Cases'} from ${usedNames.length} file(s)...`
        });

        const data = await callGenerateApi(combinedText, mode, mode === 'cases' ? title : undefined);

        if (mode === 'plan') {
          onPlanGenerated(data.testPlan || '', title);
          for (const f of queue) {
            setItemStates(prev =>
              prev[f.id]?.status === 'running' ? { ...prev, [f.id]: { status: 'done', count: 1 } } : prev
            );
          }
          onStatusMessage?.({ text: `Generated Test Plan from ${usedNames.length} file(s) successfully!`, type: 'success' });
        } else {
          const generatedCases: TestCase[] = (data.testCases || []).map((tc: any) => ({
            ...tc,
            category: tc.category || title
          }));
          onCasesGenerated(generatedCases, combinedText, title, true);
          for (const f of queue) {
            setItemStates(prev =>
              prev[f.id]?.status === 'running'
                ? { ...prev, [f.id]: { status: 'done', count: generatedCases.length } }
                : prev
            );
          }
          onStatusMessage?.({
            text: `Generated ${generatedCases.length} test cases from ${usedNames.length} combined files!`,
            type: 'success'
          });
        }

        setGenerating(false);
        setProgress(null);
        return;
      }

      // Mode B (Default for Create Test Cases): Per-file sequential processing grouped by File Name
      const allGenerated: TestCase[] = [];
      const contextParts: string[] = [];
      let successCount = 0;
      let skippedCount = 0;
      let errorCount = 0;

      for (let i = 0; i < queue.length; i++) {
        if (cancelRef.current) break;

        const item = queue[i];
        const categoryLabel = item.name;

        setProgress({
          current: i + 1,
          total: queue.length,
          label: `Processing ${i + 1} of ${queue.length}: ${categoryLabel}`
        });

        if (!item.text?.trim()) {
          setItemStates(prev => ({
            ...prev,
            [item.id]: { status: 'skipped', error: 'No readable text found in file' }
          }));
          skippedCount++;
          continue;
        }

        setItemStates(prev => ({ ...prev, [item.id]: { status: 'running' } }));

        try {
          const requirementBlock = `Document: ${categoryLabel}\n\n${item.text}`;
          const data = await callGenerateApi(requirementBlock, 'cases', categoryLabel);

          const generated: TestCase[] = (data.testCases || []).map((tc: any) => ({
            ...tc,
            category: categoryLabel
          }));

          allGenerated.push(...generated);
          contextParts.push(requirementBlock);
          successCount++;

          setItemStates(prev => ({
            ...prev,
            [item.id]: { status: 'done', count: generated.length }
          }));

          const batchTitle = queue.length === 1 ? item.name : `${queue.length} Uploaded Files (${item.name}...)`;
          onCasesGenerated([...allGenerated], contextParts.join('\n\n---\n\n'), batchTitle, successCount === 1);
        } catch (err: any) {
          errorCount++;
          setItemStates(prev => ({
            ...prev,
            [item.id]: { status: 'error', error: err?.message || 'Generation failed' }
          }));
        }

        if (i < queue.length - 1 && !cancelRef.current) {
          await new Promise(resolve => setTimeout(resolve, 700));
        }
      }

      if (allGenerated.length > 0) {
        const parts = [
          `Generated ${allGenerated.length} test cases across ${successCount} ${successCount === 1 ? 'file' : 'files'}`
        ];
        if (skippedCount > 0) parts.push(`${skippedCount} skipped (empty)`);
        if (errorCount > 0) parts.push(`${errorCount} failed`);
        if (cancelRef.current) parts.push('(stopped early)');
        onStatusMessage?.({
          text: parts.join(' • ') + '!',
          type: errorCount > 0 ? 'info' : 'success'
        });
      } else {
        onStatusMessage?.({
          text: 'Could not generate test cases from the selected files. Check per-file errors below.',
          type: 'error'
        });
      }
    } catch (err: any) {
      const errMessage = err?.message || 'Generation failed.';
      setItemStates(prev => {
        const next = { ...prev };
        for (const id of Object.keys(next)) {
          if (next[id]?.status === 'running') {
            next[id] = { status: 'error', error: errMessage };
          }
        }
        return next;
      });
      onStatusMessage?.({ text: errMessage, type: 'error' });
    } finally {
      setGenerating(false);
      setProgress(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Multi-File Drag & Drop / Browse Zone */}
      <div>
        <label className="form-label">Upload One or Multiple Requirement Files</label>
        <div
          className="drag-drop-zone"
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isDragging) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              handleUploadFileList(e.dataTransfer.files);
            }
          }}
          style={{
            borderColor: isDragging ? 'var(--primary)' : undefined,
            background: isDragging ? 'rgba(75, 108, 183, 0.08)' : undefined,
            transition: 'all 0.2s ease'
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_EXT_STRING}
            style={{ display: 'none' }}
            id="multi-file-upload"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                handleUploadFileList(e.target.files);
              }
            }}
          />
          <label
            htmlFor="multi-file-upload"
            style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}
          >
            {uploading ? (
              <Loader2 className="drag-drop-icon animate-spin" />
            ) : (
              <UploadCloud className="drag-drop-icon" />
            )}
            <p style={{ color: 'var(--muted)', fontWeight: 500 }}>
              {uploading
                ? 'Reading uploaded files...'
                : isDragging
                ? 'Release to add files'
                : 'Drop one or multiple files here, or click to browse'}
            </p>
            <p style={{ color: '#94a3b8', fontSize: 12, marginTop: 4 }}>
              Supports .pdf, .docx, .txt, .md, .csv, .xlsx
            </p>
          </label>
        </div>
      </div>

      {/* Error Message */}
      {errorMsg && (
        <div style={{
          padding: '10px 14px',
          borderRadius: 8,
          background: 'var(--error-bg)',
          border: '1px solid var(--error-border)',
          color: 'var(--error-text)',
          fontSize: '0.84rem',
          display: 'flex',
          alignItems: 'center',
          gap: 8
        }}>
          <XCircle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Queued Files Checklist */}
      {files.length > 0 && (
        <div style={{
          border: '1px solid var(--border)',
          borderRadius: 10,
          background: 'var(--surface)',
          overflow: 'hidden'
        }}>
          {/* Top Bar */}
          <div style={{
            padding: '10px 16px',
            background: 'rgba(75, 108, 183, 0.06)',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileText size={16} color="var(--primary)" />
              <strong style={{ fontSize: '0.9rem', color: 'var(--secondary)' }}>
                Uploaded Files ({selectedFiles.length} of {files.length} selected)
              </strong>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={toggleSelectAll}
                disabled={generating}
                style={{ padding: '4px 10px', fontSize: '0.78rem' }}
              >
                {files.every(f => selectedIds[f.id]) ? 'Deselect All' : 'Select All'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleClearAll}
                disabled={generating}
                style={{ padding: '4px 10px', fontSize: '0.78rem', color: '#c0392b', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <Trash2 size={13} /> Clear All
              </button>
            </div>
          </div>

          {/* Options Bar */}
          <div style={{
            padding: '8px 16px',
            background: 'var(--surface-muted)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            fontSize: '0.78rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--secondary)', fontWeight: 500 }}>
              <ShieldCheck size={15} color="#27ae60" />
              {mode === 'plan'
                ? 'Strict Document Grounding — generates a unified Test Plan strictly from the selected files\u2019 contents.'
                : 'Strict Document Grounding — generates test cases strictly from each file\u2019s contents.'}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              {mode === 'cases' && files.length > 1 && (
                <label
                  style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--secondary)', fontWeight: 500 }}
                  title="Unchecked (default): processes each file one by one grouped by filename. Checked: merges all selected files into one combined generation."
                >
                  <input
                    type="checkbox"
                    checked={combineFiles}
                    onChange={(e) => setCombineFiles(e.target.checked)}
                    disabled={generating}
                    style={{ width: 'auto', cursor: 'pointer' }}
                  />
                  Combine all files into one prompt
                </label>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--secondary)', fontWeight: 500 }}>
                <input
                  type="checkbox"
                  checked={includeRag}
                  onChange={(e) => setIncludeRag(e.target.checked)}
                  disabled={generating}
                  style={{ width: 'auto', cursor: 'pointer' }}
                />
                Include Knowledge Base (RAG)
              </label>
            </div>
          </div>

          {/* File Table */}
          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            <table className="test-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ width: 42, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={files.length > 0 && files.every(f => selectedIds[f.id])}
                      onChange={toggleSelectAll}
                      disabled={generating}
                      style={{ width: 'auto', cursor: 'pointer' }}
                    />
                  </th>
                  <th>File</th>
                  <th style={{ width: 95 }}>Format</th>
                  <th style={{ width: 95 }}>Size</th>
                  <th style={{ width: 155 }}>Status</th>
                  <th style={{ width: 44 }}></th>
                </tr>
              </thead>
              <tbody>
                {files.map(item => {
                  const isChecked = Boolean(selectedIds[item.id]);
                  const isExpanded = expandedId === item.id;
                  const runState = itemStates[item.id];

                  return (
                    <React.Fragment key={item.id}>
                      <tr style={{
                        borderBottom: isExpanded ? 'none' : '1px solid rgba(30, 58, 95, 0.12)',
                        background: runState?.status === 'running' ? 'rgba(75, 108, 183, 0.06)' : 'transparent'
                      }}>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => setSelectedIds(prev => ({ ...prev, [item.id]: e.target.checked }))}
                            disabled={generating}
                            style={{ width: 'auto', cursor: 'pointer' }}
                          />
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '0.86rem', color: 'var(--text)', wordBreak: 'break-word' }}>
                            {item.name}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 3, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : item.id)}
                              style={{
                                background: 'transparent',
                                border: 'none',
                                padding: 0,
                                fontSize: '0.74rem',
                                color: 'var(--primary)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                                fontWeight: 600
                              }}
                            >
                              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                              {isExpanded ? 'Hide Content' : 'Preview Text'}
                            </button>

                            {item.truncated && (
                              <span style={{ fontSize: '0.72rem', color: '#d35400', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600 }}>
                                <AlertTriangle size={11} /> Large file ({item.charCount.toLocaleString()} chars — capped at 12,000)
                              </span>
                            )}

                            {item.extractError && (
                              <span style={{ fontSize: '0.72rem', color: '#c0392b', fontWeight: 600 }}>
                                ✗ {item.extractError}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span style={{
                            padding: '2px 7px',
                            borderRadius: 8,
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            background: 'var(--chip-bg)',
                            color: 'var(--secondary)'
                          }}>
                            {item.ext.replace('.', '').toUpperCase() || 'FILE'}
                          </span>
                        </td>
                        <td style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                          {formatBytes(item.sizeBytes)}
                        </td>
                        <td>
                          {!runState || runState.status === 'idle' ? (
                            <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                              {isChecked ? 'Ready' : 'Not selected'}
                            </span>
                          ) : runState.status === 'running' ? (
                            <span style={{ fontSize: '0.76rem', color: 'var(--primary)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Loader2 size={13} className="animate-spin" /> Generating...
                            </span>
                          ) : runState.status === 'done' ? (
                            <span style={{ fontSize: '0.76rem', color: '#27ae60', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <CheckCircle2 size={13} /> {mode === 'plan' ? 'Included' : `${runState.count} cases`}
                            </span>
                          ) : runState.status === 'skipped' ? (
                            <span style={{ fontSize: '0.74rem', color: '#d35400', fontWeight: 600 }} title={runState.error}>
                              Skipped (empty)
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.74rem', color: '#c0392b', fontWeight: 600 }} title={runState.error}>
                              ✗ {runState.error?.slice(0, 42) || 'Error'}
                            </span>
                          )}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(item.id)}
                            disabled={generating}
                            title="Remove file"
                            style={{
                              background: 'transparent',
                              border: 'none',
                              cursor: generating ? 'not-allowed' : 'pointer',
                              color: 'var(--muted)',
                              padding: 4
                            }}
                          >
                            <X size={15} />
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr style={{ borderBottom: '1px solid var(--border-subtle)', background: 'var(--surface-muted)' }}>
                          <td colSpan={6} style={{ padding: '10px 16px' }}>
                            <pre style={{
                              margin: 0,
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                              fontFamily: 'inherit',
                              fontSize: '0.79rem',
                              color: 'var(--text)',
                              maxHeight: 200,
                              overflowY: 'auto',
                              lineHeight: 1.45
                            }}>
                              {item.text || '(No readable text content found in this file.)'}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Progress Bar & Generate Button Footer */}
          <div style={{
            padding: '12px 16px',
            borderTop: '1px solid var(--border)',
            background: 'var(--surface-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12
          }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              {progress ? (
                <div>
                  <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--primary)', marginBottom: 4 }}>
                    {progress.label}
                  </div>
                  <div style={{ width: '100%', height: 6, background: '#e2e8f0', borderRadius: 4, overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.round((progress.current / progress.total) * 100)}%`,
                        height: '100%',
                        background: 'var(--primary)',
                        transition: 'width 0.3s ease'
                      }}
                    />
                  </div>
                </div>
              ) : (
                <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  {mode === 'plan'
                    ? 'All selected files will be combined to generate a unified Test Plan.'
                    : combineFiles && selectedFiles.length > 1
                    ? 'Selected files will be combined into one unified generation.'
                    : 'Each selected file will be processed one by one and grouped by file name.'}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              {generating && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { cancelRef.current = true; }}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#c0392b', borderColor: '#c0392b' }}
                >
                  <Square size={14} /> Stop Batch
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleGenerate}
                disabled={generating || selectedFiles.length === 0}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {generating ? (
                  <><Loader2 size={18} className="animate-spin" /> Generating...</>
                ) : (
                  <><Play size={18} /> Generate ({selectedFiles.length})</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consistent right-aligned Generate button before files are added */}
      {files.length === 0 && (
        <div style={{ textAlign: 'right' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled
            title="Upload one or more files above to generate"
          >
            <Play size={18} /> Generate
          </button>
        </div>
      )}
    </div>
  );
}
