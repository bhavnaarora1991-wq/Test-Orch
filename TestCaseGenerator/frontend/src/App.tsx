import React, { useState } from 'react';
import { 
  LayoutDashboard, 
  FileText, 
  ListChecks, 
  Settings, 
  UploadCloud, 
  ChevronDown, 
  Play,
  Download,
  PlayCircle,
  Bug,
  TestTubes,
  RefreshCw,
  Loader2,
  CheckCircle2,
  XCircle,
  CloudUpload,
  Database,
  Cpu,
  GitBranch,
  Globe,
  KeyRound,
  Eye,
  EyeOff,
  ArrowRight,
  Link2,
  Sun,
  Moon,
  X,
  Activity,
  AlertCircle,
  MinusCircle,
  LogOut,
  FolderKanban
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { TestCase } from './types/testCase';
import TestCaseTable from './components/TestCaseTable';
import ExecutionPanel, { TestExecutionDetail } from './components/ExecutionPanel';
import BugPanel from './components/BugPanel';
import KnowledgeBasePanel from './components/KnowledgeBasePanel';
import BoardUrlImporter from './components/BoardUrlImporter';
import MultiFileImporter from './components/MultiFileImporter';
import UploadToTrackerModal from './components/UploadToTrackerModal';
import ActivityLogsPanel, { ActivityLogItem } from './components/ActivityLogsPanel';
import LoginScreen from './components/LoginScreen';
import {
  extractTestDataFields
} from './utils/testDataExtractor';
import { apiFetch, sanitizeSpreadsheetCell } from './utils/apiClient';

// ─── Helpers ────────────────────────────────────────────────────────────────
const DEFAULT_PROJECTS = [
  'TeamOrbit',
  'Customer Portal',
  'Payments Gateway',
  'Mobile Banking',
  'Internal CRM'
];

/** Format username with initial caps (e.g. "admin" -> "Admin", "bhawna" -> "Bhawna") */
function formatDisplayName(username: string): string {
  const cleaned = (username || '').trim();
  if (!cleaned) return '';
  return cleaned.replace(/(^|[\s._-])([a-zA-Z])/g, (_, sep, ch) => `${sep}${ch.toUpperCase()}`);
}

interface ProjectWorkspaceSnapshot {
  testCases: TestCase[];
  testPlanContent: string;
  testPlanTitle: string;
  executionResults: Record<string, any>;
  executionDetails: Record<string, TestExecutionDetail>;
  history: ActivityLogItem[];
  automationTargetUrl: string;
  validCredentials: { username: string; password: string };
  testDataMap: Record<string, Record<string, string>>;
  fileNamesMap: Record<string, Record<string, string>>;
}

function getProjectStorageKey(projectName: string): string {
  return `project_workspace::${projectName.trim().toLowerCase()}`;
}

function createEmptyWorkspace(): ProjectWorkspaceSnapshot {
  return {
    testCases: [],
    testPlanContent: '',
    testPlanTitle: '',
    executionResults: {},
    executionDetails: {},
    history: [],
    automationTargetUrl: '',
    validCredentials: { username: '', password: '' },
    testDataMap: {},
    fileNamesMap: {}
  };
}

function loadProjectWorkspace(projectName: string, migrateLegacyIfMissing: boolean): ProjectWorkspaceSnapshot {
  try {
    const raw = localStorage.getItem(getProjectStorageKey(projectName));
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...createEmptyWorkspace(),
        ...parsed,
        validCredentials: parsed.validCredentials || { username: '', password: '' }
      };
    }
  } catch {}

  if (migrateLegacyIfMissing) {
    let legacyHistory: ActivityLogItem[] = [];
    let legacyResults: Record<string, any> = {};
    let legacyDetails: Record<string, TestExecutionDetail> = {};
    try {
      legacyHistory = JSON.parse(localStorage.getItem('generation_history') || '[]');
    } catch {}
    try {
      legacyResults = JSON.parse(localStorage.getItem('execution_results') || '{}');
    } catch {}
    try {
      legacyDetails = JSON.parse(localStorage.getItem('playwright_execution_details') || '{}');
    } catch {}
    return {
      ...createEmptyWorkspace(),
      executionResults: legacyResults,
      executionDetails: legacyDetails,
      history: legacyHistory
    };
  }

  return createEmptyWorkspace();
}

function saveProjectWorkspace(projectName: string, data: ProjectWorkspaceSnapshot): void {
  if (!projectName) return;
  const key = getProjectStorageKey(projectName);
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    try {
      const compactDetails: Record<string, TestExecutionDetail> = {};
      for (const [k, v] of Object.entries(data.executionDetails || {})) {
        const { script: _omit, ...rest } = v;
        compactDetails[k] = rest;
      }
      localStorage.setItem(key, JSON.stringify({ ...data, executionDetails: compactDetails }));
    } catch {}
  }
}

function getAssignedProjectForUser(username: string, fallbackProject: string): string {
  const key = username.trim().toLowerCase();
  if (!key) return fallbackProject;
  try {
    const raw = localStorage.getItem('user_project_assignments');
    if (raw) {
      const map = JSON.parse(raw);
      if (map && typeof map[key] === 'string' && map[key].trim()) {
        return map[key].trim();
      }
    }
  } catch {}
  return fallbackProject;
}

/** Extract a Jira issue key from either a plain ID or a full Atlassian URL */
function extractJiraKey(input: string): string | null {
  const trimmed = input.trim();
  // Match a bare key like PROJ-123
  const bareMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9_]+-\d+)$/);
  if (bareMatch) return bareMatch[1].toUpperCase();
  // Match from a URL like https://company.atlassian.net/browse/PROJ-123
  const urlMatch = trimmed.match(/\/browse\/([A-Za-z][A-Za-z0-9_]+-\d+)/);
  if (urlMatch) return urlMatch[1].toUpperCase();
  return null;
}

/** Extract an Azure DevOps Work Item ID from a plain number or full ADO URL */
function extractAdoId(input: string): string | null {
  const trimmed = input.trim();
  // 1. Full ADO Work Item URL: .../_workitems/edit/12345 or .../workitems/edit/12345
  const editUrlMatch = trimmed.match(/workitems\/edit\/(\d+)/i);
  if (editUrlMatch) return editUrlMatch[1];

  // 2. ADO short URL or query URL: ...?workitem=12345 or ...&id=12345
  const paramMatch = trimmed.match(/[?&](?:workitem|id)=(\d+)/i);
  if (paramMatch) return paramMatch[1];

  // 3. Visualstudio.com legacy URL: https://org.visualstudio.com/project/_workitems#_a=edit&id=12345
  const vsUrlMatch = trimmed.match(/visualstudio\.com.*[#&?]id=(\d+)/i);
  if (vsUrlMatch) return vsUrlMatch[1];

  // 4. Any dev.azure.com URL with trailing ID: https://dev.azure.com/.../12345
  const generalAdoUrlMatch = trimmed.match(/dev\.azure\.com\/.*\/(\d+)/i);
  if (generalAdoUrlMatch) return generalAdoUrlMatch[1];

  // 5. Bare numeric format: #12345 or 12345 (2 to 10 digits)
  const bareMatch = trimmed.match(/^#?(\d{2,10})$/);
  if (bareMatch) return bareMatch[1];

  return null;
}

// Default QA prompt template
const DEFAULT_QA_PROMPT = `You are a QA engineer.

Generate test cases ONLY based on the provided acceptance criteria.
Do NOT assume any functionality that is not explicitly mentioned.

For each acceptance criterion:
- Create at least 2 test cases
- Include:
  - Test Case ID
  - Title
  - Preconditions
  - Steps
  - Expected Result

If acceptance criteria are unclear or missing, say:
"Insufficient information to generate test cases."

Every test case must explicitly reference the acceptance criterion it is derived from.

Check if each test case is strictly derived from the acceptance criteria.
Flag any that introduce new functionality.`;

type ActiveMenu = 'dashboard' | 'plan' | 'cases' | 'execute' | 'bugs' | 'knowledge' | 'activity' | 'settings';
type ActivePanel = 'file' | 'board' | 'instructions' | null;

const GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
  'allam-2-7b'
];

const COPILOT_MODELS = [
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-4-turbo',
  'o1',
  'o3-mini'
];

const OPENAI_MODELS = [
  'o1',
  'o3-mini',
  'gpt-4.5-preview',
  'gpt-4o',
  'gpt-4o-mini'
];

const ANTHROPIC_MODELS = [
  'claude-3-7-sonnet-latest',
  'claude-3-5-sonnet-latest',
  'claude-3-5-haiku-latest',
  'claude-3-opus-latest'
];

const GEMINI_MODELS = [
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-1.5-pro'
];

export default function App() {
  const [loggedInUser, setLoggedInUser] = useState<string>(() => {
    return (
      sessionStorage.getItem('app_auth_user') ||
      localStorage.getItem('app_auth_user') ||
      ''
    );
  });

  // Primary project comes from configured ADO project or defaults to TeamOrbit
  const initialPrimaryProject = (localStorage.getItem('ado_project') || '').trim() || DEFAULT_PROJECTS[0];
  const initialIsAdmin = loggedInUser.trim().toLowerCase() === 'admin';
  const initialSelectedProject = initialIsAdmin
    ? (localStorage.getItem('selected_project') || '').trim() || initialPrimaryProject
    : getAssignedProjectForUser(loggedInUser, initialPrimaryProject);
  const initialWorkspaceRef = React.useRef<ProjectWorkspaceSnapshot | null>(null);
  if (!initialWorkspaceRef.current) {
    initialWorkspaceRef.current = loadProjectWorkspace(
      initialSelectedProject,
      initialSelectedProject.toLowerCase() === initialPrimaryProject.toLowerCase()
    );
  }
  const initialWorkspace = initialWorkspaceRef.current;

  const [selectedProject, setSelectedProject] = useState<string>(initialSelectedProject);
  const loadedProjectRef = React.useRef<string>(initialSelectedProject);

  const [activeMenu, setActiveMenu] = useState<ActiveMenu>(() => {
    const saved = localStorage.getItem('activeMenu') as ActiveMenu;
    if (saved && ['dashboard', 'plan', 'cases', 'execute', 'bugs', 'knowledge', 'activity', 'settings'].includes(saved)) {
      return saved;
    }
    return 'dashboard';
  });
  const [activePanel, setActivePanel] = useState<ActivePanel>('file');
  const [isJiraAdoOpen, setIsJiraAdoOpen] = useState(true);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isInstructionsOpen, setIsInstructionsOpen] = useState(false);

  const [storyId, setStoryId] = useState('');
  const [instructions, setInstructions] = useState('');
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [testCases, setTestCases] = useState<TestCase[]>(initialWorkspace.testCases);
  const [testPlanContent, setTestPlanContent] = useState(initialWorkspace.testPlanContent);
  const [testPlanTitle, setTestPlanTitle] = useState(initialWorkspace.testPlanTitle);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [message, setMessage] = useState({ text: '', type: '' });

  // Jira Integration States (token stored securely in backend encrypted vault, never localStorage)
  const [jiraUrl, setJiraUrl] = useState(localStorage.getItem('jira_url') || '');
  const [jiraProjectKey, setJiraProjectKey] = useState(localStorage.getItem('jira_project_key') || '');
  const [jiraUsername, setJiraUsername] = useState(localStorage.getItem('jira_username') || '');
  const [jiraToken, setJiraToken] = useState('');
  const [jiraStatus, setJiraStatus] = useState<'idle' | 'testing' | 'valid' | 'invalid'>('idle');
  const [jiraErrorMsg, setJiraErrorMsg] = useState('');
  const [showJiraModal, setShowJiraModal] = useState(false);

  // Azure DevOps (ADO) Integration States (PAT stored securely in backend encrypted vault, never localStorage)
  const [adoOrgUrl, setAdoOrgUrl] = useState(localStorage.getItem('ado_org_url') || '');
  const [adoProject, setAdoProject] = useState(localStorage.getItem('ado_project') || '');
  const [adoPat, setAdoPat] = useState('');
  const [adoStatus, setAdoStatus] = useState<'idle' | 'testing' | 'valid' | 'invalid'>('idle');
  const [adoErrorMsg, setAdoErrorMsg] = useState('');

  // Story fetch state (supports Jira or ADO)
  type StoryFetchStatus = 'idle' | 'fetching' | 'success' | 'error';
  const [jiraFetchStatus, setJiraFetchStatus] = useState<StoryFetchStatus>('idle');
  const [jiraStoryPreview, setJiraStoryPreview] = useState<{ key: string; details: string; source?: 'jira' | 'ado' } | null>(null);
  const [jiraFetchError, setJiraFetchError] = useState('');

  const [provider, setProvider] = useState<'groq' | 'copilot' | 'openai' | 'anthropic'>(() => {
    const saved = localStorage.getItem('provider');
    if (saved === 'copilot' || saved === 'openai' || saved === 'anthropic' || saved === 'groq') {
      return saved;
    }
    return 'groq';
  });

  const [isAppearanceOpen, setIsAppearanceOpen] = useState(true);
  const [isProvidersOpen, setIsProvidersOpen] = useState(true);
  const [isWorkTrackingOpen, setIsWorkTrackingOpen] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('app_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('app_theme', theme);
  }, [theme]);

  // Auto-dismiss informational and success banner messages after 4 seconds
  React.useEffect(() => {
    if (!message.text || message.type === 'error') return;
    const timer = setTimeout(() => {
      setMessage({ text: '', type: '' });
    }, 4000);
    return () => clearTimeout(timer);
  }, [message]);

  const [copilotKey, setCopilotKey] = useState('');
  const [copilotEndpoint, setCopilotEndpoint] = useState(localStorage.getItem('copilot_endpoint') || 'https://models.inference.ai.azure.com');
  const [selectedCopilotModel, setSelectedCopilotModel] = useState(
    localStorage.getItem('copilot_model') || COPILOT_MODELS[0]
  );
  const [copilotStatus, setCopilotStatus] = useState<'idle' | 'testing' | 'valid' | 'invalid'>('idle');
  const [copilotErrorMsg, setCopilotErrorMsg] = useState('');

  const [groqKey, setGroqKey] = useState('');
  const [groqStatus, setGroqStatus] = useState<'idle' | 'testing' | 'valid' | 'invalid'>('idle');
  const [selectedGroqModel, setSelectedGroqModel] = useState(
    localStorage.getItem('groq_model') || GROQ_MODELS[0]
  );

  const [openaiKey, setOpenaiKey] = useState('');
  const [openaiStatus, setOpenaiStatus] = useState<'idle' | 'testing' | 'valid' | 'invalid'>('idle');
  const [selectedOpenaiModel, setSelectedOpenaiModel] = useState(
    localStorage.getItem('openai_model') || OPENAI_MODELS[0]
  );

  const [anthropicKey, setAnthropicKey] = useState('');
  const [anthropicStatus, setAnthropicStatus] = useState<'idle' | 'testing' | 'valid' | 'invalid'>('idle');
  const [selectedAnthropicModel, setSelectedAnthropicModel] = useState(
    localStorage.getItem('anthropic_model') || ANTHROPIC_MODELS[0]
  );

  // Encrypted backend vault status (only masked hints + boolean flags ever reach the browser)
  const [vaultStatus, setVaultStatus] = useState({
    groqKeyConfigured: false,
    groqKeyHint: '',
    copilotKeyConfigured: false,
    copilotKeyHint: '',
    openaiKeyConfigured: false,
    openaiKeyHint: '',
    anthropicKeyConfigured: false,
    anthropicKeyHint: '',
    jiraTokenConfigured: false,
    jiraTokenHint: '',
    adoPatConfigured: false,
    adoPatHint: ''
  });

  const applyVaultStatus = (data: any) => {
    if (!data) return;
    setVaultStatus({
      groqKeyConfigured: Boolean(data.groqKeyConfigured),
      groqKeyHint: data.groqKeyHint || '',
      copilotKeyConfigured: Boolean(data.copilotKeyConfigured),
      copilotKeyHint: data.copilotKeyHint || '',
      openaiKeyConfigured: Boolean(data.openaiKeyConfigured),
      openaiKeyHint: data.openaiKeyHint || '',
      anthropicKeyConfigured: Boolean(data.anthropicKeyConfigured),
      anthropicKeyHint: data.anthropicKeyHint || '',
      jiraTokenConfigured: Boolean(data.jiraTokenConfigured),
      jiraTokenHint: data.jiraTokenHint || '',
      adoPatConfigured: Boolean(data.adoPatConfigured),
      adoPatHint: data.adoPatHint || ''
    });
    if (data.jiraUrl) setJiraUrl(data.jiraUrl);
    if (data.jiraProjectKey) setJiraProjectKey(data.jiraProjectKey);
    if (data.jiraUsername) setJiraUsername(data.jiraUsername);
    if (data.adoOrgUrl) setAdoOrgUrl(data.adoOrgUrl);
    if (data.adoProject) setAdoProject(data.adoProject);
    if (data.copilotEndpoint) setCopilotEndpoint(data.copilotEndpoint);
  };

  const persistToVault = async (updates: Record<string, string | null | undefined>) => {
    try {
      const res = await apiFetch('/api/secrets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        applyVaultStatus(data);
      }
    } catch {
      // ignore if backend temporarily offline
    }
  };

  // One-time migration: move any legacy plaintext keys out of browser localStorage into backend encrypted vault
  React.useEffect(() => {
    (async () => {
      try {
        const legacyPayload: Record<string, string> = {};
        const legacyMap: Array<[string, string]> = [
          ['groq_key', 'groqKey'],
          ['copilot_key', 'copilotKey'],
          ['copilot_endpoint', 'copilotEndpoint'],
          ['openai_key', 'openaiKey'],
          ['anthropic_key', 'anthropicKey'],
          ['jira_url', 'jiraUrl'],
          ['jira_project_key', 'jiraProjectKey'],
          ['jira_username', 'jiraUsername'],
          ['jira_token', 'jiraToken'],
          ['ado_org_url', 'adoOrgUrl'],
          ['ado_project', 'adoProject'],
          ['ado_pat', 'adoPat']
        ];
        for (const [lsKey, vaultKey] of legacyMap) {
          const val = localStorage.getItem(lsKey);
          if (val && val.trim()) legacyPayload[vaultKey] = val.trim();
        }
        if (Object.keys(legacyPayload).length > 0) {
          const migRes = await apiFetch('/api/secrets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(legacyPayload)
          });
          if (migRes.ok) {
            const data = await migRes.json();
            applyVaultStatus(data);
            // Purge all secret tokens/keys from browser localStorage immediately
            ['groq_key', 'copilot_key', 'openai_key', 'anthropic_key', 'gemini_key', 'jira_token', 'ado_pat'].forEach(k =>
              localStorage.removeItem(k)
            );
            return;
          }
        }
        // Always purge any leftover plaintext secret keys from localStorage
        ['groq_key', 'copilot_key', 'openai_key', 'anthropic_key', 'gemini_key', 'jira_token', 'ado_pat'].forEach(k =>
          localStorage.removeItem(k)
        );
        const statusRes = await apiFetch('/api/secrets/status');
        if (statusRes.ok) {
          const data = await statusRes.json();
          applyVaultStatus(data);
        }
      } catch {
        // backend may still be starting
      }
    })();
  }, []);

  const [executionResults, setExecutionResults] = useState<Record<string, any>>(
    initialWorkspace.executionResults
  );
  const [executionDetails, setExecutionDetails] = useState<Record<string, TestExecutionDetail>>(
    initialWorkspace.executionDetails
  );

  const handleSaveExecutionDetail = (tcId: string, detail: TestExecutionDetail) => {
    setExecutionDetails(prev => {
      const next = { ...prev, [tcId]: detail };
      if (loadedProjectRef.current.toLowerCase() === primaryProject.toLowerCase()) {
        try {
          localStorage.setItem('playwright_execution_details', JSON.stringify(next));
        } catch {
          try {
            const compact: Record<string, TestExecutionDetail> = {};
            for (const [k, v] of Object.entries(next)) {
              const { script: _omit, ...rest } = v;
              compact[k] = rest;
            }
            localStorage.setItem('playwright_execution_details', JSON.stringify(compact));
          } catch {}
        }
      }
      return next;
    });
  };

  const handleClearExecutionDetails = () => {
    setExecutionDetails({});
    if (loadedProjectRef.current.toLowerCase() === primaryProject.toLowerCase()) {
      localStorage.removeItem('playwright_execution_details');
    }
  };

  // Shared Test Data, Target URL, and Valid Credentials (remembered per project workspace)
  const [automationTargetUrl, setAutomationTargetUrl] = useState<string>(initialWorkspace.automationTargetUrl);
  const [validCredentials, setValidCredentials] = useState<{ username: string; password: string }>(
    initialWorkspace.validCredentials
  );
  const [showValidPassword, setShowValidPassword] = useState(false);

  const [testDataMap, setTestDataMap] = useState<Record<string, Record<string, string>>>(
    initialWorkspace.testDataMap
  );
  const [fileNamesMap, setFileNamesMap] = useState<Record<string, Record<string, string>>>(
    initialWorkspace.fileNamesMap
  );
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);

  const handleTestDataChange = (tcId: string, fieldKey: string, value: string) => {
    setTestDataMap(prev => ({
      ...prev,
      [tcId]: {
        ...(prev[tcId] || {}),
        [fieldKey]: value
      }
    }));
  };

  const handleUpdateTestCase = (tcId: string, updates: Partial<TestCase>) => {
    setTestCases(prev =>
      prev.map(tc => (tc.id === tcId ? { ...tc, ...updates } : tc))
    );
  };

  const handleDeleteTestCase = (tcId: string) => {
    setTestCases(prev => prev.filter(tc => tc.id !== tcId));
    setExecutionResults(prev => {
      const next = { ...prev };
      delete next[tcId];
      localStorage.setItem('execution_results', JSON.stringify(next));
      return next;
    });
  };

  const getActiveLlmConfig = () => {
    if (provider === 'copilot') {
      return {
        model: selectedCopilotModel,
        apiKey: copilotKey,
        configured: Boolean(copilotKey || vaultStatus.copilotKeyConfigured),
        endpoint: copilotEndpoint
      };
    }
    if (provider === 'openai') {
      return {
        model: selectedOpenaiModel,
        apiKey: openaiKey,
        configured: Boolean(openaiKey || vaultStatus.openaiKeyConfigured),
        endpoint: ''
      };
    }
    if (provider === 'anthropic') {
      return {
        model: selectedAnthropicModel,
        apiKey: anthropicKey,
        configured: Boolean(anthropicKey || vaultStatus.anthropicKeyConfigured),
        endpoint: ''
      };
    }
    return {
      model: selectedGroqModel,
      apiKey: groqKey,
      configured: Boolean(groqKey || vaultStatus.groqKeyConfigured),
      endpoint: ''
    };
  };

  const handleBoardBatchComplete = (cases: TestCase[], _combinedContext: string, batchTitle: string, isNewBatch = false) => {
    const sequentialCases = cases.map((tc, idx) => ({
      ...tc,
      id: `TC_${String(idx + 1).padStart(3, '0')}`
    }));
    setTestCases(sequentialCases);

    const freshResults: Record<string, any> = {};
    sequentialCases.forEach(tc => {
      freshResults[tc.id] = 'Not Started';
    });
    setExecutionResults(freshResults);
    setExecutionDetails({});
    localStorage.setItem('execution_results', JSON.stringify(freshResults));
    localStorage.removeItem('playwright_execution_details');

    // Keep Target URL, Valid Credentials, and Test Data blank on a fresh batch until the user explicitly enters them
    if (isNewBatch) {
      setAutomationTargetUrl('');
      setValidCredentials({ username: '', password: '' });
      setTestDataMap({});
      setFileNamesMap({});
      localStorage.removeItem('automation_target_url');
      localStorage.removeItem('automation_valid_credentials');
      localStorage.removeItem('playwright_test_data');
    }

    setHistory(prev => {
      const existingIdx = prev.findIndex(h => h.title === batchTitle && Date.now() - new Date(h.timestamp).getTime() < 5 * 60 * 1000);
      const entry: HistoryItem = {
        type: 'cases',
        title: batchTitle,
        count: sequentialCases.length,
        timestamp: new Date().toISOString()
      };
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = entry;
        return copy;
      }
      return [entry, ...prev];
    });
  };

  const handleFilePlanGenerated = (planMarkdown: string, title: string) => {
    setTestPlanContent(planMarkdown);
    setTestPlanTitle(title || 'AI Generated Test Plan');
    setHistory(prev => [
      {
        type: 'plan',
        title,
        count: 1,
        timestamp: new Date().toISOString()
      },
      ...prev
    ]);
  };

  const handleAutomationFileUpload = async (tcId: string, fieldKey: string, file: File | null) => {
    if (!file) return;
    const uploadToken = `${tcId}_${fieldKey}`;
    setUploadingKey(uploadToken);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch('/api/automation/upload-attachment', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (res.ok && data.success && (data.uploadId || data.filePath)) {
        handleTestDataChange(tcId, fieldKey, data.uploadId || data.filePath);
        setFileNamesMap(prev => ({
          ...prev,
          [tcId]: { ...(prev[tcId] || {}), [fieldKey]: `${data.fileName} (${(data.size / 1024).toFixed(1)} KB)` }
        }));
      } else {
        alert('Failed to upload attachment file: ' + (data.error || 'Server error'));
      }
    } catch (err: any) {
      alert('File upload error: ' + (err?.message || 'Network error'));
    } finally {
      setUploadingKey(null);
    }
  };

  const applyValidCredentialsToCases = (creds: { username: string; password: string }) => {
    setTestDataMap(prev => {
      const next = { ...prev };
      for (const tc of testCases) {
        const fields = extractTestDataFields(tc);
        const combined = `${tc.summary || ''} ${tc.testSteps || ''}`.toLowerCase();
        const isInvalidUserTest = /\b(invalid|incorrect|wrong|non-?existent|locked|empty|blank)\s+(email|username|user)/i.test(combined);
        const isInvalidPassTest = /\b(invalid|incorrect|wrong|empty|blank)\s+password/i.test(combined);
        const tcData = { ...(next[tc.id] || {}) };
        let touched = false;
        for (const f of fields) {
          if (f.key === 'username' && f.required && creds.username && !isInvalidUserTest) {
            tcData[f.key] = creds.username;
            touched = true;
          } else if (f.key === 'password' && f.required && creds.password && !isInvalidPassTest) {
            tcData[f.key] = creds.password;
            touched = true;
          }
        }
        if (touched) next[tc.id] = tcData;
      }
      return next;
    });
  };

  type HistoryItem = ActivityLogItem;

  const [history, setHistory] = useState<HistoryItem[]>(initialWorkspace.history);

  // Derived project catalog & user display metadata
  const primaryProject = (adoProject || '').trim() || DEFAULT_PROJECTS[0];
  const isAdminUser = loggedInUser.trim().toLowerCase() === 'admin';
  const displayUsername = formatDisplayName(loggedInUser);
  const availableProjects = React.useMemo(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    const addUnique = (name: string) => {
      const trimmed = (name || '').trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        ordered.push(trimmed);
      }
    };
    addUnique(primaryProject);
    DEFAULT_PROJECTS.forEach(addUnique);
    addUnique(selectedProject);
    return ordered;
  }, [primaryProject, selectedProject]);

  // Persist current workspace snapshot whenever project-scoped state changes
  React.useEffect(() => {
    if (!selectedProject || loadedProjectRef.current !== selectedProject) return;
    const snapshot: ProjectWorkspaceSnapshot = {
      testCases,
      testPlanContent,
      testPlanTitle,
      executionResults,
      executionDetails,
      history,
      automationTargetUrl,
      validCredentials,
      testDataMap,
      fileNamesMap
    };
    saveProjectWorkspace(selectedProject, snapshot);
    if (selectedProject.toLowerCase() === primaryProject.toLowerCase()) {
      try {
        localStorage.setItem('generation_history', JSON.stringify(history));
        localStorage.setItem('execution_results', JSON.stringify(executionResults));
      } catch {}
    }
  }, [
    selectedProject,
    primaryProject,
    testCases,
    testPlanContent,
    testPlanTitle,
    executionResults,
    executionDetails,
    history,
    automationTargetUrl,
    validCredentials,
    testDataMap,
    fileNamesMap
  ]);

  const switchProjectWorkspace = (nextProject: string, notify = false) => {
    const target = (nextProject || '').trim() || primaryProject;
    if (target === loadedProjectRef.current && target === selectedProject) return;

    // 1. Save outgoing project snapshot synchronously
    if (loadedProjectRef.current) {
      saveProjectWorkspace(loadedProjectRef.current, {
        testCases,
        testPlanContent,
        testPlanTitle,
        executionResults,
        executionDetails,
        history,
        automationTargetUrl,
        validCredentials,
        testDataMap,
        fileNamesMap
      });
    }

    // 2. Load incoming project snapshot
    const nextData = loadProjectWorkspace(
      target,
      target.toLowerCase() === primaryProject.toLowerCase()
    );
    loadedProjectRef.current = target;
    setSelectedProject(target);
    localStorage.setItem('selected_project', target);

    // 3. Hydrate all workspace states across Dashboard, Plans, Cases, Execution, Bugs & Activity Logs
    setTestCases(nextData.testCases);
    setTestPlanContent(nextData.testPlanContent);
    setTestPlanTitle(nextData.testPlanTitle);
    setExecutionResults(nextData.executionResults);
    setExecutionDetails(nextData.executionDetails);
    setHistory(nextData.history);
    setAutomationTargetUrl(nextData.automationTargetUrl);
    setValidCredentials(nextData.validCredentials);
    setTestDataMap(nextData.testDataMap);
    setFileNamesMap(nextData.fileNamesMap);

    // Clear transient input state and refresh mounted sub-panels
    setStoryId('');
    setInstructions('');
    setUploadedFile(null);
    setJiraStoryPreview(null);
    setJiraFetchStatus('idle');
    setJiraFetchError('');
    setRefreshKey(k => k + 1);

    if (notify) {
      setMessage({ text: `Switched workspace to ${target}.`, type: 'info' });
    }
  };

  // Modal temporary states for Jira
  const [modalJiraUrl, setModalJiraUrl] = useState(jiraUrl);
  const [modalProjectKey, setModalProjectKey] = useState(jiraProjectKey);
  const [modalStoryId, setModalStoryId] = useState('');

  // Safety: Reset model if the saved one has been decommissioned
  React.useEffect(() => {
    if (!GROQ_MODELS.includes(selectedGroqModel)) {
      setSelectedGroqModel(GROQ_MODELS[0]);
    }
  }, [selectedGroqModel]);

  const handleTestGroq = async () => {
    if (!groqKey && !vaultStatus.groqKeyConfigured) return;
    setGroqStatus('testing');
    try {
      const res = await apiFetch('/api/test-groq', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: groqKey || undefined }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setGroqStatus('valid');
        if (groqKey) {
          await persistToVault({ groqKey });
          setGroqKey('');
        }
      } else {
        setGroqStatus('invalid');
      }
    } catch {
      setGroqStatus('invalid');
    }
  };

  const handleTestCopilot = async () => {
    if (!copilotKey && !vaultStatus.copilotKeyConfigured) return;
    setCopilotStatus('testing');
    setCopilotErrorMsg('');
    try {
      const res = await apiFetch('/api/test-copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: copilotKey || undefined,
          endpoint: copilotEndpoint,
          model: selectedCopilotModel
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCopilotStatus('valid');
        await persistToVault({
          ...(copilotKey ? { copilotKey } : {}),
          copilotEndpoint
        });
        if (copilotKey) setCopilotKey('');
        localStorage.setItem('copilot_endpoint', copilotEndpoint);
        localStorage.setItem('copilot_model', selectedCopilotModel);
      } else {
        setCopilotStatus('invalid');
        setCopilotErrorMsg(data.message || 'Connection failed');
      }
    } catch (e: any) {
      setCopilotStatus('invalid');
      setCopilotErrorMsg(e?.message || 'Connection failed');
    }
  };

  const handleTestOpenAI = async () => {
    if (!openaiKey && !vaultStatus.openaiKeyConfigured) return;
    setOpenaiStatus('testing');
    try {
      const res = await apiFetch('/api/generate/test-openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: openaiKey || undefined }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOpenaiStatus('valid');
        if (openaiKey) {
          await persistToVault({ openaiKey });
          setOpenaiKey('');
        }
      } else {
        setOpenaiStatus('invalid');
      }
    } catch {
      setOpenaiStatus('invalid');
    }
  };

  const handleTestAnthropic = async () => {
    if (!anthropicKey && !vaultStatus.anthropicKeyConfigured) return;
    setAnthropicStatus('testing');
    try {
      const res = await apiFetch('/api/generate/test-anthropic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: anthropicKey || undefined }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setAnthropicStatus('valid');
        if (anthropicKey) {
          await persistToVault({ anthropicKey });
          setAnthropicKey('');
        }
      } else {
        setAnthropicStatus('invalid');
      }
    } catch {
      setAnthropicStatus('invalid');
    }
  };

  React.useEffect(() => {
    localStorage.setItem('provider', provider);
  }, [provider]);

  React.useEffect(() => {
    localStorage.setItem('groq_model', selectedGroqModel);
  }, [selectedGroqModel]);

  React.useEffect(() => {
    localStorage.setItem('activeMenu', activeMenu);
  }, [activeMenu]);

  React.useEffect(() => {
    localStorage.setItem('openai_model', selectedOpenaiModel);
  }, [selectedOpenaiModel]);

  React.useEffect(() => {
    localStorage.setItem('anthropic_model', selectedAnthropicModel);
  }, [selectedAnthropicModel]);

  React.useEffect(() => {
    localStorage.setItem('jira_url', jiraUrl);
  }, [jiraUrl]);

  React.useEffect(() => {
    localStorage.setItem('jira_project_key', jiraProjectKey);
  }, [jiraProjectKey]);

  React.useEffect(() => {
    localStorage.setItem('execution_results', JSON.stringify(executionResults));
  }, [executionResults]);

  const togglePanel = (panel: ActivePanel) => {
    setActivePanel(activePanel === panel ? null : panel);
  };

  // ─── Jira / ADO smart input ─────────────────────────────────────────────
  const handleStoryIdChange = (raw: string) => {
    setStoryId(raw);
    // Reset preview whenever the user edits the field
    if (jiraFetchStatus !== 'idle') {
      setJiraFetchStatus('idle');
      setJiraStoryPreview(null);
      setJiraFetchError('');
    }
  };

  const handleStoryIdBlur = async () => {
    const raw = storyId.trim();
    if (!raw) return;

    // 1. Try matching ADO Work Item (numeric ID or ADO URL)
    const adoId = extractAdoId(raw);
    if (adoId) {
      setStoryId(`#${adoId}`);
      setJiraFetchStatus('fetching');
      setJiraStoryPreview(null);
      setJiraFetchError('');
      try {
        const res = await apiFetch('/api/ado-workitem', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: adoId,
            orgUrl: adoOrgUrl,
            project: adoProject,
            pat: adoPat || undefined
          })
        });
        const data = await res.json();
        if (res.ok && data.success && data.workItem) {
          setJiraStoryPreview({
            key: `ADO #${data.workItem.id}: ${data.workItem.title}`,
            details: data.workItem.details,
            source: 'ado'
          });
          setJiraFetchStatus('success');
        } else {
          setJiraFetchError(data.error || 'Could not fetch ADO work item. Ensure ADO is configured in Settings.');
          setJiraFetchStatus('error');
        }
      } catch {
        setJiraFetchError('Backend unreachable. Work Item ID will still be used.');
        setJiraFetchStatus('error');
      }
      return;
    }

    // 2. Try matching Jira issue (e.g. PROJ-123 or Jira URL)
    const key = extractJiraKey(raw);
    if (key) {
      setStoryId(key);
      setJiraFetchStatus('fetching');
      setJiraStoryPreview(null);
      setJiraFetchError('');
      try {
        const res = await apiFetch('/api/jira-story-details', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            issueKey: key,
            url: jiraUrl,
            username: jiraUsername,
            token: jiraToken || undefined
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          setJiraStoryPreview({ key: data.issueKey, details: data.details, source: 'jira' });
          setJiraFetchStatus('success');
        } else {
          setJiraFetchError(data.error || 'Could not fetch Jira story details.');
          setJiraFetchStatus('error');
        }
      } catch {
        setJiraFetchError('Backend unreachable. Story ID will still be used for generation.');
        setJiraFetchStatus('error');
      }
      return;
    }
  };

  const handleGenerate = async (mode: 'story' | 'instructions') => {
    if (mode === 'instructions' && !instructions.trim()) {
      setMessage({ text: 'Please enter instructions.', type: 'error' });
      return;
    }
    if (mode === 'story' && !storyId.trim() && !uploadedFile) {
      setMessage({ text: 'Please enter a Jira Story ID or upload a file.', type: 'error' });
      return;
    }

    setLoading(true);
    setMessage({ text: '', type: '' });
    
    try {
      let requirementText = '';

      if (mode === 'instructions') {
        requirementText = instructions;
      } else {
        // If user provided a Jira / ADO link or ID and details are not yet fetched, fetch right now!
        let details = jiraStoryPreview?.details;

        if (!details && storyId.trim()) {
          const raw = storyId.trim();
          const adoId = extractAdoId(raw);
          if (adoId) {
            try {
              const res = await apiFetch('/api/ado-workitem', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: adoId, orgUrl: adoOrgUrl, project: adoProject, pat: adoPat || undefined })
              });
              const data = await res.json();
              if (res.ok && data.success && data.workItem) {
                details = data.workItem.details || '';
                setJiraStoryPreview({ key: `ADO #${data.workItem.id}: ${data.workItem.title}`, details: details || '', source: 'ado' });
                setJiraFetchStatus('success');
              }
            } catch (e) {
              console.warn('[ADO] On-demand fetch failed:', e);
            }
          } else {
            const key = extractJiraKey(raw);
            if (key) {
              try {
                const res = await apiFetch('/api/jira-story-details', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    issueKey: key,
                    url: jiraUrl,
                    username: jiraUsername,
                    token: jiraToken || undefined
                  })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                  details = data.details || '';
                  setJiraStoryPreview({ key: data.issueKey, details: details || '', source: 'jira' });
                  setJiraFetchStatus('success');
                }
              } catch (e) {
                console.warn('[Jira] On-demand fetch failed:', e);
              }
            }
          }
        }

        if (details) {
          requirementText = details;
        } else if (storyId.trim()) {
          // If fetch failed, stop and warn the user instead of sending an empty stub to the AI
          setLoading(false);
          setMessage({
            text: `Cannot generate test cases: Could not fetch requirements for ${storyId}. Please resolve the error shown above or paste the requirements manually in 'Enter Instructions'.`,
            type: 'error'
          });
          return;
        }
      }

      const formData = new FormData();
      if (requirementText) {
        formData.append('requirement', requirementText);
        formData.append('jiraDetails', requirementText);
      }
      if (uploadedFile) formData.append('file', uploadedFile);

      const activeLlm = getActiveLlmConfig();
      formData.append('model', activeLlm.model);
      formData.append('provider', provider);
      if (activeLlm.apiKey) formData.append('apiKey', activeLlm.apiKey);
      if (activeLlm.endpoint) formData.append('endpoint', activeLlm.endpoint);
      formData.append('type', activeMenu);

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000); // 60s timeout

      const res = await apiFetch('/api/generate', {
        method: 'POST',
        body: formData,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      
      let count = 0;
      if (activeMenu === 'plan') {
        setTestPlanContent(data.testPlan);
        setTestPlanTitle(storyId || (uploadedFile ? uploadedFile.name : 'AI Generated Test Plan'));
        count = 1;
      } else {
        // Re-index test cases sequentially with TC_ prefix
        const sequentialCases = (data.testCases || []).map((tc: any, idx: number) => ({
          ...tc,
          id: `TC_${String(idx + 1).padStart(3, '0')}`
        }));
        setTestCases(sequentialCases);
        count = sequentialCases.length;

        // Reset execution statuses, details, credentials, and test data (stay blank until user enters them)
        const freshResults: Record<string, any> = {};
        sequentialCases.forEach((tc: any) => {
          freshResults[tc.id] = 'Not Started';
        });
        setExecutionResults(freshResults);
        setExecutionDetails({});
        localStorage.setItem('execution_results', JSON.stringify(freshResults));
        localStorage.removeItem('playwright_execution_details');

        setAutomationTargetUrl('');
        setValidCredentials({ username: '', password: '' });
        setTestDataMap({});
        setFileNamesMap({});
        localStorage.removeItem('automation_target_url');
        localStorage.removeItem('automation_valid_credentials');
        localStorage.removeItem('playwright_test_data');
      }

      // Save to history
      const newHistoryItem: HistoryItem = {
        type: activeMenu === 'plan' ? 'plan' : 'cases',
        title: storyId || (uploadedFile ? uploadedFile.name : 'Custom Instructions'),
        count: count,
        timestamp: new Date().toISOString()
      };
      setHistory(prev => [newHistoryItem, ...prev]);

      const outputType = activeMenu === 'plan' ? 'Test Plan' : 'Test Cases';
      setMessage({ 
        text: activeMenu === 'plan' 
          ? 'Test plan generated successfully!' 
          : `Generated ${count} test cases successfully!`, 
        type: 'success' 
      });
    } catch (e: any) {
      setMessage({ text: e.message || 'An error occurred.', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const [uploadLoading, setUploadLoading] = useState(false);

  const handleUploadToJira = () => {
    setModalJiraUrl(jiraUrl);
    setModalProjectKey(jiraProjectKey);
    setModalStoryId(storyId);
    setShowJiraModal(true);
  };

  const confirmJiraUpload = async () => {
    if (!modalJiraUrl || !modalProjectKey || !modalStoryId) {
      setMessage({ text: 'Please fill in all JIRA details', type: 'error' });
      return;
    }

    // Save to persistence
    setJiraUrl(modalJiraUrl);
    setJiraProjectKey(modalProjectKey);
    setStoryId(modalStoryId);

    setUploadLoading(true);
    setShowJiraModal(false);
    try {
      const res = await apiFetch('/api/upload-jira', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jiraUrl: modalJiraUrl,
          projectKey: modalProjectKey,
          storyId: modalStoryId,
          testCases
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setMessage({ text: `Successfully uploaded ${testCases.length} test cases to JIRA! Redirecting...`, type: 'success' });
        
        // Construct the full JIRA story URL and open in new tab
        const fullUrl = `${modalJiraUrl.replace(/\/$/, '')}/browse/${modalStoryId}`;
        window.open(fullUrl, '_blank');
      } else {
        setMessage({ text: data.error || 'Failed to upload to JIRA', type: 'error' });
      }
    } catch {
      setMessage({ text: 'Connection error while uploading to JIRA', type: 'error' });
    } finally {
      setUploadLoading(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 500);
    setMessage({ text: '', type: '' });

    if (activeMenu === 'cases' || activeMenu === 'plan') {
      setStoryId('');
      setInstructions('');
      setUploadedFile(null);
      setTestCases([]);
      setTestPlanContent('');
      setTestPlanTitle('');
      setExecutionResults({});
      setExecutionDetails({});
      setTestDataMap({});
      setFileNamesMap({});
      setAutomationTargetUrl('');
      setValidCredentials({ username: '', password: '' });
      if (selectedProject.toLowerCase() === primaryProject.toLowerCase()) {
        localStorage.removeItem('execution_results');
        localStorage.removeItem('playwright_execution_details');
      }
      localStorage.removeItem('playwright_test_data');
      localStorage.removeItem('automation_target_url');
      localStorage.removeItem('automation_valid_credentials');
      setActivePanel('file');
      setIsJiraAdoOpen(true);
      setIsUploadOpen(false);
      setIsInstructionsOpen(false);
      setJiraFetchStatus('idle');
      setJiraStoryPreview(null);
      setJiraFetchError('');
      apiFetch('/api/automation/clear-session', { method: 'POST' }).catch(() => {});
      setRefreshKey(k => k + 1);
      setMessage({ text: 'Screen refreshed.', type: 'info' });
      return;
    }

    if (activeMenu === 'execute') {
      const reset: Record<string, any> = {};
      testCases.forEach(tc => { reset[tc.id] = 'Not Started'; });
      setExecutionResults(reset);
      setExecutionDetails({});
      setTestCases(prev => prev.map(tc => ({ ...tc, actualResult: '' })));
      setTestDataMap({});
      setFileNamesMap({});
      setAutomationTargetUrl('');
      setValidCredentials({ username: '', password: '' });
      if (selectedProject.toLowerCase() === primaryProject.toLowerCase()) {
        localStorage.setItem('execution_results', JSON.stringify(reset));
        localStorage.removeItem('playwright_execution_details');
      }
      localStorage.removeItem('playwright_test_data');
      localStorage.removeItem('automation_target_url');
      localStorage.removeItem('automation_valid_credentials');
      apiFetch('/api/automation/clear-session', { method: 'POST' }).catch(() => {});
      setRefreshKey(k => k + 1);
      setMessage({ text: 'Execution screen reset — all statuses set to Not Started.', type: 'info' });
      return;
    }

    if (activeMenu === 'bugs') {
      setRefreshKey(k => k + 1);
      try {
        const res = await apiFetch('/api/secrets/status');
        if (res.ok) applyVaultStatus(await res.json());
      } catch {}
      setMessage({ text: 'Bug tracker screen refreshed.', type: 'info' });
      return;
    }

    if (activeMenu === 'knowledge') {
      setRefreshKey(k => k + 1);
      setMessage({ text: 'Knowledge Base reloaded from storage.', type: 'info' });
      return;
    }

    if (activeMenu === 'activity') {
      setRefreshKey(k => k + 1);
      setMessage({ text: 'Activity logs refreshed.', type: 'info' });
      return;
    }

    if (activeMenu === 'settings') {
      setGroqKey('');
      setCopilotKey('');
      setOpenaiKey('');
      setAnthropicKey('');
      setJiraToken('');
      setAdoPat('');
      setGroqStatus('idle');
      setCopilotStatus('idle');
      setCopilotErrorMsg('');
      setOpenaiStatus('idle');
      setAnthropicStatus('idle');
      setJiraStatus('idle');
      setJiraErrorMsg('');
      setAdoStatus('idle');
      setAdoErrorMsg('');
      try {
        const res = await apiFetch('/api/secrets/status');
        if (res.ok) applyVaultStatus(await res.json());
      } catch {}
      setRefreshKey(k => k + 1);
      setMessage({ text: 'Settings refreshed from secure backend vault.', type: 'info' });
    }
  };

  const handleDownload = () => {
    if (activeMenu === 'cases' && testCases.length > 0) {
      try {
        const headers = ['ID', 'Summary', 'Preconditions', 'Test Steps', 'Test Data', 'Expected Result', 'Actual Result', 'Type', 'Category'];
        const csvContent = [
          headers.join(','),
          ...testCases.map(tc => {
            const fields = extractTestDataFields(tc);
            const tcData = testDataMap[tc.id] || {};
            const testDataStr = fields.length === 0
              ? 'No input data required'
              : fields
                  .map(f => {
                    const val = tcData[f.key] ?? '';
                    return `${f.label}: ${val || (f.required ? '(empty)' : '(blank)')}`;
                  })
                  .join(' | ');
            return [
              `"${sanitizeSpreadsheetCell(tc.id || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.summary || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.preconditions || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.testSteps || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(testDataStr).replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.expectedResult || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.actualResult || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.testType || '').replace(/"/g, '""')}"`,
              `"${sanitizeSpreadsheetCell(tc.category || '').replace(/"/g, '""')}"`
            ].join(',');
          })
        ].join('\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `test_cases_${storyId || 'export'}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        setMessage({ text: 'Test cases downloaded successfully as CSV!', type: 'success' });
      } catch (e: any) {
        setMessage({ text: 'Failed to download CSV.', type: 'error' });
      }
    } else if (activeMenu === 'plan' && testPlanContent) {
      try {
        const blob = new Blob([testPlanContent], { type: 'text/markdown;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.setAttribute('href', url);
        link.setAttribute('download', `test_plan.md`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        setMessage({ text: 'Test plan downloaded successfully!', type: 'success' });
      } catch (e: any) {
        setMessage({ text: 'Failed to download Test Plan.', type: 'error' });
      }
    }
  };

  const handleLoginSuccess = (username: string, rememberMe: boolean) => {
    sessionStorage.setItem('app_auth_user', username);
    if (rememberMe) {
      localStorage.setItem('app_auth_user', username);
    } else {
      localStorage.removeItem('app_auth_user');
    }
    setLoggedInUser(username);
    setActiveMenu('dashboard');
    setMessage({ text: '', type: '' });

    const loggingInAsAdmin = username.trim().toLowerCase() === 'admin';
    const targetProject = loggingInAsAdmin
      ? (localStorage.getItem('selected_project') || '').trim() || primaryProject
      : getAssignedProjectForUser(username, primaryProject);
    switchProjectWorkspace(targetProject, false);
  };

  const handleLogout = () => {
    sessionStorage.removeItem('app_auth_user');
    localStorage.removeItem('app_auth_user');
    setLoggedInUser('');
    setMessage({ text: '', type: '' });
  };

  if (!loggedInUser) {
    return (
      <LoginScreen
        theme={theme}
        onToggleTheme={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-header">
          <TestTubes size={32} color="var(--primary)" strokeWidth={2.5} />
          <div className="sidebar-branding">
            <span className="brand-title">AI Powered</span>
            <span className="brand-subtitle">Test Orchestrator</span>
          </div>
        </div>
        <nav className="sidebar-menu">
          <button 
            className={`menu-item ${activeMenu === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveMenu('dashboard')}
          >
            <LayoutDashboard size={20} /> Dashboard
          </button>
          <button 
            className={`menu-item ${activeMenu === 'plan' ? 'active' : ''}`}
            onClick={() => setActiveMenu('plan')}
          >
            <FileText size={20} /> Create Test Plan
          </button>
          <button 
            className={`menu-item ${activeMenu === 'cases' ? 'active' : ''}`}
            onClick={() => setActiveMenu('cases')}
          >
            <ListChecks size={20} /> Create Test Cases
          </button>
          <button 
            className={`menu-item ${activeMenu === 'execute' ? 'active' : ''}`}
            onClick={() => setActiveMenu('execute')}
          >
            <PlayCircle size={20} /> Execute Test Cases
          </button>
          <button 
            className={`menu-item ${activeMenu === 'bugs' ? 'active' : ''}`}
            onClick={() => setActiveMenu('bugs')}
          >
            <Bug size={20} /> Create Bugs
          </button>
          <button 
            className={`menu-item ${activeMenu === 'knowledge' ? 'active' : ''}`}
            onClick={() => setActiveMenu('knowledge')}
          >
            <Database size={20} /> Knowledge Base (RAG)
          </button>
          <button 
            className={`menu-item ${activeMenu === 'activity' ? 'active' : ''}`}
            onClick={() => setActiveMenu('activity')}
          >
            <Activity size={20} /> Activity Logs
          </button>
        </nav>
        <div className="sidebar-footer">
          <button 
            className={`menu-item ${activeMenu === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveMenu('settings')}
          >
            <Settings size={20} /> Settings
          </button>
          <div className="sidebar-user-row">
            <div className="sidebar-user-info" title={`Signed in as ${displayUsername}`}>
              <span className="sidebar-user-avatar">{displayUsername.charAt(0)}</span>
              <span className="sidebar-user-name">{displayUsername}</span>
            </div>
            <button
              type="button"
              className="sidebar-logout-btn"
              onClick={handleLogout}
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main-content">
        {activeMenu !== 'dashboard' && (
          <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h1>
                {activeMenu === 'plan' ? 'Create Test Plan'
                 : activeMenu === 'settings' ? 'Settings'
                 : activeMenu === 'execute' ? 'Execute Test Cases'
                 : activeMenu === 'bugs' ? 'Create Bugs'
                 : activeMenu === 'knowledge' ? 'Knowledge Base (RAG)'
                 : activeMenu === 'activity' ? 'Activity Logs'
                 : 'Create Test Cases'}
              </h1>
              <p>
                {activeMenu === 'settings' ? 'Configure your AI provider, API keys, and connection preferences.'
                 : activeMenu === 'execute' ? 'Run and manage execution of your generated test cases.'
                 : activeMenu === 'bugs' ? 'Report and track software defects in Jira or Azure DevOps.'
                 : activeMenu === 'knowledge' ? 'Manage reference documents, company QA guidelines, and historical bugs to augment test generation.'
                 : activeMenu === 'activity' ? 'Track all generated Test Plans, Test Cases, and ADO/JIRA uploads across sessions.'
                 : activeMenu === 'plan' ? 'Leverage AI to automatically generate comprehensive test plans from Jira, ADO, or requirements.'
                 : 'Leverage AI to automatically generate comprehensive test scenarios from Jira, ADO, or requirements.'}
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
              <div className="page-project-pill" title={`Active Project: ${selectedProject}`}>
                <FolderKanban size={15} />
                <span>{selectedProject}</span>
              </div>
              <button 
                type="button"
                className="btn btn-secondary" 
                onClick={handleRefresh} 
                title="Refresh Screen"
                style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 16px' }}
              >
                <RefreshCw size={18} className={refreshing ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
            </div>
          </div>
        )}

        {message.text && (
          <div
            className={`alert-banner ${
              message.type === 'error'
                ? 'alert-error'
                : message.type === 'success'
                ? 'alert-success'
                : 'alert-info'
            }`}
          >
            <span>{message.text}</span>
            <button
              type="button"
              className="alert-dismiss"
              onClick={() => setMessage({ text: '', type: '' })}
              aria-label="Dismiss message"
              title="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {activeMenu === 'settings' ? (
          <div className="accordion">
            {/* Panel 0: Appearance (Theme Mode) */}
            <div className={`panel ${isAppearanceOpen ? 'expanded' : ''}`}>
              <div className="panel-header" onClick={() => setIsAppearanceOpen(!isAppearanceOpen)}>
                <div className="panel-title">
                  {theme === 'dark' ? <Moon className="panel-icon" /> : <Sun className="panel-icon" />}
                  Appearance (Display Mode)
                </div>
                <ChevronDown className="chevron" />
              </div>
              <div className="panel-body" style={{ maxHeight: isAppearanceOpen ? '600px' : '0' }}>
                <p style={{ color: 'var(--muted)', marginBottom: 16, fontSize: '0.92rem' }}>
                  Choose your preferred display theme. Your selection applies immediately across the entire application and is saved automatically.
                </p>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                  {[
                    {
                      id: 'light' as const,
                      label: 'Light Mode',
                      description: 'Bright, crisp interface for daytime work',
                      icon: <Sun size={18} />
                    },
                    {
                      id: 'dark' as const,
                      label: 'Dark Mode',
                      description: 'Low-glare dark interface for reduced eye strain',
                      icon: <Moon size={18} />
                    }
                  ].map(option => {
                    const isSelected = theme === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => {
                          setTheme(option.id);
                          setMessage({ text: `Switched to ${option.label}.`, type: 'info' });
                        }}
                        style={{
                          flex: '1 1 220px',
                          padding: '14px 18px',
                          borderRadius: 10,
                          border: `1.8px solid ${isSelected ? 'var(--primary)' : 'var(--border)'}`,
                          background: isSelected ? 'rgba(75, 108, 183, 0.14)' : 'var(--surface)',
                          color: isSelected ? 'var(--primary)' : 'var(--text)',
                          cursor: 'pointer',
                          transition: 'var(--transition)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          textAlign: 'left'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: '50%',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: isSelected ? 'rgba(75, 108, 183, 0.2)' : 'var(--chip-bg)',
                              color: isSelected ? 'var(--primary)' : 'var(--secondary)'
                            }}
                          >
                            {option.icon}
                          </span>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.95rem', color: isSelected ? 'var(--primary)' : 'var(--secondary)' }}>
                              {option.label}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 2 }}>
                              {option.description}
                            </div>
                          </div>
                        </div>
                        {isSelected && <CheckCircle2 size={18} color="var(--primary)" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Panel 1: API Configuration (AI Providers) */}
            <div className={`panel ${isProvidersOpen ? 'expanded' : ''}`}>
              <div className="panel-header" onClick={() => setIsProvidersOpen(!isProvidersOpen)}>
                <div className="panel-title">
                  <Cpu className="panel-icon" />
                  API Configuration (AI Providers)
                </div>
                <ChevronDown className="chevron" />
              </div>
              <div className="panel-body" style={{ maxHeight: isProvidersOpen ? '2000px' : '0' }}>
                <div style={{ marginBottom: 24 }}>
                  <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>🔌 Provider</label>
                  <div style={{ display: 'flex', gap: 12 }}>
                    {[
                      { id: 'groq', label: 'Groq (Cloud)' },
                      { id: 'copilot', label: 'Copilot (Cloud)' },
                      { id: 'openai', label: 'OpenAI (Cloud)' },
                      { id: 'anthropic', label: 'Anthropic (Cloud)' }
                    ].map(p => (
                      <button 
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setProvider(p.id as any);
                          localStorage.setItem('provider', p.id);
                        }}
                        style={{ 
                          flex: 1, 
                          padding: 12, 
                          borderRadius: 8, 
                          border: `1.5px solid ${provider === p.id ? 'var(--primary)' : 'var(--border)'}`, 
                          background: provider === p.id ? 'rgba(75, 108, 183, 0.08)' : 'transparent', 
                          color: provider === p.id ? 'var(--primary)' : 'var(--text)', 
                          fontWeight: 600, 
                          cursor: 'pointer',
                          transition: 'all 0.2s ease'
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {provider === 'copilot' && (
                  <>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>
                        🔗 Copilot Endpoint / Resource URL
                      </label>
                      <input 
                        type="text" 
                        placeholder="https://<resource>.openai.azure.com or https://models.inference.ai.azure.com" 
                        value={copilotEndpoint}
                        onChange={(e) => {
                          setCopilotEndpoint(e.target.value);
                          localStorage.setItem('copilot_endpoint', e.target.value);
                          setCopilotStatus('idle');
                        }}
                      />
                      <small style={{ color: 'var(--muted)', display: 'block', marginTop: 4 }}>
                        Supports Azure OpenAI endpoints or GitHub Copilot / Azure AI Models (<code style={{ background: 'var(--code-bg)', padding: '2px 4px', borderRadius: 4 }}>https://models.inference.ai.azure.com</code>).
                      </small>
                    </div>

                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>
                        🔑 Copilot API Key / Token {vaultStatus.copilotKeyConfigured && <span style={{ color: '#27ae60', fontSize: '0.8rem', fontWeight: 600 }}>• Saved in encrypted vault ({vaultStatus.copilotKeyHint})</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 12 }}>
                        <input 
                          type="password" 
                          placeholder={vaultStatus.copilotKeyConfigured ? 'Enter new key to replace saved key...' : 'Enter Azure OpenAI key or GitHub token...'} 
                          value={copilotKey}
                          onChange={(e) => {
                            setCopilotKey(e.target.value);
                            setCopilotStatus('idle');
                          }}
                        />
                        <button 
                          className="btn btn-primary"
                          onClick={handleTestCopilot}
                          disabled={(!copilotKey && !vaultStatus.copilotKeyConfigured) || copilotStatus === 'testing'}
                        >
                          {copilotStatus === 'testing' ? 'Testing...' : 'Test & Save'}
                        </button>
                      </div>
                      {copilotStatus === 'valid' && (
                        <p style={{ color: '#27ae60', marginTop: 8, fontSize: '0.9rem' }}>✓ Copilot connection successful & key saved securely!</p>
                      )}
                      {copilotStatus === 'invalid' && (
                        <p style={{ color: '#c0392b', marginTop: 8, fontSize: '0.9rem' }}>
                          ✗ {copilotErrorMsg || 'Connection failed. Check your endpoint, API key, and model name.'}
                        </p>
                      )}
                    </div>

                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>
                        🤖 Copilot Model / Deployment Name
                      </label>
                      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                        <select 
                          value={selectedCopilotModel}
                          onChange={(e) => {
                            setSelectedCopilotModel(e.target.value);
                            localStorage.setItem('copilot_model', e.target.value);
                          }}
                          style={{ flex: 1 }}
                        >
                          {COPILOT_MODELS.map(m => (
                            <option key={m} value={m}>{m} {m === 'gpt-4o' ? '(Recommended)' : ''}</option>
                          ))}
                        </select>
                        <input
                          type="text"
                          placeholder="Or custom deployment name..."
                          value={selectedCopilotModel}
                          onChange={(e) => {
                            setSelectedCopilotModel(e.target.value);
                            localStorage.setItem('copilot_model', e.target.value);
                          }}
                          style={{ flex: 1 }}
                        />
                      </div>
                      <small style={{ color: 'var(--muted)', display: 'block', marginTop: 4 }}>
                        Pick a standard model or enter your exact Azure deployment name.
                      </small>
                    </div>
                  </>
                )}

                {provider === 'groq' && (
                  <>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>
                        🔑 Groq API Key {vaultStatus.groqKeyConfigured && <span style={{ color: '#27ae60', fontSize: '0.8rem', fontWeight: 600 }}>• Saved in encrypted vault ({vaultStatus.groqKeyHint})</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 12 }}>
                        <input 
                          type="password" 
                          placeholder={vaultStatus.groqKeyConfigured ? 'Enter new key to replace saved key...' : 'gsk_...'} 
                          value={groqKey}
                          onChange={(e) => {
                            setGroqKey(e.target.value);
                            setGroqStatus('idle');
                          }}
                        />
                        <button 
                          className="btn btn-primary"
                          onClick={handleTestGroq}
                          disabled={(!groqKey && !vaultStatus.groqKeyConfigured) || groqStatus === 'testing'}
                        >
                          {groqStatus === 'testing' ? 'Testing...' : 'Test & Save'}
                        </button>
                      </div>
                      {groqStatus === 'valid' && <p style={{ color: '#27ae60', marginTop: 8, fontSize: '0.9rem' }}>✓ Connection successful & key saved securely!</p>}
                      {groqStatus === 'invalid' && <p style={{ color: '#c0392b', marginTop: 8, fontSize: '0.9rem' }}>✗ Invalid API key</p>}
                    </div>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>🤖 Groq Model</label>
                      <select 
                        value={selectedGroqModel}
                        onChange={(e) => setSelectedGroqModel(e.target.value)}
                      >
                        {GROQ_MODELS.map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {provider === 'openai' && (
                  <>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>
                        🔑 OpenAI API Key {vaultStatus.openaiKeyConfigured && <span style={{ color: '#27ae60', fontSize: '0.8rem', fontWeight: 600 }}>• Saved in encrypted vault ({vaultStatus.openaiKeyHint})</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 12 }}>
                        <input 
                          type="password" 
                          placeholder={vaultStatus.openaiKeyConfigured ? 'Enter new key to replace saved key...' : 'sk-...'} 
                          value={openaiKey}
                          onChange={(e) => {
                            setOpenaiKey(e.target.value);
                            setOpenaiStatus('idle');
                          }}
                        />
                        <button 
                          className="btn btn-primary"
                          onClick={handleTestOpenAI}
                          disabled={(!openaiKey && !vaultStatus.openaiKeyConfigured) || openaiStatus === 'testing'}
                        >
                          {openaiStatus === 'testing' ? 'Testing...' : 'Test & Save'}
                        </button>
                      </div>
                      {openaiStatus === 'valid' && <p style={{ color: '#27ae60', marginTop: 8, fontSize: '0.9rem' }}>✓ Connection successful & key saved securely!</p>}
                      {openaiStatus === 'invalid' && <p style={{ color: '#c0392b', marginTop: 8, fontSize: '0.9rem' }}>✗ Invalid API key</p>}
                    </div>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>🤖 OpenAI Model</label>
                      <select 
                        value={selectedOpenaiModel}
                        onChange={(e) => setSelectedOpenaiModel(e.target.value)}
                      >
                        {OPENAI_MODELS.map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {provider === 'anthropic' && (
                  <>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>
                        🔑 Anthropic API Key {vaultStatus.anthropicKeyConfigured && <span style={{ color: '#27ae60', fontSize: '0.8rem', fontWeight: 600 }}>• Saved in encrypted vault ({vaultStatus.anthropicKeyHint})</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 12 }}>
                        <input 
                          type="password" 
                          placeholder={vaultStatus.anthropicKeyConfigured ? 'Enter new key to replace saved key...' : 'sk-ant-...'} 
                          value={anthropicKey}
                          onChange={(e) => {
                            setAnthropicKey(e.target.value);
                            setAnthropicStatus('idle');
                          }}
                        />
                        <button 
                          className="btn btn-primary"
                          onClick={handleTestAnthropic}
                          disabled={(!anthropicKey && !vaultStatus.anthropicKeyConfigured) || anthropicStatus === 'testing'}
                        >
                          {anthropicStatus === 'testing' ? 'Testing...' : 'Test & Save'}
                        </button>
                      </div>
                      {anthropicStatus === 'valid' && <p style={{ color: '#27ae60', marginTop: 8, fontSize: '0.9rem' }}>✓ Connection successful & key saved securely!</p>}
                      {anthropicStatus === 'invalid' && <p style={{ color: '#c0392b', marginTop: 8, fontSize: '0.9rem' }}>✗ Invalid API key</p>}
                    </div>
                    <div style={{ marginBottom: 24 }}>
                      <label style={{ display: 'block', marginBottom: 8, fontWeight: 500, color: 'var(--secondary)' }}>🤖 Anthropic Model</label>
                      <select 
                        value={selectedAnthropicModel}
                        onChange={(e) => setSelectedAnthropicModel(e.target.value)}
                      >
                        {ANTHROPIC_MODELS.map(m => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Panel 2: Work Tracking Integrations */}
            <div className={`panel ${isWorkTrackingOpen ? 'expanded' : ''}`}>
              <div className="panel-header" onClick={() => setIsWorkTrackingOpen(!isWorkTrackingOpen)}>
                <div className="panel-title">
                  <GitBranch className="panel-icon" />
                  Work Tracking Integrations (Jira & Azure DevOps)
                </div>
                <ChevronDown className="chevron" />
              </div>
              <div className="panel-body" style={{ maxHeight: isWorkTrackingOpen ? '2000px' : '0' }}>
                <p style={{ color: 'var(--muted)', marginBottom: 20, fontSize: '0.95rem' }}>
                  Configure your Jira and Azure DevOps (ADO) connections so you can fetch requirements, upload test cases, and log bugs directly to either tool.
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
                  {/* Jira Settings Card */}
                  <div style={{ padding: 20, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)' }}>
                    <h3 style={{ marginBottom: 16, color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      🎯 Atlassian Jira
                    </h3>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>Jira Base URL</label>
                      <input
                        type="text"
                        placeholder="https://your-domain.atlassian.net"
                        value={jiraUrl}
                        onChange={(e) => {
                          let val = e.target.value.trim();
                          try {
                            if (val.includes('.atlassian.net')) {
                              const match = val.match(/https?:\/\/[^\/]+\.atlassian\.net/i);
                              if (match) val = match[0];
                            }
                            const projectMatch = e.target.value.match(/\/projects\/([A-Za-z0-9_-]+)/i);
                            if (projectMatch && (!jiraProjectKey || jiraProjectKey === 'PROJ')) {
                              setJiraProjectKey(projectMatch[1].toUpperCase());
                              localStorage.setItem('jira_project_key', projectMatch[1].toUpperCase());
                            }
                          } catch {}
                          setJiraUrl(val);
                          localStorage.setItem('jira_url', val);
                          setJiraStatus('idle');
                        }}
                      />
                      <p style={{ color: 'var(--muted)', fontSize: '0.8rem', marginTop: 4, marginBottom: 0 }}>
                        Domain only, e.g. https://your-domain.atlassian.net (without /jira/software/...)
                      </p>
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>Default Project Key</label>
                      <input
                        type="text"
                        placeholder="e.g. PROJ"
                        value={jiraProjectKey}
                        onChange={(e) => {
                          setJiraProjectKey(e.target.value.toUpperCase());
                          localStorage.setItem('jira_project_key', e.target.value.toUpperCase());
                          setJiraStatus('idle');
                        }}
                      />
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>Jira Email / Username</label>
                      <input
                        type="text"
                        placeholder="e.g. aitestorch@your-domain.com"
                        value={jiraUsername}
                        onChange={(e) => {
                          setJiraUsername(e.target.value);
                          localStorage.setItem('jira_username', e.target.value);
                          setJiraStatus('idle');
                        }}
                      />
                      <p style={{ color: 'var(--muted)', fontSize: '0.8rem', marginTop: 4, marginBottom: 0 }}>
                        Enter the login email or account username associated with your Atlassian Jira instance.
                      </p>
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>
                        API Token {vaultStatus.jiraTokenConfigured && <span style={{ color: '#27ae60', fontSize: '0.78rem', fontWeight: 600 }}>• Saved in encrypted vault ({vaultStatus.jiraTokenHint})</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <input
                          type="password"
                          placeholder={vaultStatus.jiraTokenConfigured ? 'Enter new token to replace saved token...' : 'Atlassian API Token'}
                          value={jiraToken}
                          onChange={(e) => {
                            setJiraToken(e.target.value);
                            setJiraStatus('idle');
                          }}
                        />
                        <button
                          className="btn btn-primary"
                          onClick={async () => {
                            if (!jiraUrl || !jiraUsername || (!jiraToken && !vaultStatus.jiraTokenConfigured)) return;
                            setJiraStatus('testing');
                            setJiraErrorMsg('');
                            try {
                              const res = await apiFetch('/api/test-jira', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ url: jiraUrl, username: jiraUsername, token: jiraToken || undefined })
                              });
                              const data = await res.json();
                              if (res.ok && data.success) {
                                setJiraStatus('valid');
                                setJiraErrorMsg(data.message || 'Jira connection successful!');
                                await persistToVault({
                                  jiraUrl,
                                  jiraProjectKey,
                                  jiraUsername,
                                  ...(jiraToken ? { jiraToken } : {})
                                });
                                if (jiraToken) setJiraToken('');
                              } else {
                                setJiraStatus('invalid');
                                setJiraErrorMsg(data.message || 'Connection failed');
                              }
                            } catch (err: any) {
                              setJiraStatus('invalid');
                              setJiraErrorMsg(err?.message || 'Connection failed');
                            }
                          }}
                          disabled={!jiraUrl || !jiraUsername || (!jiraToken && !vaultStatus.jiraTokenConfigured) || jiraStatus === 'testing'}
                        >
                          {jiraStatus === 'testing' ? 'Testing...' : 'Test & Save'}
                        </button>
                      </div>
                      {jiraStatus === 'valid' && <p style={{ color: '#27ae60', marginTop: 6, fontSize: '0.85rem' }}>✓ {jiraErrorMsg || 'Jira connection successful!'}</p>}
                      {jiraStatus === 'invalid' && <p style={{ color: '#c0392b', marginTop: 6, fontSize: '0.85rem' }}>✗ {jiraErrorMsg || 'Connection failed. Check URL, Email, and API Token.'}</p>}
                    </div>
                  </div>

                  {/* Azure DevOps Settings Card */}
                  <div style={{ padding: 20, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface)' }}>
                    <h3 style={{ marginBottom: 16, color: 'var(--secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      🔷 Azure DevOps (ADO)
                    </h3>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>ADO Organization URL</label>
                      <input
                        type="text"
                        placeholder="https://dev.azure.com/your-org"
                        value={adoOrgUrl}
                        onChange={(e) => {
                          setAdoOrgUrl(e.target.value);
                          localStorage.setItem('ado_org_url', e.target.value);
                          setAdoStatus('idle');
                        }}
                      />
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>ADO Project Name</label>
                      <input
                        type="text"
                        placeholder="e.g. MyProject"
                        value={adoProject}
                        onChange={(e) => {
                          setAdoProject(e.target.value);
                          localStorage.setItem('ado_project', e.target.value);
                          setAdoStatus('idle');
                        }}
                      />
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      <label style={{ display: 'block', marginBottom: 6, fontWeight: 500, fontSize: '0.9rem' }}>
                        Personal Access Token (PAT) {vaultStatus.adoPatConfigured && <span style={{ color: '#27ae60', fontSize: '0.78rem', fontWeight: 600 }}>• Saved in encrypted vault ({vaultStatus.adoPatHint})</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 10 }}>
                        <input
                          type="password"
                          placeholder={vaultStatus.adoPatConfigured ? 'Enter new PAT to replace saved PAT...' : 'ADO PAT with Work Item read/write'}
                          value={adoPat}
                          onChange={(e) => {
                            setAdoPat(e.target.value);
                            setAdoStatus('idle');
                          }}
                        />
                        <button
                          className="btn btn-primary"
                          onClick={async () => {
                            if (!adoOrgUrl || (!adoPat && !vaultStatus.adoPatConfigured)) return;
                            setAdoStatus('testing');
                            setAdoErrorMsg('');
                            try {
                              const res = await apiFetch('/api/test-ado', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ orgUrl: adoOrgUrl, project: adoProject, pat: adoPat || undefined })
                              });
                              const data = await res.json();
                              if (res.ok && data.success) {
                                setAdoStatus('valid');
                                await persistToVault({
                                  adoOrgUrl,
                                  adoProject,
                                  ...(adoPat ? { adoPat } : {})
                                });
                                if (adoPat) setAdoPat('');
                              } else {
                                setAdoStatus('invalid');
                                setAdoErrorMsg(data.message || 'Connection failed');
                              }
                            } catch (err: any) {
                              setAdoStatus('invalid');
                              setAdoErrorMsg(err?.message || 'Connection failed');
                            }
                          }}
                          disabled={!adoOrgUrl || (!adoPat && !vaultStatus.adoPatConfigured) || adoStatus === 'testing'}
                        >
                          {adoStatus === 'testing' ? 'Testing...' : 'Test & Save'}
                        </button>
                      </div>
                      {adoStatus === 'valid' && <p style={{ color: '#27ae60', marginTop: 6, fontSize: '0.85rem' }}>✓ ADO connection successful!</p>}
                      {adoStatus === 'invalid' && <p style={{ color: '#c0392b', marginTop: 6, fontSize: '0.85rem' }}>✗ {adoErrorMsg || 'Connection failed. Check Org URL, Project, and PAT.'}</p>}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : activeMenu === 'dashboard' ? (
          <div className="dashboard-container">
            <div className="hero-section">
              <div className="hero-welcome-left">
                <h1>Welcome <span>{displayUsername}!</span></h1>
              </div>

              {isAdminUser ? (
                <div className="hero-project-control">
                  <label htmlFor="dashboard-project-select" className="hero-project-label">
                    <FolderKanban size={16} />
                    <span>Select Project</span>
                  </label>
                  <select
                    id="dashboard-project-select"
                    className="hero-project-select"
                    value={selectedProject}
                    onChange={(e) => switchProjectWorkspace(e.target.value, true)}
                  >
                    {availableProjects.map(proj => (
                      <option key={proj} value={proj}>
                        {proj}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="hero-project-readonly" title={`Assigned Project: ${selectedProject}`}>
                  <FolderKanban size={18} />
                  <span className="hero-project-name">{selectedProject}</span>
                </div>
              )}
            </div>

            {/* Test Cases Execution Status Matrix & Chart (Moved Above) */}
            <div className="history-card">
              {(() => {
                const statusValues: string[] =
                  testCases.length > 0
                    ? testCases.map(tc => executionResults[tc.id] || 'Not Started')
                    : Object.values(executionResults).map(v => String(v || 'Not Started'));

                const statusMetrics = [
                  {
                    key: 'Pass',
                    label: 'Pass',
                    color: '#22c55e',
                    bg: 'rgba(34, 197, 94, 0.14)',
                    count: statusValues.filter(s => s === 'Pass').length,
                    icon: <CheckCircle2 size={22} color="#22c55e" />
                  },
                  {
                    key: 'Fail',
                    label: 'Fail',
                    color: '#ef4444',
                    bg: 'rgba(239, 68, 68, 0.14)',
                    count: statusValues.filter(s => s === 'Fail').length,
                    icon: <XCircle size={22} color="#ef4444" />
                  },
                  {
                    key: 'In Progress',
                    label: 'In Progress',
                    color: '#3b82f6',
                    bg: 'rgba(59, 130, 246, 0.14)',
                    count: statusValues.filter(s => s === 'In Progress').length,
                    icon: <Loader2 size={22} color="#3b82f6" />
                  },
                  {
                    key: 'Blocked',
                    label: 'Blocked',
                    color: '#f59e0b',
                    bg: 'rgba(245, 158, 11, 0.14)',
                    count: statusValues.filter(s => s === 'Blocked').length,
                    icon: <AlertCircle size={22} color="#f59e0b" />
                  },
                  {
                    key: 'Not Applicable',
                    label: 'Not Applicable',
                    color: '#94a3b8',
                    bg: 'rgba(148, 163, 184, 0.16)',
                    count: statusValues.filter(s => s === 'Not Applicable').length,
                    icon: <MinusCircle size={22} color="#94a3b8" />
                  }
                ];

                const notStartedCount = statusValues.filter(s => s === 'Not Started').length;
                const trackedTotal = statusMetrics.reduce((acc, m) => acc + m.count, 0);
                const grandTotal = statusValues.length;
                const passRate = trackedTotal > 0 ? Math.round((statusMetrics[0].count / trackedTotal) * 100) : 0;

                // SVG Donut Chart geometry
                const radius = 72;
                const circumference = 2 * Math.PI * radius;
                let cumulativeOffset = 0;

                return (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 14,
                        marginBottom: 22
                      }}
                    >
                      <div>
                        <h3 style={{ color: 'var(--secondary)', fontWeight: 700, margin: 0, fontSize: '1.35rem' }}>
                          Test Cases Execution Summary
                        </h3>
                        <p style={{ margin: '5px 0 0 0', fontSize: '0.96rem', color: 'var(--muted)' }}>
                          Live distribution of Pass, Fail, In Progress, Blocked, and Not Applicable test cases
                          {notStartedCount > 0 ? ` (${notStartedCount} Not Started)` : ''}.
                        </p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <span
                          style={{
                            padding: '6px 14px',
                            borderRadius: 18,
                            fontSize: '0.92rem',
                            fontWeight: 700,
                            background: 'rgba(34, 197, 94, 0.14)',
                            color: '#22c55e'
                          }}
                        >
                          {passRate}% Pass Rate
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setActiveMenu('execute')}
                          disabled={testCases.length === 0}
                          title={testCases.length === 0 ? 'No test cases available to execute' : 'Open Execute Test Cases'}
                          style={{ padding: '8px 16px', fontSize: '0.9rem' }}
                        >
                          Open Execution <ArrowRight size={16} />
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(200px, 230px) 1fr',
                        gap: 28,
                        alignItems: 'stretch'
                      }}
                    >
                      {/* Donut Chart */}
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                        <div style={{ position: 'relative', width: 188, height: 188 }}>
                          <svg width="188" height="188" viewBox="0 0 188 188" style={{ transform: 'rotate(-90deg)' }}>
                            <circle
                              cx="94"
                              cy="94"
                              r={radius}
                              fill="transparent"
                              stroke="var(--chip-bg)"
                              strokeWidth="22"
                            />
                            {trackedTotal > 0 &&
                              statusMetrics.map(m => {
                                if (m.count === 0) return null;
                                const segLen = (m.count / trackedTotal) * circumference;
                                const dashArray = `${segLen} ${circumference - segLen}`;
                                const dashOffset = -cumulativeOffset;
                                cumulativeOffset += segLen;
                                return (
                                  <circle
                                    key={m.key}
                                    cx="94"
                                    cy="94"
                                    r={radius}
                                    fill="transparent"
                                    stroke={m.color}
                                    strokeWidth="22"
                                    strokeDasharray={dashArray}
                                    strokeDashoffset={dashOffset}
                                    style={{ transition: 'stroke-dasharray 0.5s ease' }}
                                  >
                                    <title>{`${m.label}: ${m.count} (${Math.round((m.count / trackedTotal) * 100)}%)`}</title>
                                  </circle>
                                );
                              })}
                          </svg>
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              textAlign: 'center',
                              pointerEvents: 'none'
                            }}
                          >
                            <span style={{ fontSize: '2.35rem', fontWeight: 800, color: 'var(--secondary)', lineHeight: 1.05 }}>
                              {trackedTotal}
                            </span>
                            <span style={{ fontSize: '0.88rem', color: 'var(--muted)', fontWeight: 600, marginTop: 4 }}>
                              {grandTotal > trackedTotal ? `of ${grandTotal} Cases` : 'Executed Cases'}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 5-Status Summary Cards stretched to full donut height */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))',
                          gap: 14,
                          height: '100%'
                        }}
                      >
                        {statusMetrics.map(m => {
                          const pct = grandTotal > 0 ? Math.round((m.count / grandTotal) * 100) : 0;
                          return (
                            <div
                              key={m.key}
                              style={{
                                padding: '20px 18px',
                                minHeight: 188,
                                borderRadius: 12,
                                border: '1px solid var(--border-subtle)',
                                borderTop: `4px solid ${m.color}`,
                                background: 'var(--surface-subtle)',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: 'space-between',
                                gap: 14
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span style={{ fontSize: '1.02rem', fontWeight: 700, color: 'var(--secondary)' }}>
                                  {m.label}
                                </span>
                                <span
                                  style={{
                                    width: 36,
                                    height: 36,
                                    borderRadius: 10,
                                    background: m.bg,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0
                                  }}
                                >
                                  {m.icon}
                                </span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                                <span style={{ fontSize: '2.3rem', fontWeight: 800, color: 'var(--secondary)', lineHeight: 1.05 }}>
                                  {m.count}
                                </span>
                                <span style={{ fontSize: '1.05rem', fontWeight: 700, color: m.color }}>
                                  {pct}%
                                </span>
                              </div>
                              <div style={{ width: '100%', height: 8, borderRadius: 4, background: 'var(--chip-bg)', overflow: 'hidden' }}>
                                <div
                                  style={{
                                    width: `${pct}%`,
                                    height: '100%',
                                    background: m.color,
                                    transition: 'width 0.4s ease'
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Monthly Graphs (Moved Below & Enhanced) */}
            <div className="dashboard-grid">
              {/* Test Plan Chart */}
              {(() => {
                const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                const data = months.map((m, i) => ({
                  month: m,
                  value: history.filter(h => h.type === 'plan' && new Date(h.timestamp).getMonth() === i && new Date(h.timestamp).getFullYear() === 2026).length
                }));
                const total = data.reduce((acc, d) => acc + d.value, 0);
                const rawMax = Math.max(...data.map(d => d.value), 0);
                const max = rawMax <= 4 ? 4 : Math.ceil(rawMax / 2) * 2;
                const ticks = [max, Math.round(max * 0.66), Math.round(max * 0.33), 0];

                return (
                  <div className="chart-card">
                    <div className="chart-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div>
                        <h3 style={{ fontSize: '1.15rem', margin: 0 }}>Test Plans Created (2026)</h3>
                        <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Monthly generation trend</span>
                      </div>
                      <span
                        style={{
                          padding: '5px 12px',
                          borderRadius: 16,
                          fontSize: '0.82rem',
                          fontWeight: 700,
                          background: 'rgba(142, 68, 173, 0.14)',
                          color: 'var(--accent)'
                        }}
                      >
                        Total: {total}
                      </span>
                    </div>
                    <div className="chart-canvas-v2">
                      <div className="chart-gridlines">
                        {ticks.map((t, i) => (
                          <div key={i} className="chart-gridline-row">
                            <span className="chart-y-tick">{t}</span>
                            <span className="chart-gridline" />
                          </div>
                        ))}
                      </div>
                      <div className="chart-bars-v2">
                        {data.map(d => {
                          const pct = d.value > 0 ? Math.max((d.value / max) * 100, 6) : 0;
                          return (
                            <div key={d.month} className="chart-col-v2" title={`${d.month} 2026: ${d.value} Test Plan${d.value === 1 ? '' : 's'}`}>
                              <div className="chart-track-v2">
                                {d.value > 0 && <span className="chart-val-v2">{d.value}</span>}
                                <div className="chart-fill-v2 fill-plan" style={{ height: `${pct}%` }} />
                              </div>
                              <span className="chart-month-v2">{d.month}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="chart-footer">2026</div>
                  </div>
                );
              })()}

              {/* Test Case Chart */}
              {(() => {
                const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                const data = months.map((m, i) => ({
                  month: m,
                  value: history
                    .filter(h => h.type === 'cases' && new Date(h.timestamp).getMonth() === i && new Date(h.timestamp).getFullYear() === 2026)
                    .reduce((acc, h) => acc + h.count, 0)
                }));
                const total = data.reduce((acc, d) => acc + d.value, 0);
                const rawMax = Math.max(...data.map(d => d.value), 0);
                const max = rawMax <= 20 ? 20 : Math.ceil(rawMax / 10) * 10;
                const ticks = [max, Math.round(max * 0.66), Math.round(max * 0.33), 0];

                return (
                  <div className="chart-card">
                    <div className="chart-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div>
                        <h3 style={{ fontSize: '1.15rem', margin: 0 }}>Test Cases Created (2026)</h3>
                        <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>Monthly generation trend</span>
                      </div>
                      <span
                        style={{
                          padding: '5px 12px',
                          borderRadius: 16,
                          fontSize: '0.82rem',
                          fontWeight: 700,
                          background: 'rgba(59, 130, 246, 0.14)',
                          color: 'var(--primary)'
                        }}
                      >
                        Total: {total}
                      </span>
                    </div>
                    <div className="chart-canvas-v2">
                      <div className="chart-gridlines">
                        {ticks.map((t, i) => (
                          <div key={i} className="chart-gridline-row">
                            <span className="chart-y-tick">{t}</span>
                            <span className="chart-gridline" />
                          </div>
                        ))}
                      </div>
                      <div className="chart-bars-v2">
                        {data.map(d => {
                          const pct = d.value > 0 ? Math.max((d.value / max) * 100, 6) : 0;
                          return (
                            <div key={d.month} className="chart-col-v2" title={`${d.month} 2026: ${d.value} Test Case${d.value === 1 ? '' : 's'}`}>
                              <div className="chart-track-v2">
                                {d.value > 0 && <span className="chart-val-v2">{d.value}</span>}
                                <div className="chart-fill-v2 fill-case" style={{ height: `${pct}%` }} />
                              </div>
                              <span className="chart-month-v2">{d.month}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="chart-footer">2026</div>
                  </div>
                );
              })()}
            </div>
          </div>
        ) : activeMenu === 'execute' ? (
          <ExecutionPanel 
            key={`exec-${refreshKey}`}
            testCases={testCases} 
            results={executionResults}
            executionDetails={executionDetails}
            onSaveExecutionDetail={handleSaveExecutionDetail}
            onClearExecutionDetails={handleClearExecutionDetails}
            onStatusChange={(id, status) => setExecutionResults(prev => ({ ...prev, [id]: status }))}
            onUpdateTestCase={handleUpdateTestCase}
            onResetAll={() => {
              const reset: Record<string, any> = {};
              testCases.forEach(tc => { reset[tc.id] = 'Not Started'; });
              setExecutionResults(reset);
              handleClearExecutionDetails();
              setTestCases(prev => prev.map(tc => ({ ...tc, actualResult: '' })));
              localStorage.setItem('execution_results', JSON.stringify(reset));
            }}
            targetUrl={automationTargetUrl}
            onTargetUrlChange={setAutomationTargetUrl}
            validCredentials={validCredentials}
            onValidCredentialsChange={setValidCredentials}
            testDataMap={testDataMap}
            onTestDataChange={handleTestDataChange}
            fileNamesMap={fileNamesMap}
            onFileUpload={handleAutomationFileUpload}
            uploadingKey={uploadingKey}
            onGoToCreateCases={() => setActiveMenu('cases')}
          />
        ) : activeMenu === 'bugs' ? (
          <BugPanel 
            key={`bugs-${refreshKey}`}
            failedCases={testCases.filter(tc => executionResults[tc.id] === 'Fail')}
            jiraUrl={jiraUrl}
            projectKey={jiraProjectKey}
            onJiraUrlChange={setJiraUrl}
            onProjectKeyChange={setJiraProjectKey}
            jiraUsername={jiraUsername}
            jiraToken={jiraToken}
            jiraTokenConfigured={vaultStatus.jiraTokenConfigured}
            adoOrgUrl={adoOrgUrl}
            adoProject={selectedProject || adoProject}
            adoPat={adoPat}
            adoPatConfigured={vaultStatus.adoPatConfigured}
          />
        ) : activeMenu === 'knowledge' ? (
          <KnowledgeBasePanel 
            key={`kb-${refreshKey}`}
            adoOrgUrl={adoOrgUrl}
            adoProject={selectedProject || adoProject}
            adoPat={adoPat}
          />
        ) : activeMenu === 'activity' ? (
          <ActivityLogsPanel
            key={`activity-${refreshKey}`}
            logs={history}
            onClearLogs={() => {
              setHistory([]);
              if (selectedProject.toLowerCase() === primaryProject.toLowerCase()) {
                localStorage.removeItem('generation_history');
              }
              setMessage({ text: `Activity logs cleared for ${selectedProject}.`, type: 'info' });
            }}
          />
        ) : (
          <>
            <div className="accordion">
              {/* Section 1: Enter JIRA/ADO URL */}
              <div className={`panel ${isJiraAdoOpen ? 'expanded' : ''}`}>
                  <div className="panel-header" onClick={() => setIsJiraAdoOpen(prev => !prev)}>
                    <div className="panel-title">
                      <Link2 className="panel-icon" />
                      Enter JIRA/ADO URL
                    </div>
                    <ChevronDown className="chevron" />
                  </div>
                  <div className="panel-body" style={{ maxHeight: isJiraAdoOpen ? '1600px' : '0' }}>
                    <BoardUrlImporter
                      key={`board-${activeMenu}-${refreshKey}`}
                      mode={activeMenu === 'plan' ? 'plan' : 'cases'}
                      adoOrgUrl={adoOrgUrl}
                      adoProject={selectedProject || adoProject}
                      adoPat={adoPat}
                      jiraUrl={jiraUrl}
                      jiraUsername={jiraUsername}
                      jiraToken={jiraToken}
                      provider={provider}
                      model={getActiveLlmConfig().model}
                      apiKey={getActiveLlmConfig().apiKey}
                      apiKeyConfigured={getActiveLlmConfig().configured}
                      endpoint={getActiveLlmConfig().endpoint}
                      onBatchComplete={handleBoardBatchComplete}
                      onPlanGenerated={handleFilePlanGenerated}
                      onStatusMessage={(msg) => setMessage(msg)}
                    />
                  </div>
                </div>

                {/* Section 2: Upload File */}
                <div className={`panel ${isUploadOpen ? 'expanded' : ''}`}>
                  <div className="panel-header" onClick={() => setIsUploadOpen(prev => !prev)}>
                    <div className="panel-title">
                      <UploadCloud className="panel-icon" />
                      Upload File
                    </div>
                    <ChevronDown className="chevron" />
                  </div>
                  <div className="panel-body" style={{ maxHeight: isUploadOpen ? '1600px' : '0' }}>
                    <MultiFileImporter
                      key={`files-${activeMenu}-${refreshKey}`}
                      mode={activeMenu === 'plan' ? 'plan' : 'cases'}
                      provider={provider}
                      model={getActiveLlmConfig().model}
                      apiKey={getActiveLlmConfig().apiKey}
                      apiKeyConfigured={getActiveLlmConfig().configured}
                      endpoint={getActiveLlmConfig().endpoint}
                      onCasesGenerated={handleBoardBatchComplete}
                      onPlanGenerated={handleFilePlanGenerated}
                      onStatusMessage={(msg) => setMessage(msg)}
                    />
                  </div>
                </div>

              {/* Section 3: Enter Instructions */}
              <div className={`panel ${isInstructionsOpen ? 'expanded' : ''}`}>
                <div className="panel-header" onClick={() => setIsInstructionsOpen(prev => !prev)}>
                  <div className="panel-title">
                    <FileText className="panel-icon" />
                    Enter Instructions
                  </div>
                  <ChevronDown className="chevron" />
                </div>
                <div className="panel-body">
                  <div className="form-group">
                    <label className="form-label">
                      {activeMenu === 'plan' ? 'Test Plan Requirements' : 'Test Case Requirements'}
                    </label>
                    <textarea
                      placeholder={
                        activeMenu === 'plan'
                          ? 'Describe the feature, release, or scope you want to generate a test plan for...'
                          : 'Describe the feature or specific scenarios you want to generate test cases for...'
                      }
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                    />
                  </div>
                  <div style={{ marginTop: 16, textAlign: 'right' }}>
                    <button
                      className="btn btn-primary"
                      onClick={() => handleGenerate('instructions')}
                      disabled={loading || !instructions.trim()}
                    >
                      {loading ? <div className="spinner" /> : <><Play size={18} /> Generate</>}
                    </button>
                  </div>
                </div>
              </div>
            </div>

        {/* Results */}
        {((activeMenu === 'plan' && Boolean(testPlanContent)) || (activeMenu === 'cases' && testCases.length > 0)) && (
          <div className="results-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <h2 style={{ fontSize: '1.25rem', color: 'var(--secondary)' }}>Generated {activeMenu === 'plan' ? 'Test Plan' : `Test Cases (${testCases.length})`}</h2>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                {activeMenu === 'cases' && testCases.length > 0 && (
                  <button
                    className="btn btn-secondary"
                    onClick={() => setActiveMenu('execute')}
                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    Proceed to Execute <ArrowRight size={16} />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowUploadModal(true)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <CloudUpload size={18} /> Upload to ADO/JIRA
                </button>
                <button 
                  className="btn btn-primary" 
                  onClick={handleDownload}
                >
                  <Download size={18} /> Download
                </button>
              </div>
            </div>
            {activeMenu === 'plan' && testPlanContent ? (
              <div style={{ marginTop: 16, padding: '24px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', color: 'var(--text)', lineHeight: 1.6, textAlign: 'left' }} className="markdown-body">
                <ReactMarkdown>{testPlanContent}</ReactMarkdown>
              </div>
            ) : (
              <>
                {/* Test Environment & Remembered Valid Credentials Bar */}
                <div style={{
                  marginTop: 16,
                  marginBottom: 20,
                  padding: '14px 18px',
                  borderRadius: 10,
                  border: '1px solid var(--border)',
                  background: 'rgba(75, 108, 183, 0.05)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.92rem', color: 'var(--secondary)' }}>
                      <KeyRound size={16} color="var(--primary)" />
                      Test Environment &amp; Valid Credentials
                      <span style={{ fontWeight: 400, fontSize: '0.78rem', color: 'var(--muted)' }}>
                        (Auto-remembered and passed to Execute Test Cases)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => applyValidCredentialsToCases(validCredentials)}
                      disabled={!validCredentials.username && !validCredentials.password}
                      style={{ fontSize: '0.78rem', padding: '5px 10px' }}
                      title="Fill valid username & password into positive login test cases below"
                    >
                      Apply to Login Test Cases
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
                    <div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 4 }}>
                        <Globe size={13} color="var(--primary)" /> Target App URL
                      </label>
                      <input
                        type="text"
                        placeholder="https://your-app-url.com"
                        value={automationTargetUrl}
                        onChange={(e) => setAutomationTargetUrl(e.target.value)}
                        style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 4 }}>
                        Valid Username / Email
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. error_user"
                        value={validCredentials.username}
                        onChange={(e) => setValidCredentials(prev => ({ ...prev, username: e.target.value }))}
                        style={{ padding: '7px 10px', fontSize: '0.84rem' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: 4 }}>
                        Valid Password
                      </label>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <input
                          type={showValidPassword ? 'text' : 'password'}
                          placeholder="e.g. secret_sauce"
                          value={validCredentials.password}
                          onChange={(e) => setValidCredentials(prev => ({ ...prev, password: e.target.value }))}
                          style={{ padding: '7px 30px 7px 10px', fontSize: '0.84rem', width: '100%' }}
                        />
                        <button
                          type="button"
                          onClick={() => setShowValidPassword(prev => !prev)}
                          style={{ position: 'absolute', right: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)', display: 'flex', alignItems: 'center', padding: 2 }}
                          title={showValidPassword ? 'Hide password' : 'Show password'}
                        >
                          {showValidPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="table-wrapper">
                  <TestCaseTable
                    testCases={testCases}
                    testDataMap={testDataMap}
                    onTestDataChange={handleTestDataChange}
                    fileNamesMap={fileNamesMap}
                    onFileUpload={handleAutomationFileUpload}
                    uploadingKey={uploadingKey}
                  />
                </div>
              </>
            )}
          </div>
        )}
          </>
        )}
      </main>

      {/* Review, Edit & Upload to ADO / JIRA Modal */}
      <UploadToTrackerModal
        isOpen={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        testPlanTitle={testPlanTitle}
        testPlanContent={testPlanContent}
        testCases={testCases}
        onSaveTestPlan={(title, content) => {
          setTestPlanTitle(title);
          setTestPlanContent(content);
        }}
        onDeleteTestPlan={() => {
          setTestPlanTitle('');
          setTestPlanContent('');
        }}
        onUpdateTestCase={handleUpdateTestCase}
        onDeleteTestCase={handleDeleteTestCase}
        adoOrgUrl={adoOrgUrl}
        adoProject={selectedProject || adoProject}
        adoPatConfigured={vaultStatus.adoPatConfigured}
        adoPat={adoPat}
        jiraUrl={jiraUrl}
        jiraProjectKey={jiraProjectKey}
        jiraUsername={jiraUsername}
        jiraTokenConfigured={vaultStatus.jiraTokenConfigured}
        jiraToken={jiraToken}
        onGoToSettings={() => setActiveMenu('settings')}
        onUploadSuccess={(summary, uploadedCount) => {
          setMessage({ text: summary, type: 'success' });
          setHistory(prev => [
            {
              type: 'upload',
              title: summary,
              count: uploadedCount || 1,
              timestamp: new Date().toISOString()
            },
            ...prev
          ]);
        }}
      />

      {/* Jira Upload Modal */}
      {showJiraModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          background: 'rgba(0,0,0,0.6)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 2000,
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <div style={{
            background: 'var(--card-bg)',
            border: '1px solid var(--border)',
            borderRadius: '20px',
            width: '450px',
            padding: '32px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
            position: 'relative',
            animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
          }}>
            <h3 style={{ fontSize: '1.5rem', marginBottom: '8px', color: 'var(--text)' }}>Upload to JIRA</h3>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '24px' }}>
              Specify the JIRA instance and project details for this upload.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="input-group">
                <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: '8px', display: 'block' }}>JIRA URL</label>
                <input 
                  type="text" 
                  placeholder="https://company.atlassian.net"
                  value={modalJiraUrl}
                  onChange={(e) => setModalJiraUrl(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', borderRadius: '12px', background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
              </div>

              <div className="input-group">
                <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: '8px', display: 'block' }}>Project Key</label>
                <input 
                  type="text" 
                  placeholder="PROJ"
                  value={modalProjectKey}
                  onChange={(e) => setModalProjectKey(e.target.value.toUpperCase())}
                  style={{ width: '100%', padding: '12px 16px', borderRadius: '12px', background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
              </div>

              <div className="input-group">
                <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--secondary)', marginBottom: '8px', display: 'block' }}>Story ID</label>
                <input 
                  type="text" 
                  placeholder="PROJ-123"
                  value={modalStoryId}
                  onChange={(e) => setModalStoryId(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', borderRadius: '12px', background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', marginTop: '32px' }}>
              <button 
                className="btn btn-secondary" 
                onClick={() => setShowJiraModal(false)}
                style={{ flex: 1, padding: '12px', borderRadius: '12px' }}
              >
                Cancel
              </button>
              <button 
                className="btn btn-primary" 
                onClick={confirmJiraUpload}
                style={{ flex: 1, padding: '12px', borderRadius: '12px', background: 'linear-gradient(135deg, #3498db, #2980b9)' }}
              >
                Confirm Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
