import React, { useState, useMemo, useRef } from 'react';
import {
  Link2,
  Play,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Square,
  ShieldCheck
} from 'lucide-react';
import { TestCase } from '../types/testCase';
import { apiFetch } from '../utils/apiClient';

export interface BoardWorkItem {
  id: string;
  source: 'ado' | 'jira';
  title: string;
  type: string;
  state: string;
  assignedTo: string;
  url?: string;
  details: string;
  hasDetails: boolean;
  commentCount: number;
}

interface ItemRunState {
  status: 'idle' | 'running' | 'done' | 'error' | 'skipped';
  count?: number;
  error?: string;
}

interface Props {
  mode?: 'cases' | 'plan';
  adoOrgUrl: string;
  adoProject: string;
  adoPat: string;
  jiraUrl: string;
  jiraUsername: string;
  jiraToken: string;
  provider: string;
  model: string;
  apiKey: string;
  apiKeyConfigured?: boolean;
  endpoint?: string;
  onBatchComplete: (cases: TestCase[], combinedContext: string, batchTitle: string, isNewBatch?: boolean) => void;
  onPlanGenerated?: (planMarkdown: string, title: string) => void;
  onStatusMessage?: (msg: { text: string; type: 'success' | 'error' | 'info' | '' }) => void;
}

export default function BoardUrlImporter({
  mode = 'cases',
  adoOrgUrl,
  adoProject,
  adoPat,
  jiraUrl,
  jiraUsername,
  jiraToken,
  provider,
  model,
  apiKey,
  apiKeyConfigured = false,
  endpoint,
  onBatchComplete,
  onPlanGenerated,
  onStatusMessage
}: Props) {
  const [boardUrl, setBoardUrl] = useState('');
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [meta, setMeta] = useState<{
    source: 'ado' | 'jira';
    detectedType: string;
    sourceDescription: string;
  } | null>(null);
  const [items, setItems] = useState<BoardWorkItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [expandedPreviewId, setExpandedPreviewId] = useState<string | null>(null);

  // Filters & strict grounding options
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [includeRag, setIncludeRag] = useState(false);

  // Batch generation state
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; label: string } | null>(null);
  const [itemStates, setItemStates] = useState<Record<string, ItemRunState>>({});
  const cancelRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);

  const uniqueTypes = useMemo(() => {
    return Array.from(new Set(items.map(i => i.type).filter(Boolean)));
  }, [items]);

  const uniqueStates = useMemo(() => {
    return Array.from(new Set(items.map(i => i.state).filter(Boolean)));
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter(item => {
      if (typeFilter !== 'ALL' && item.type !== typeFilter) return false;
      if (stateFilter !== 'ALL' && item.state !== stateFilter) return false;
      return true;
    });
  }, [items, typeFilter, stateFilter]);

  const selectedFilteredItems = useMemo(() => {
    return filteredItems.filter(i => selectedIds[i.id]);
  }, [filteredItems, selectedIds]);

  const resolveInputUrl = (raw: string): string => {
    const trimmed = raw.trim();
    // Bare ADO Work Item ID: e.g. #1830 or 1830
    const adoBare = trimmed.match(/^#?(\d{2,10})$/);
    if (adoBare) {
      const org = (adoOrgUrl || '').trim().replace(/\/+$/, '');
      if (org) {
        const proj = adoProject ? `/${encodeURIComponent(adoProject.trim())}` : '';
        return `${org}${proj}/_workitems/edit/${adoBare[1]}`;
      }
    }
    // Bare Jira Issue Key: e.g. KAN-1 or PROJ-123
    const jiraBare = trimmed.match(/^([A-Za-z][A-Za-z0-9_]+-\d+)$/);
    if (jiraBare) {
      const base = (jiraUrl || '').trim().replace(/\/+$/, '');
      if (base) {
        return `${base}/browse/${jiraBare[1].toUpperCase()}`;
      }
    }
    return trimmed;
  };

  const handleFetchItems = async () => {
    if (!boardUrl.trim()) {
      setFetchError('Please enter a single ticket ID/URL or a Jira/ADO Board, Sprint, Backlog, Query, or Epic URL.');
      return;
    }

    const resolvedUrl = resolveInputUrl(boardUrl);

    setFetching(true);
    setFetchError('');
    setItems([]);
    setMeta(null);
    setItemStates({});
    setTypeFilter('ALL');
    setStateFilter('ALL');

    try {
      const res = await apiFetch('/api/board-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: resolvedUrl,
          adoOrgUrl,
          adoProject,
          adoPat: adoPat || undefined,
          jiraUrl,
          jiraUsername,
          jiraToken: jiraToken || undefined
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFetchError(data.error || 'Failed to fetch stories/PBIs from URL.');
        return;
      }

      const fetched: BoardWorkItem[] = data.items || [];
      setItems(fetched);
      setMeta({
        source: data.source,
        detectedType: data.detectedType,
        sourceDescription: data.sourceDescription
      });

      // Auto-select items that have actual requirement details (Description / AC / Comments)
      const initialSelected: Record<string, boolean> = {};
      for (const item of fetched) {
        initialSelected[item.id] = item.hasDetails;
      }
      setSelectedIds(initialSelected);

      if (fetched.length === 0) {
        setFetchError('No Stories or PBIs were found under this URL.');
      }
    } catch (err: any) {
      setFetchError(err?.message || 'Could not reach backend server.');
    } finally {
      setFetching(false);
    }
  };

  const toggleAllFiltered = () => {
    const allSelected = filteredItems.length > 0 && filteredItems.every(i => selectedIds[i.id]);
    setSelectedIds(prev => {
      const next = { ...prev };
      for (const item of filteredItems) {
        next[item.id] = !allSelected;
      }
      return next;
    });
  };

  const handleGenerateSequential = async () => {
    const queue = selectedFilteredItems;
    if (queue.length === 0) {
      onStatusMessage?.({
        text: `Please select at least one Story or PBI to generate ${mode === 'plan' ? 'a test plan' : 'test cases'}.`,
        type: 'error'
      });
      return;
    }

    if (!apiKey && !apiKeyConfigured) {
      onStatusMessage?.({
        text: `Please configure your ${provider.toUpperCase()} API Key in Settings before generating.`,
        type: 'error'
      });
      return;
    }

    cancelRef.current = false;
    setGenerating(true);
    onStatusMessage?.({ text: '', type: '' });

    const initialRunStates: Record<string, ItemRunState> = {};
    for (const item of queue) {
      initialRunStates[item.id] = { status: 'idle' };
    }
    setItemStates(initialRunStates);

    // Mode A: Test Plan — combine all selected stories/tickets with details into one unified Test Plan
    if (mode === 'plan') {
      const blocks: string[] = [];
      const includedIds: string[] = [];
      let skippedCount = 0;

      for (const item of queue) {
        if (!item.hasDetails) {
          setItemStates(prev => ({
            ...prev,
            [item.id]: { status: 'skipped', error: 'No description, acceptance criteria, or comments found' }
          }));
          skippedCount++;
          continue;
        }
        const itemLabel = item.source === 'ado' ? `ADO #${item.id}` : item.id;
        includedIds.push(item.id);
        setItemStates(prev => ({
          ...prev,
          [item.id]: { status: 'running' }
        }));
        blocks.push(`=== ${itemLabel}: ${item.title} ===\n${item.details}`);
      }

      if (blocks.length === 0) {
        setGenerating(false);
        setProgress(null);
        onStatusMessage?.({
          text: 'All selected items were skipped because they had no Description, Acceptance Criteria, or Comments.',
          type: 'error'
        });
        return;
      }

      const combinedText = blocks.join('\n\n---\n\n');
      const firstIncluded = queue.find(i => i.id === includedIds[0]);
      const firstLabel = firstIncluded
        ? `${firstIncluded.source === 'ado' ? `ADO #${firstIncluded.id}` : firstIncluded.id} — ${firstIncluded.title}`
        : meta?.sourceDescription || boardUrl;
      const planTitle = includedIds.length === 1
        ? firstLabel
        : `${meta?.sourceDescription || boardUrl} (${includedIds.length} stories)`;

      setProgress({
        current: 1,
        total: 1,
        label: `Generating Test Plan from ${includedIds.length} ${includedIds.length === 1 ? 'story' : 'stories'}...`
      });

      try {
        const formData = new FormData();
        formData.append('requirement', combinedText);
        formData.append('model', model);
        formData.append('provider', provider);
        if (apiKey) formData.append('apiKey', apiKey);
        if (endpoint) formData.append('endpoint', endpoint);
        formData.append('type', 'plan');
        formData.append('strictMode', 'true');
        formData.append('useRag', includeRag ? 'true' : 'false');

        const controller = new AbortController();
        activeAbortRef.current = controller;
        const timeoutId = setTimeout(() => controller.abort(), 90000);

        const res = await apiFetch('/api/generate', {
          method: 'POST',
          body: formData,
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        activeAbortRef.current = null;

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Test Plan generation failed');
        }

        onPlanGenerated?.(data.testPlan || '', planTitle);

        setItemStates(prev => {
          const next = { ...prev };
          for (const id of includedIds) {
            next[id] = { status: 'done', count: 1 };
          }
          return next;
        });

        const summaryParts = [
          `Generated Test Plan from ${includedIds.length} ${includedIds.length === 1 ? 'story' : 'stories'}`
        ];
        if (skippedCount > 0) summaryParts.push(`${skippedCount} skipped (empty details)`);
        onStatusMessage?.({
          text: summaryParts.join(' • ') + '!',
          type: 'success'
        });
      } catch (err: any) {
        activeAbortRef.current = null;
        const errMessage = cancelRef.current
          ? 'Generation stopped.'
          : err?.message || 'Test Plan generation failed';
        setItemStates(prev => {
          const next = { ...prev };
          for (const id of includedIds) {
            next[id] = { status: 'error', error: errMessage };
          }
          return next;
        });
        onStatusMessage?.({
          text: errMessage,
          type: cancelRef.current ? 'info' : 'error'
        });
      } finally {
        setGenerating(false);
        setProgress(null);
      }
      return;
    }

    const allGenerated: TestCase[] = [];
    const contextParts: string[] = [];
    let successCount = 0;
    let errorCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < queue.length; i++) {
      if (cancelRef.current) break;

      const item = queue[i];
      const itemLabel = item.source === 'ado' ? `ADO #${item.id}` : item.id;
      const storyCategory = `${itemLabel} — ${item.title}`;

      setProgress({
        current: i + 1,
        total: queue.length,
        label: `Processing ${i + 1} of ${queue.length}: ${storyCategory}`
      });

      // Guard against empty stories to prevent hallucination
      if (!item.hasDetails) {
        setItemStates(prev => ({
          ...prev,
          [item.id]: { status: 'skipped', error: 'No description, acceptance criteria, or comments found' }
        }));
        skippedCount++;
        continue;
      }

      setItemStates(prev => ({
        ...prev,
        [item.id]: { status: 'running' }
      }));

      try {
        const formData = new FormData();
        formData.append('requirement', item.details);
        formData.append('model', model);
        formData.append('provider', provider);
        if (apiKey) formData.append('apiKey', apiKey);
        if (endpoint) formData.append('endpoint', endpoint);
        formData.append('type', 'cases');
        formData.append('strictMode', 'true');
        formData.append('useRag', includeRag ? 'true' : 'false');
        formData.append('storyCategory', storyCategory);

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

        const generated: TestCase[] = (data.testCases || []).map((tc: any) => ({
          ...tc,
          category: storyCategory
        }));

        allGenerated.push(...generated);
        contextParts.push(item.details);
        successCount++;

        setItemStates(prev => ({
          ...prev,
          [item.id]: { status: 'done', count: generated.length }
        }));

        // Update UI progressively as each Story/PBI finishes!
        onBatchComplete(
          [...allGenerated],
          contextParts.join('\n\n---\n\n'),
          meta?.sourceDescription || boardUrl,
          successCount === 1
        );
      } catch (err: any) {
        errorCount++;
        setItemStates(prev => ({
          ...prev,
          [item.id]: { status: 'error', error: err?.message || 'Generation failed' }
        }));
      }

      // Brief throttle between stories to respect API rate limits
      if (i < queue.length - 1 && !cancelRef.current) {
        await new Promise(resolve => setTimeout(resolve, 800));
      }
    }

    setGenerating(false);
    setProgress(null);

    if (allGenerated.length > 0) {
      const summaryParts = [
        `Generated ${allGenerated.length} strictly grounded test cases across ${successCount} ${successCount === 1 ? 'story' : 'stories'}`
      ];
      if (skippedCount > 0) summaryParts.push(`${skippedCount} skipped (empty details)`);
      if (errorCount > 0) summaryParts.push(`${errorCount} failed`);
      if (cancelRef.current) summaryParts.push('(stopped early)');

      onStatusMessage?.({
        text: summaryParts.join(' • ') + '!',
        type: errorCount > 0 ? 'info' : 'success'
      });
    } else {
      onStatusMessage?.({
        text: skippedCount > 0
          ? 'All selected items were skipped because they had no Description, Acceptance Criteria, or Comments.'
          : 'Could not generate test cases for the selected items. Check item errors below.',
        type: 'error'
      });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* URL Input Bar */}
      <div>
        <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Link2 size={15} color="var(--primary)" />
          Single Ticket ID / URL or Multiple Tickets URL (Board, Sprint, Query, Epic)
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          <input
            type="text"
            placeholder="e.g. #1830, KAN-1, single ticket URL, or Sprint/Board/Query URL"
            value={boardUrl}
            onChange={(e) => {
              setBoardUrl(e.target.value);
              setFetchError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !fetching) handleFetchItems();
            }}
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleFetchItems}
            disabled={fetching || generating || !boardUrl.trim()}
            style={{ whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}
          >
            {fetching ? <><Loader2 size={16} className="animate-spin" /> Fetching...</> : 'Fetch Stories'}
          </button>
        </div>
        <p style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 6 }}>
          Enter a single Jira/ADO ticket ID or URL, or a multi-ticket Board, Sprint, Backlog, Query, Filter, or Epic URL.
        </p>
      </div>

      {/* Fetch Error Banner */}
      {fetchError && (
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
          <span>{fetchError}</span>
        </div>
      )}

      {/* Fetched Items Controls & Selectable Checklist */}
      {meta && items.length > 0 && (
        <div style={{
          border: '1px solid var(--border)',
          borderRadius: 10,
          background: 'var(--surface)',
          overflow: 'hidden'
        }}>
          {/* Top Summary & Filter Bar */}
          <div style={{
            padding: '12px 16px',
            background: 'rgba(75, 108, 183, 0.06)',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{
                padding: '3px 9px',
                borderRadius: 12,
                fontSize: '0.74rem',
                fontWeight: 700,
                background: meta.source === 'ado' ? '#0078d4' : '#0052cc',
                color: '#fff'
              }}>
                {meta.source.toUpperCase()} • {meta.detectedType}
              </span>
              <strong style={{ fontSize: '0.9rem', color: 'var(--secondary)' }}>
                {meta.sourceDescription}
              </strong>
              <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                ({selectedFilteredItems.length} of {filteredItems.length} selected)
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {uniqueTypes.length > 1 && (
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  style={{ width: 'auto', padding: '5px 10px', fontSize: '0.8rem' }}
                >
                  <option value="ALL">All Types ({items.length})</option>
                  {uniqueTypes.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              )}

              {uniqueStates.length > 1 && (
                <select
                  value={stateFilter}
                  onChange={(e) => setStateFilter(e.target.value)}
                  style={{ width: 'auto', padding: '5px 10px', fontSize: '0.8rem' }}
                >
                  <option value="ALL">All States</option>
                  {uniqueStates.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              )}

              <button
                type="button"
                className="btn btn-secondary"
                onClick={toggleAllFiltered}
                disabled={generating}
                style={{ padding: '5px 10px', fontSize: '0.78rem' }}
              >
                {filteredItems.length > 0 && filteredItems.every(i => selectedIds[i.id])
                  ? 'Deselect All'
                  : 'Select All'}
              </button>
            </div>
          </div>

          {/* Strict Grounding Notice & Optional RAG Toggle */}
          <div style={{
            padding: '8px 16px',
            background: 'var(--surface-muted)',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            fontSize: '0.78rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--secondary)', fontWeight: 500 }}>
              <ShieldCheck size={15} color="#27ae60" />
              {mode === 'plan'
                ? 'Strict Grounding Enabled — generates a unified Test Plan from each selected item\u2019s Title, Description, Acceptance Criteria & Comments.'
                : 'Strict Grounding Enabled — generates test cases strictly from each item\u2019s Title, Description, Acceptance Criteria & Comments (no invented features).'}
            </div>
            <label
              style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--secondary)', fontWeight: 500 }}
              title="Off by default so unrelated Knowledge Base documents do not influence Story/PBI test cases"
            >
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

          {/* Checklist Table */}
          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table className="test-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ width: 42, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={filteredItems.length > 0 && filteredItems.every(i => selectedIds[i.id])}
                      onChange={toggleAllFiltered}
                      disabled={generating}
                      style={{ width: 'auto', cursor: 'pointer' }}
                    />
                  </th>
                  <th style={{ width: 105 }}>ID</th>
                  <th style={{ width: 145 }}>Type</th>
                  <th>Title &amp; Story Details</th>
                  <th style={{ width: 115 }}>State</th>
                  <th style={{ width: 155 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map(item => {
                  const isChecked = Boolean(selectedIds[item.id]);
                  const isExpanded = expandedPreviewId === item.id;
                  const runState = itemStates[item.id];
                  const displayId = item.source === 'ado' ? `#${item.id}` : item.id;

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
                            onChange={(e) =>
                              setSelectedIds(prev => ({ ...prev, [item.id]: e.target.checked }))
                            }
                            disabled={generating}
                            style={{ width: 'auto', cursor: 'pointer' }}
                          />
                        </td>
                        <td>
                          {item.url ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontWeight: 700, color: 'var(--primary)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            >
                              {displayId} <ExternalLink size={11} />
                            </a>
                          ) : (
                            <strong>{displayId}</strong>
                          )}
                        </td>
                        <td>
                          <span style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: 10,
                            fontSize: '0.73rem',
                            fontWeight: 600,
                            background: 'var(--badge-soft-bg)',
                            color: 'var(--badge-soft-text)'
                          }}>
                            {item.type}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text)', fontSize: '0.88rem' }}>
                            {item.title}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => setExpandedPreviewId(isExpanded ? null : item.id)}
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
                              {isExpanded ? 'Hide Details' : 'Preview Details'}
                            </button>

                            {item.commentCount > 0 && (
                              <span style={{ fontSize: '0.72rem', color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                <MessageSquare size={11} /> {item.commentCount} {item.commentCount === 1 ? 'comment' : 'comments'}
                              </span>
                            )}

                            {!item.hasDetails && (
                              <span style={{ fontSize: '0.72rem', color: '#d35400', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600 }}>
                                <AlertTriangle size={11} /> Empty description &amp; AC (will skip)
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span style={{ fontSize: '0.78rem', color: 'var(--muted)', fontWeight: 500 }}>
                            {item.state}
                          </span>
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
                              Skipped (no details)
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.74rem', color: '#c0392b', fontWeight: 600 }} title={runState.error}>
                              ✗ {runState.error?.slice(0, 45) || 'Error'}
                            </span>
                          )}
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
                              fontSize: '0.8rem',
                              color: 'var(--text)',
                              maxHeight: 220,
                              overflowY: 'auto',
                              lineHeight: 1.5
                            }}>
                              {item.details}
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

          {/* Progress Bar & Action Footer */}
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
                    ? 'All selected stories/tickets will be combined to generate a unified Test Plan below.'
                    : 'Items are processed sequentially one by one and grouped by Story/PBI ID in the Generated Test Cases table below.'}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              {generating && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    cancelRef.current = true;
                    activeAbortRef.current?.abort();
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#c0392b', borderColor: '#c0392b' }}
                >
                  <Square size={14} /> {mode === 'plan' ? 'Cancel' : 'Stop Batch'}
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleGenerateSequential}
                disabled={generating || selectedFilteredItems.length === 0}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {generating ? (
                  <><Loader2 size={18} className="animate-spin" /> Generating...</>
                ) : (
                  <><Play size={18} /> Generate ({selectedFilteredItems.length})</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consistent right-aligned Generate button before stories are fetched */}
      {(!meta || items.length === 0) && (
        <div style={{ textAlign: 'right' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled
            title={
              mode === 'plan'
                ? 'Fetch and select stories above to generate a test plan'
                : 'Fetch and select stories above to generate test cases'
            }
          >
            <Play size={18} /> Generate
          </button>
        </div>
      )}
    </div>
  );
}
