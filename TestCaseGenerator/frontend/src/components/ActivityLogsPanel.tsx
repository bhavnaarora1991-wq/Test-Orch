import React, { useMemo, useState } from 'react';
import {
  Activity,
  FileText,
  ListChecks,
  CloudUpload,
  Search,
  Trash2,
  Clock
} from 'lucide-react';

export interface ActivityLogItem {
  type: 'plan' | 'cases' | 'upload';
  title: string;
  count: number;
  timestamp: string;
  detail?: string;
}

interface Props {
  logs: ActivityLogItem[];
  onClearLogs: () => void;
}

export default function ActivityLogsPanel({ logs, onClearLogs }: Props) {
  const [filterType, setFilterType] = useState<'all' | 'plan' | 'cases' | 'upload'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const counts = useMemo(() => {
    const planCount = logs.filter(l => l.type === 'plan').length;
    const casesBatches = logs.filter(l => l.type === 'cases').length;
    const totalCasesGenerated = logs
      .filter(l => l.type === 'cases')
      .reduce((acc, l) => acc + (l.count || 0), 0);
    const uploadCount = logs.filter(l => l.type === 'upload').length;
    return { planCount, casesBatches, totalCasesGenerated, uploadCount };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter(item => {
      if (filterType !== 'all' && item.type !== filterType) return false;
      if (q) {
        const hay = `${item.title} ${item.detail || ''} ${item.type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, filterType, searchQuery]);

  const getBadgeLabel = (type: ActivityLogItem['type']) => {
    if (type === 'plan') return 'Test Plan';
    if (type === 'upload') return 'ADO / JIRA Upload';
    return 'Test Cases';
  };

  const getIcon = (type: ActivityLogItem['type']) => {
    if (type === 'plan') return <FileText size={16} color="var(--accent)" />;
    if (type === 'upload') return <CloudUpload size={16} color="#27ae60" />;
    return <ListChecks size={16} color="var(--primary)" />;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* KPI Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 16
        }}
      >
        {[
          { label: 'Total Activities', value: logs.length, accent: 'var(--primary)' },
          { label: 'Test Plans Created', value: counts.planCount, accent: 'var(--accent)' },
          { label: 'Test Cases Generated', value: counts.totalCasesGenerated, accent: '#2980b9' },
          { label: 'ADO / JIRA Uploads', value: counts.uploadCount, accent: '#27ae60' }
        ].map(stat => (
          <div
            key={stat.label}
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius)',
              padding: '16px 20px',
              boxShadow: 'var(--shadow)'
            }}
          >
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 600 }}>
              {stat.label}
            </div>
            <div style={{ fontSize: '1.75rem', fontWeight: 800, color: stat.accent, marginTop: 4 }}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Main Activity Logs Card */}
      <div className="history-card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={20} color="var(--primary)" />
            <h3 style={{ color: 'var(--secondary)', fontWeight: 700, margin: 0 }}>
              Activity Logs ({filteredLogs.length})
            </h3>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[
                { id: 'all' as const, label: 'All' },
                { id: 'plan' as const, label: 'Test Plans' },
                { id: 'cases' as const, label: 'Test Cases' },
                { id: 'upload' as const, label: 'Uploads' }
              ].map(tab => {
                const active = filterType === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterType(tab.id)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 16,
                      border: `1.5px solid ${active ? 'var(--primary)' : 'var(--border-subtle)'}`,
                      background: active ? 'var(--badge-soft-bg)' : 'var(--surface-subtle)',
                      color: active ? 'var(--badge-soft-text)' : 'var(--muted)',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search
                size={14}
                color="var(--muted)"
                style={{ position: 'absolute', left: 10, pointerEvents: 'none' }}
              />
              <input
                type="text"
                placeholder="Search activity logs..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: 210,
                  padding: '6px 10px 6px 30px',
                  fontSize: '0.82rem',
                  borderRadius: 16
                }}
              />
            </div>

            {logs.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  if (window.confirm('Clear all activity logs?')) {
                    onClearLogs();
                  }
                }}
                style={{
                  padding: '6px 12px',
                  fontSize: '0.78rem',
                  color: '#c0392b',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5
                }}
              >
                <Trash2 size={13} /> Clear Logs
              </button>
            )}
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--muted)' }}>
            <Activity size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
            <p style={{ margin: 0 }}>
              {logs.length === 0
                ? 'No activity logs recorded yet. Generate a Test Plan, create Test Cases, or upload to ADO/JIRA to see activity here.'
                : 'No activity logs match the current filter or search query.'}
            </p>
          </div>
        ) : (
          <div className="history-list" style={{ maxHeight: 540 }}>
            {filteredLogs.map((h, i) => (
              <div key={`${h.timestamp}-${i}`} className="history-item">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      background: 'var(--chip-bg)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      marginTop: 2
                    }}
                  >
                    {getIcon(h.type)}
                  </div>
                  <div className="history-info" style={{ minWidth: 0 }}>
                    <span className="history-title" style={{ wordBreak: 'break-word' }}>
                      {h.title}
                    </span>
                    {h.detail && (
                      <span style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
                        {h.detail}
                      </span>
                    )}
                    <span className="history-meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={11} />
                      {new Date(h.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
                  <span style={{ fontWeight: 700, color: 'var(--secondary)', fontSize: '0.88rem' }}>
                    {h.type === 'upload'
                      ? `${h.count} ${h.count === 1 ? 'Item' : 'Items'}`
                      : `${h.count} ${h.type === 'plan' ? 'Plan' : 'Cases'}`}
                  </span>
                  <span className={`history-badge badge-${h.type}`}>{getBadgeLabel(h.type)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
