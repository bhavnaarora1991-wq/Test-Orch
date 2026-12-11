import React, { useState } from 'react';
import {
  TestTubes,
  User,
  Lock,
  Eye,
  EyeOff,
  LogIn,
  Sparkles,
  ShieldCheck,
  PlayCircle,
  GitBranch,
  Sun,
  Moon,
  AlertCircle,
  Layers,
  CheckCircle2,
  ArrowRight
} from 'lucide-react';

interface Props {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLoginSuccess: (username: string, rememberMe: boolean) => void;
}

export default function LoginScreen({ theme, onToggleTheme, onLoginSuccess }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();

    if (!trimmedUser && !password) {
      setError('Please enter your username and password.');
      return;
    }
    if (!trimmedUser) {
      setError('Please enter your username.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setError('');
    setSubmitting(true);

    setTimeout(() => {
      setSubmitting(false);
      onLoginSuccess(trimmedUser, rememberMe);
    }, 300);
  };

  return (
    <div className="login-page">
      {/* Left Showcase Stage: Mint-to-Lavender Bento Architecture */}
      <section className="login-showcase-stage" aria-label="Platform Overview">
        <div className="login-dot-pattern" aria-hidden="true" />
        <div className="login-orb login-orb-1" aria-hidden="true" />
        <div className="login-orb login-orb-2" aria-hidden="true" />

        {/* Top Brand Emblem */}
        <div className="login-stage-top">
          <div className="login-logo-badge">
            <TestTubes size={30} color="var(--primary)" strokeWidth={2.4} />
          </div>
          <div className="login-status-pill">
            <span className="login-status-dot" aria-hidden="true" />
            <span>Enterprise QA Intelligence</span>
          </div>
        </div>

        {/* Center Hero Frame + 3-Column Bento Feature Strip */}
        <div className="login-bento-center">
          <div className="login-hero-bento">
            <div className="login-hero-bento-accent" aria-hidden="true" />
            <h1>
              <span className="login-welcome-prefix">Welcome to</span>
              <span className="login-welcome-brand">AI Powered Test Orchestrator</span>
            </h1>
            <p className="login-hero-desc">
              Automate test planning, grounded test case generation, Playwright browser execution, and Azure DevOps &amp; Jira tracking in one unified workspace.
            </p>

            <div className="login-workflow-strip" aria-label="QA Lifecycle">
              <span className="login-workflow-chip">
                <CheckCircle2 size={14} /> Plan
              </span>
              <ArrowRight size={13} className="login-workflow-arrow" />
              <span className="login-workflow-chip">
                <CheckCircle2 size={14} /> Generate
              </span>
              <ArrowRight size={13} className="login-workflow-arrow" />
              <span className="login-workflow-chip">
                <CheckCircle2 size={14} /> Execute
              </span>
              <ArrowRight size={13} className="login-workflow-arrow" />
              <span className="login-workflow-chip">
                <CheckCircle2 size={14} /> Sync &amp; Track
              </span>
            </div>
          </div>

          <div className="login-bento-grid">
            <div className="login-bento-card">
              <span className="login-highlight-icon icon-mint">
                <Sparkles size={21} />
              </span>
              <strong>AI Test Plans &amp; Cases</strong>
              <span>Grounded test suites created from Jira, ADO, or requirement files.</span>
            </div>

            <div className="login-bento-card">
              <span className="login-highlight-icon icon-blue">
                <PlayCircle size={21} />
              </span>
              <strong>Automated Execution</strong>
              <span>Run Playwright browser checks with logs, timings, and screenshots.</span>
            </div>

            <div className="login-bento-card">
              <span className="login-highlight-icon icon-violet">
                <GitBranch size={21} />
              </span>
              <strong>Direct ADO &amp; Jira Sync</strong>
              <span>Review, edit, upload suites, and log defects in a single click.</span>
            </div>
          </div>
        </div>

        {/* Bottom Security Footnote */}
        <div className="login-stage-footer">
          <ShieldCheck size={16} color="#10b981" />
          <span>Encrypted local credential vault • Secure QA workspace</span>
        </div>
      </section>

      {/* Right Action Stage: Crisp Full-Height Log In Panel */}
      <main className="login-auth-stage">
        {/* Top-Right Theme Toggle completely outside any frame */}
        <div className="login-auth-topbar">
          <button
            type="button"
            className="login-theme-toggle"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
        </div>

        {/* Centered Sign In Form */}
        <div className="login-auth-center">
          <div className="login-auth-panel">
            <div className="login-form-header">
              <h2>Sign In to Your Workspace</h2>
              <p>Enter your username and password to continue to the Dashboard.</p>
            </div>

            {error && (
              <div className="login-error-box" role="alert">
                <AlertCircle size={16} />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="login-form" noValidate>
              <div className="login-field">
                <label htmlFor="login-username">Username</label>
                <div className="login-input-wrap">
                  <User size={17} className="login-input-icon" />
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    placeholder="Enter your username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (error) setError('');
                    }}
                    autoFocus
                  />
                </div>
              </div>

              <div className="login-field">
                <label htmlFor="login-password">Password</label>
                <div className="login-input-wrap">
                  <Lock size={17} className="login-input-icon" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    style={{ paddingRight: 44 }}
                  />
                  <button
                    type="button"
                    className="login-eye-btn"
                    onClick={() => setShowPassword(prev => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              <div className="login-form-row">
                <label className="login-remember">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span>Keep me signed in</span>
                </label>
              </div>

              <button
                type="submit"
                className="btn btn-primary login-submit-btn"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <div className="spinner" style={{ width: 17, height: 17, borderWidth: 2.5 }} />
                    Signing in...
                  </>
                ) : (
                  <>
                    <LogIn size={18} /> Sign In
                  </>
                )}
              </button>
            </form>

            <div className="login-access-note">
              <Layers size={14} />
              <span>Role-aware access for Admin &amp; project QA workspaces</span>
            </div>
          </div>
        </div>

        <div className="login-auth-spacer" aria-hidden="true" />
      </main>
    </div>
  );
}
