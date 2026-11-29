
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import axios from "axios";
import Papa from "papaparse";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  Clock3,
  CloudUpload,
  Command,
  FileSpreadsheet,
  Inbox,
  LayoutDashboard,
  LoaderCircle,
  Mail,
  Menu,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
  Sun,
  Moon,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import "./App.css";

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || "", withCredentials: true });

type Page = "Overview" | "Compose" | "Scheduled" | "Sent";
type Theme = "light" | "dark";

type Campaign = {
  id: string;
  name: string;
  status: string;
  sender: { email: string; name?: string | null };
  totalEmails: number;
  emailCount: number;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  scheduledAt: string;
  createdAt: string;
};

type EmailRecord = {
  id: string;
  recipient: string;
  subject: string;
  body?: string;
  status: string;
  scheduledAt: string;
  sentAt: string | null;
  createdAt: string;
  sender: { email: string; name?: string | null };
  campaign: { id: string; name: string };
};

type AuthUser = {
  id: string;
  email: string;
  name?: string | null;
  avatar?: string | null;
};

type SlackStatus = {
  success: boolean;
  connected: boolean;
  connection?: {
    teamName?: string | null;
    channelId?: string | null;
    connectedAt?: string;
  } | null;
};

type FormState = {
  senderEmail: string;
  senderName: string;
  subject: string;
  body: string;
  scheduledAt: string;
  hourlyLimit: number;
  minDelayMs: number;
};

const initialForm: FormState = {
  senderEmail: "",
  senderName: "",
  subject: "",
  body: "",
  scheduledAt: "",
  hourlyLimit: 100,
  minDelayMs: 1000,
};

function getInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem("reachflow-theme");

    if (saved === "dark" || saved === "light") {
      return saved;
    }

    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

function App() {
  const [page, setPage] = useState<Page>("Overview");
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  const [mobileMenu, setMobileMenu] = useState(false);
  const [apiConnected, setApiConnected] = useState(false);
  const [slack, setSlack] = useState<SlackStatus | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [scheduledEmails, setScheduledEmails] = useState<EmailRecord[]>([]);
  const [sentEmails, setSentEmails] = useState<EmailRecord[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [slackTesting, setSlackTesting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState<FormState>(initialForm);
  const [recipients, setRecipients] = useState("");
  const [fileName, setFileName] = useState("");

  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;

    async function checkSession() {
      try {
        const response = await api.get("/api/auth/me");
        if (active) setUser(response.data.user);
      } catch (err) {
        if (active) {
          setUser(null);

          if (
            axios.isAxiosError(err) &&
            err.response?.status !== 401
          ) {
            setAuthError("Unable to connect to the authentication server.");
          }
        }
      } finally {
        if (active) setAuthLoading(false);
      }
    }

    const params = new URLSearchParams(window.location.search);

    if (params.get("error") === "google") {
      setAuthError("Google sign-in failed. Please try again.");
      window.history.replaceState({}, "", window.location.pathname);
    }

    void checkSession();

    return () => {
      active = false;
    };
  }, []);
  // Save the selected theme and update the browser color scheme.
  useEffect(() => {
    try {
      window.localStorage.setItem("reachflow-theme", theme);
      document.documentElement.style.colorScheme = theme;
    } catch {
      // The app still works if browser storage is unavailable.
    }
  }, [theme]);

  function toggleTheme() {
    setTheme((current) => (current === "light" ? "dark" : "light"));
  }

  const recipientList = useMemo(() => {
    const matches =
      recipients.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];

    return [...new Set(matches.map((email) => email.toLowerCase()))];
  }, [recipients]);

  const loadDashboard = useCallback(
    async (quiet = false) => {
      if (!user) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (quiet) setRefreshing(true);
      else setLoading(true);

      setError("");

      try {
        await api.get("/api/health");
        setApiConnected(true);

        const q = encodeURIComponent(search);

        const [campaignRes, scheduledRes, sentRes, slackRes] =
          await Promise.all([
            api.get("/api/emails/campaigns?page=1&limit=100"),
            api.get(`/api/emails/scheduled?page=1&limit=100&q=${q}`),
            api.get(`/api/emails/sent?page=1&limit=100&q=${q}`),
            api.get("/api/slack/status"),
          ]);

        setCampaigns(campaignRes.data.campaigns || []);
        setScheduledEmails(scheduledRes.data.emails || []);
        setSentEmails(sentRes.data.emails || []);
        setSlack(slackRes.data);
      } catch (err) {
        setApiConnected(false);

        const message = axios.isAxiosError(err)
          ? err.response?.data?.message || err.message
          : "Unable to load dashboard data.";

        setError(`Could not load live data: ${message}`);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [search, user?.id]
  );

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      setLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      void loadDashboard();
    }, search ? 350 : 0);

    return () => window.clearTimeout(timer);
  }, [loadDashboard, search, authLoading, user]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (params.get("slack") === "connected") {
      setNotice("Slack workspace connected successfully.");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const totalEmails = campaigns.reduce(
    (sum, campaign) => sum + campaign.totalEmails,
    0
  );

  const totalSent = campaigns.reduce(
    (sum, campaign) => sum + campaign.sentCount,
    0
  );

  const totalFailed = campaigns.reduce(
    (sum, campaign) => sum + campaign.failedCount,
    0
  );

  const totalPending = campaigns.reduce(
    (sum, campaign) => sum + campaign.pendingCount,
    0
  );

  const chartData = [...campaigns]
    .slice(0, 7)
    .reverse()
    .map((campaign) => ({
      name: campaign.name.replace("Campaign ", "").slice(0, 10),
      Sent: campaign.sentCount,
      Pending: campaign.pendingCount,
      Failed: campaign.failedCount,
    }));

  function updateForm<K extends keyof FormState>(
    key: K,
    value: FormState[K]
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function importFile(file?: File) {
    if (!file) return;

    setFileName(file.name);

    try {
      const text = await file.text();

      const parsed = Papa.parse<string[]>(text, {
        header: false,
        skipEmptyLines: true,
      });

      const imported = parsed.data.flat().join("\n");

      setRecipients((current) =>
        [current, imported].filter(Boolean).join("\n")
      );

      setNotice(`Imported recipient data from ${file.name}.`);
    } catch {
      setError("Unable to read that file. Please try a CSV or TXT file.");
    }
  }

  async function scheduleCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setNotice("");

    if (
      !form.senderEmail.trim() ||
      !form.subject.trim() ||
      !form.body.trim()
    ) {
      setError("Please complete the sender email, subject and message.");
      return;
    }

    if (recipientList.length === 0) {
      setError("Add at least one valid recipient email address.");
      return;
    }

    if (recipientList.length > 500) {
      setError("A campaign can contain up to 500 recipients.");
      return;
    }

    setSubmitting(true);

    try {
      const payload = {
        senderEmail: form.senderEmail.trim(),
        senderName: form.senderName.trim() || undefined,
        recipients: recipientList,
        subject: form.subject.trim(),
        body: form.body,
        scheduledAt: form.scheduledAt
          ? new Date(form.scheduledAt).toISOString()
          : undefined,
        hourlyLimit: Number(form.hourlyLimit),
        minDelayMs: Number(form.minDelayMs),
      };

      const response = await api.post("/api/emails/schedule", payload);

      setNotice(
        response.data.message || "Campaign scheduled successfully."
      );

      setForm(initialForm);
      setRecipients("");
      setFileName("");
      setPage("Scheduled");

      await loadDashboard(true);
    } catch (err) {
      const message = axios.isAxiosError(err)
        ? err.response?.data?.message || "Unable to schedule this campaign."
        : "Unable to schedule this campaign.";

      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  async function testSlack() {
    setSlackTesting(true);
    setError("");
    setNotice("");

    try {
      const response = await api.post("/api/slack/test");

      setNotice(response.data.message || "Slack test notification sent.");
    } catch (err) {
      setError(
        axios.isAxiosError(err)
          ? err.response?.data?.message || "Slack test failed."
          : "Slack test failed."
      );
    } finally {
      setSlackTesting(false);
    }
  }

  async function logout() {
    try {
      await api.post("/api/auth/logout");
      setUser(null);
      setCampaigns([]);
      setScheduledEmails([]);
      setSentEmails([]);
      setSlack(null);
      setNotice("");
      setError("");
      setPage("Overview");
    } catch {
      setError("Unable to log out. Please try again.");
    }
  }
  const navigation: {
    label: Page;
    icon: typeof LayoutDashboard;
  }[] = [
    { label: "Overview", icon: LayoutDashboard },
    { label: "Compose", icon: Plus },
    { label: "Scheduled", icon: Clock3 },
    { label: "Sent", icon: Send },
  ];

  const pageDescriptions: Record<Page, string> = {
    Overview: "Your email operations at a glance.",
    Compose: "Create and schedule your next campaign.",
    Scheduled: "Monitor emails waiting in your queue.",
    Sent: "Track messages successfully delivered.",
  };

  function navigate(next: Page) {
    setPage(next);
    setMobileMenu(false);
    setError("");
    setNotice("");
  }

  if (authLoading) {
    return (
      <div className="rf-auth-screen">
        <div className="rf-auth-card">
          <div className="rf-auth-brand">R</div>
          <h1>ReachFlow</h1>
          <p>Checking your account...</p>
          <LoaderCircle size={24} className="rf-spin" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="rf-auth-screen">
        <div className="rf-auth-card">
          <div className="rf-auth-brand">R</div>
          <h1>Welcome to ReachFlow</h1>
          <p>Sign in with your Google account to manage your email campaigns.</p>

          {authError && (
            <div className="rf-auth-error">{authError}</div>
          )}

          <button
            className="rf-google-button"
            onClick={() => window.location.assign("/api/auth/google")}
          >
            <span className="rf-google-mark">G</span>
            Continue with Google
          </button>

          <span className="rf-auth-footnote">
            Secure sign-in powered by Google OAuth
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rf-shell ${
        theme === "dark" ? "rf-theme-dark" : "rf-theme-light"
      }`}
    >
      {mobileMenu && (
        <button
          className="rf-mobile-backdrop"
          onClick={() => setMobileMenu(false)}
          aria-label="Close menu"
        />
      )}

      <aside
        className={`rf-sidebar ${
          mobileMenu ? "rf-sidebar-open" : ""
        }`}
      >
        <div className="rf-brand">
          <div className="rf-brand-mark">
            <Command size={21} strokeWidth={2.5} />
          </div>

          <div>
            <span className="rf-brand-name">reachflow</span>
            <span className="rf-brand-caption">EMAIL WORKSPACE</span>
          </div>

          <button
            className="rf-icon-button rf-mobile-close"
            onClick={() => setMobileMenu(false)}
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>

        <div className="rf-workspace">
          <div className="rf-workspace-avatar">R</div>

          <div className="rf-workspace-copy">
            <strong>ReachFlow workspace</strong>
            <span>Demo environment</span>
          </div>

          <ChevronDown size={15} className="rf-workspace-chevron" />
        </div>

        <div className="rf-nav-label">WORKSPACE</div>

        <nav className="rf-nav">
          {navigation.map(({ label, icon: Icon }) => (
            <button
              key={label}
              onClick={() => navigate(label)}
              className={`rf-nav-item ${
                page === label ? "active" : ""
              }`}
            >
              <Icon size={18} strokeWidth={1.9} />
              <span>{label}</span>

              {label === "Scheduled" &&
                scheduledEmails.length > 0 && (
                  <span className="rf-nav-count">
                    {scheduledEmails.length}
                  </span>
                )}
            </button>
          ))}
        </nav>

        <div className="rf-sidebar-bottom">
          <div className="rf-sidebar-promo">
            <div className="rf-promo-icon">
              <Zap size={17} />
            </div>

            <strong>Built for reliable sending</strong>
            <p>Queue-based delivery with smart rate limiting.</p>

            <div className="rf-promo-line">
              <span />
            </div>

            <small>POWERED BY BULLMQ</small>
          </div>

          <button
            className="rf-nav-item rf-settings"
            onClick={() =>
              setNotice("Settings are not part of this demo yet.")
            }
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>

          <div className="rf-profile">
            {user.avatar ? (
              <img
                className="rf-profile-avatar-image"
                src={user.avatar}
                alt=""
              />
            ) : (
              <div className="rf-profile-avatar">
                {(user.name || user.email).slice(0, 2).toUpperCase()}
              </div>
            )}

            <div className="rf-profile-copy">
              <strong>{user.name || "Google user"}</strong>
              <span>{user.email}</span>
            </div>

            <button
              className="rf-icon-button"
              onClick={() => void logout()}
              aria-label="Sign out"
              title="Sign out"
            >
              <span aria-hidden="true">↪</span>
            </button>
          </div>
        </div>
      </aside>

      <main className="rf-main">
        <header className="rf-topbar">
          <div className="rf-topbar-left">
            <button
              className="rf-icon-button rf-menu-toggle"
              onClick={() => setMobileMenu(true)}
              aria-label="Open navigation"
            >
              <Menu size={20} />
            </button>

            <div className="rf-breadcrumb">
              <span>Workspace</span>
              <span className="rf-breadcrumb-slash">/</span>
              <strong>{page}</strong>
            </div>
          </div>

          <div className="rf-topbar-actions">
            <div
              className={`rf-system-status ${
                apiConnected ? "online" : "offline"
              }`}
            >
              <span />
              {apiConnected
                ? "All systems operational"
                : "API disconnected"}
            </div>

            <button
              type="button"
              className="rf-icon-button rf-theme-toggle"
              onClick={toggleTheme}
              aria-label={`Switch to ${
                theme === "light" ? "dark" : "light"
              } mode`}
              title={`Switch to ${
                theme === "light" ? "dark" : "light"
              } mode`}
            >
              {theme === "light" ? (
                <Moon size={19} />
              ) : (
                <Sun size={19} />
              )}
            </button>

            <button
              className="rf-icon-button rf-notification"
              onClick={() => setNotice("You're all caught up.")}
              aria-label="Notifications"
            >
              <Bell size={18} />
            </button>

            <div className="rf-top-avatar">RF</div>
          </div>
        </header>

        <div className="rf-content">
          <div className="rf-page-heading">
            <div>
              <div className="rf-eyebrow">
                <Sparkles size={13} />
                EMAIL AUTOMATION
              </div>

              <h1>
                {page === "Overview" ? "Good to see you." : page}
              </h1>

              <p>{pageDescriptions[page]}</p>
            </div>

            <div className="rf-heading-actions">
              <button
                className="rf-button rf-button-secondary"
                onClick={() => void loadDashboard(true)}
                disabled={refreshing}
              >
                <RefreshCw
                  size={15}
                  className={refreshing ? "rf-spin" : ""}
                />
                Refresh
              </button>

              <button
                className="rf-button rf-button-primary"
                onClick={() => navigate("Compose")}
              >
                <Plus size={17} />
                New campaign
              </button>
            </div>
          </div>

          {(error || notice) && (
            <div
              className={`rf-alert ${
                error ? "rf-alert-error" : "rf-alert-success"
              }`}
            >
              {error ? (
                <Activity size={17} />
              ) : (
                <CheckCircle2 size={17} />
              )}

              <span>{error || notice}</span>

              <button
                onClick={() => {
                  setError("");
                  setNotice("");
                }}
                aria-label="Dismiss"
              >
                <X size={16} />
              </button>
            </div>
          )}

          {!apiConnected && !loading && (
            <div className="rf-connection-banner">
              <div>
                <ShieldCheck size={19} />
                <div>
                  <strong>Backend connection unavailable</strong>
                  <p>
                    Start your API server on port 4000, then refresh
                    this dashboard.
                  </p>
                </div>
              </div>

              <button
                className="rf-button rf-button-secondary"
                onClick={() => void loadDashboard(true)}
              >
                Try again
              </button>
            </div>
          )}

          {page === "Overview" && (
            <>
              <section className="rf-stats-grid">
                <StatCard
                  title="Total campaigns"
                  value={campaigns.length}
                  detail="Created in workspace"
                  icon={Mail}
                  tone="violet"
                />

                <StatCard
                  title="Emails processed"
                  value={totalEmails}
                  detail="Across all campaigns"
                  icon={Users}
                  tone="blue"
                />

                <StatCard
                  title="Successfully sent"
                  value={totalSent}
                  detail="Delivered by worker"
                  icon={CheckCircle2}
                  tone="green"
                  trend="up"
                />

                <StatCard
                  title="Pending / failed"
                  value={totalPending + totalFailed}
                  detail={`${totalPending} pending · ${totalFailed} failed`}
                  icon={Clock3}
                  tone="amber"
                />
              </section>

              <section className="rf-overview-grid">
                <div className="rf-panel rf-chart-panel">
                  <div className="rf-panel-heading">
                    <div>
                      <h2>Campaign performance</h2>
                      <p>
                        Delivery activity across your recent campaigns
                      </p>
                    </div>

                    <span className="rf-panel-tag">
                      <Activity size={13} />
                      LIVE DATA
                    </span>
                  </div>

                  {loading ? (
                    <LoadingState />
                  ) : chartData.length ? (
                    <div className="rf-chart-wrap">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartData} barGap={5}>
                          <CartesianGrid
                            stroke={
                              theme === "dark" ? "#35445a" : "#edf0f5"
                            }
                            vertical={false}
                          />

                          <XAxis
                            dataKey="name"
                            axisLine={false}
                            tickLine={false}
                            tick={{
                              fill: theme === "dark" ? "#aab7ca" : "#8993a5",
                              fontSize: 11,
                            }}
                          />

                          <YAxis
                            allowDecimals={false}
                            axisLine={false}
                            tickLine={false}
                            tick={{
                              fill: theme === "dark" ? "#aab7ca" : "#8993a5",
                              fontSize: 11,
                            }}
                          />

                          <Tooltip
                            cursor={{
                              fill:
                                theme === "dark" ? "#26364d" : "#f5f6fb",
                            }}
                            contentStyle={{
                              background:
                                theme === "dark" ? "#182437" : "#ffffff",
                              color:
                                theme === "dark" ? "#f3f6fc" : "#172033",
                              border:
                                theme === "dark"
                                  ? "1px solid #35445a"
                                  : "1px solid #e9edf4",
                              borderRadius: 12,
                            }}
                          />

                          <Bar
                            dataKey="Sent"
                            fill="#6257e8"
                            radius={[5, 5, 0, 0]}
                          />

                          <Bar
                            dataKey="Pending"
                            fill="#a8a4f5"
                            radius={[5, 5, 0, 0]}
                          />

                          <Bar
                            dataKey="Failed"
                            fill="#f2a4a4"
                            radius={[5, 5, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <EmptyState
                      icon={BarChart3}
                      title="No campaign activity yet"
                      detail="Create a campaign to see delivery performance here."
                    />
                  )}

                  <div className="rf-chart-legend">
                    <span>
                      <i className="legend-sent" /> Sent
                    </span>
                    <span>
                      <i className="legend-pending" /> Pending
                    </span>
                    <span>
                      <i className="legend-failed" /> Failed
                    </span>
                  </div>
                </div>

                <div className="rf-panel rf-quick-panel">
                  <div className="rf-panel-heading">
                    <div>
                      <h2>Workspace health</h2>
                      <p>Your connected services</p>
                    </div>

                    <span className="rf-health-icon">
                      <Activity size={17} />
                    </span>
                  </div>

                  <div className="rf-health-row">
                    <div className="rf-health-symbol api">
                      <Activity size={17} />
                    </div>

                    <div className="rf-health-copy">
                      <strong>ReachFlow API</strong>
                      <span>Application server</span>
                    </div>

                    <StatusPill good={apiConnected} />
                  </div>

                  <div className="rf-health-row">
                    <div className="rf-health-symbol slack">
                      <MessageSquare size={17} />
                    </div>

                    <div className="rf-health-copy">
                      <strong>Slack notifications</strong>
                      <span>
                        {slack?.connected
                          ? slack.connection?.teamName ||
                            "Workspace connected"
                          : "Rate-limit alerts"}
                      </span>
                    </div>

                    <StatusPill good={Boolean(slack?.connected)} />
                  </div>

                  <div className="rf-health-note">
                    <ShieldCheck size={16} />
                    <span>
                      Rate limits are enforced by your distributed Redis
                      queue.
                    </span>
                  </div>

                  {slack?.connected ? (
                    <button
                      className="rf-button rf-button-secondary rf-full-button"
                      onClick={() => void testSlack()}
                      disabled={slackTesting}
                    >
                      {slackTesting ? (
                        <LoaderCircle
                          size={15}
                          className="rf-spin"
                        />
                      ) : (
                        <MessageSquare size={15} />
                      )}
                      Send test notification
                    </button>
                  ) : (
                    <a
                      className="rf-button rf-button-secondary rf-full-button"
                      href="/api/slack/connect"
                    >
                      <Plus size={15} />
                      Connect Slack
                    </a>
                  )}
                </div>
              </section>

              <section className="rf-panel rf-campaign-panel">
                <div className="rf-panel-heading">
                  <div>
                    <h2>Recent campaigns</h2>
                    <p>
                      A snapshot of your latest email activity
                    </p>
                  </div>

                  <button
                    className="rf-text-button"
                    onClick={() => navigate("Sent")}
                  >
                    View sent emails <ArrowUpRight size={15} />
                  </button>
                </div>

                <CampaignTable
                  campaigns={campaigns.slice(0, 6)}
                  loading={loading}
                />
              </section>
            </>
          )}

          {page === "Compose" && (
            <form
              className="rf-compose-layout"
              onSubmit={scheduleCampaign}
            >
              <div className="rf-compose-main rf-panel">
                <div className="rf-panel-heading">
                  <div>
                    <h2>Campaign details</h2>
                    <p>
                      Write your message and choose your recipients.
                    </p>
                  </div>

                  <span className="rf-step-tag">01 / CONTENT</span>
                </div>

                <div className="rf-form-section">
                  <label className="rf-label">
                    Sender email <span>*</span>
                  </label>

                  <input
                    className="rf-input"
                    type="email"
                    placeholder="you@company.com"
                    value={form.senderEmail}
                    onChange={(e) =>
                      updateForm("senderEmail", e.target.value)
                    }
                    required
                  />

                  <label className="rf-label rf-label-spaced">
                    Sender name
                  </label>

                  <input
                    className="rf-input"
                    placeholder="Your name or company"
                    value={form.senderName}
                    onChange={(e) =>
                      updateForm("senderName", e.target.value)
                    }
                  />

                  <div className="rf-field-divider" />

                  <div className="rf-label-row">
                    <label className="rf-label">
                      Recipients <span>*</span>
                    </label>

                    <span className="rf-recipient-count">
                      {recipientList.length} unique emails
                    </span>
                  </div>

                  <div
                    className="rf-upload-box"
                    onClick={() => fileInput.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      void importFile(e.dataTransfer.files[0]);
                    }}
                  >
                    <div className="rf-upload-icon">
                      <CloudUpload size={21} />
                    </div>

                    <div>
                      <strong>Drop a CSV or TXT file here</strong>
                      <span>
                        or <u>browse files</u> to upload your recipient
                        list
                      </span>
                    </div>

                    <input
                      ref={fileInput}
                      type="file"
                      accept=".csv,.txt,text/csv,text/plain"
                      hidden
                      onChange={(e) =>
                        void importFile(e.target.files?.[0])
                      }
                    />
                  </div>

                  {fileName && (
                    <div className="rf-file-chip">
                      <FileSpreadsheet size={15} />
                      {fileName}

                      <button
                        type="button"
                        onClick={() => setFileName("")}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}

                  <textarea
                    className="rf-input rf-recipient-area"
                    placeholder={
                      "alex@example.com\nsam@example.com\nor paste a list of email addresses"
                    }
                    value={recipients}
                    onChange={(e) => setRecipients(e.target.value)}
                    rows={5}
                  />

                  <div className="rf-field-hint">
                    We automatically detect and remove duplicate email
                    addresses. Maximum 500 recipients.
                  </div>

                  <div className="rf-field-divider" />

                  <label className="rf-label">
                    Subject line <span>*</span>
                  </label>

                  <input
                    className="rf-input"
                    placeholder="A subject your recipients will want to open"
                    value={form.subject}
                    onChange={(e) =>
                      updateForm("subject", e.target.value)
                    }
                    required
                    maxLength={500}
                  />

                  <label className="rf-label rf-label-spaced">
                    Email message <span>*</span>
                  </label>

                  <textarea
                    className="rf-input rf-message-area"
                    placeholder="Write your email message..."
                    value={form.body}
                    onChange={(e) =>
                      updateForm("body", e.target.value)
                    }
                    rows={9}
                    required
                  />
                </div>
              </div>

              <div className="rf-compose-side">
                <div className="rf-panel">
                  <div className="rf-panel-heading">
                    <div>
                      <h2>Delivery settings</h2>
                      <p>
                        Control when and how emails are sent.
                      </p>
                    </div>

                    <Clock3 size={19} className="rf-muted-icon" />
                  </div>

                  <div className="rf-form-section">
                    <label className="rf-label">
                      Start sending at
                    </label>

                    <input
                      className="rf-input"
                      type="datetime-local"
                      value={form.scheduledAt}
                      onChange={(e) =>
                        updateForm("scheduledAt", e.target.value)
                      }
                    />

                    <div className="rf-field-hint">
                      Leave empty to start as soon as possible.
                    </div>

                    <label className="rf-label rf-label-spaced">
                      Hourly sending limit
                    </label>

                    <div className="rf-input-suffix">
                      <input
                        className="rf-input"
                        type="number"
                        min={1}
                        max={10000}
                        value={form.hourlyLimit}
                        onChange={(e) =>
                          updateForm(
                            "hourlyLimit",
                            Number(e.target.value)
                          )
                        }
                      />
                      <span>emails / hour</span>
                    </div>

                    <label className="rf-label rf-label-spaced">
                      Minimum delay between sends
                    </label>

                    <div className="rf-input-suffix">
                      <input
                        className="rf-input"
                        type="number"
                        min={0}
                        max={3600000}
                        step={100}
                        value={form.minDelayMs}
                        onChange={(e) =>
                          updateForm(
                            "minDelayMs",
                            Number(e.target.value)
                          )
                        }
                      />
                      <span>milliseconds</span>
                    </div>
                  </div>
                </div>

                <div className="rf-panel rf-summary-panel">
                  <div className="rf-panel-heading">
                    <div>
                      <h2>Campaign summary</h2>
                      <p>Review before scheduling.</p>
                    </div>
                  </div>

                  <div className="rf-summary-line">
                    <span>Recipients</span>
                    <strong>{recipientList.length}</strong>
                  </div>

                  <div className="rf-summary-line">
                    <span>Hourly limit</span>
                    <strong>{form.hourlyLimit}</strong>
                  </div>

                  <div className="rf-summary-line">
                    <span>Send interval</span>
                    <strong>{form.minDelayMs} ms</strong>
                  </div>

                  <div className="rf-summary-total">
                    <span>Total emails</span>
                    <strong>{recipientList.length}</strong>
                  </div>

                  <button
                    className="rf-button rf-button-primary rf-full-button rf-schedule-button"
                    type="submit"
                    disabled={submitting || !apiConnected}
                  >
                    {submitting ? (
                      <LoaderCircle
                        size={17}
                        className="rf-spin"
                      />
                    ) : (
                      <Send size={16} />
                    )}

                    {submitting
                      ? "Scheduling campaign..."
                      : "Schedule campaign"}
                  </button>

                  <div className="rf-secure-note">
                    <ShieldCheck size={14} />
                    Your campaign is stored and queued reliably.
                  </div>
                </div>
              </div>
            </form>
          )}

          {(page === "Scheduled" || page === "Sent") && (
            <section className="rf-panel rf-email-panel">
              <div className="rf-list-toolbar">
                <div>
                  <h2>
                    {page === "Scheduled"
                      ? "Scheduled emails"
                      : "Sent emails"}
                  </h2>

                  <p>
                    {page === "Scheduled"
                      ? "Messages currently waiting in your delivery queue."
                      : "Messages successfully processed by your email worker."}
                  </p>
                </div>

                <div className="rf-search-box">
                  <Search size={16} />

                  <input
                    placeholder="Search recipient or subject..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />

                  <kbd>⌘ K</kbd>
                </div>
              </div>

              <EmailTable
                emails={
                  page === "Scheduled"
                    ? scheduledEmails
                    : sentEmails
                }
                loading={loading}
                type={page}
              />
            </section>
          )}

          <footer className="rf-footer">
            <span>
              © 2026 ReachFlow. Built for thoughtful outreach.
            </span>

            <span>
              <span
                className={`rf-footer-dot ${
                  apiConnected ? "online" : ""
                }`}
              />
              {apiConnected
                ? "Connected to live backend"
                : "Waiting for backend connection"}
            </span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function StatCard({
  title,
  value,
  detail,
  icon: Icon,
  tone,
  trend,
}: {
  title: string;
  value: number;
  detail: string;
  icon: typeof Mail;
  tone: string;
  trend?: string;
}) {
  return (
    <div className="rf-stat-card">
      <div className="rf-stat-top">
        <span>{title}</span>
        <span className={`rf-stat-icon ${tone}`}>
          <Icon size={18} />
        </span>
      </div>

      <div className="rf-stat-value">{formatNumber(value)}</div>

      <div className="rf-stat-detail">
        {trend && <ArrowUpRight size={14} />}
        {detail}
      </div>
    </div>
  );
}

function StatusPill({ good }: { good: boolean }) {
  return (
    <span className={`rf-status-pill ${good ? "good" : "neutral"}`}>
      <i />
      {good ? "Connected" : "Offline"}
    </span>
  );
}

function LoadingState() {
  return (
    <div className="rf-loading">
      <LoaderCircle size={22} className="rf-spin" />
      <span>Loading live data...</span>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  detail,
}: {
  icon: typeof Inbox;
  title: string;
  detail: string;
}) {
  return (
    <div className="rf-empty">
      <div className="rf-empty-icon">
        <Icon size={23} />
      </div>
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

function CampaignTable({
  campaigns,
  loading,
}: {
  campaigns: Campaign[];
  loading: boolean;
}) {
  if (loading) return <LoadingState />;

  if (!campaigns.length) {
    return (
      <EmptyState
        icon={Inbox}
        title="No campaigns yet"
        detail="Your campaigns will appear here once you schedule your first email."
      />
    );
  }

  return (
    <div className="rf-table-scroll">
      <table className="rf-table">
        <thead>
          <tr>
            <th>CAMPAIGN</th>
            <th>SENDER</th>
            <th>RECIPIENTS</th>
            <th>DELIVERED</th>
            <th>STATUS</th>
            <th>CREATED</th>
          </tr>
        </thead>

        <tbody>
          {campaigns.map((campaign) => (
            <tr key={campaign.id}>
              <td>
                <div className="rf-campaign-name">
                  <span className="rf-campaign-icon">
                    <Mail size={15} />
                  </span>
                  <strong>{campaign.name}</strong>
                </div>
              </td>

              <td>{campaign.sender?.email || "—"}</td>
              <td>{campaign.totalEmails}</td>

              <td>
                <span className="rf-delivered-count">
                  {campaign.sentCount}
                </span>
                <span className="rf-table-muted">
                  {" "}
                  / {campaign.totalEmails}
                </span>
              </td>

              <td>
                <span
                  className={`rf-campaign-status ${
                    campaign.failedCount
                      ? "warning"
                      : campaign.pendingCount
                        ? "pending"
                        : "complete"
                  }`}
                >
                  {campaign.failedCount
                    ? "Needs attention"
                    : campaign.pendingCount
                      ? "In progress"
                      : "Completed"}
                </span>
              </td>

              <td>{formatDate(campaign.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmailTable({
  emails,
  loading,
  type,
}: {
  emails: EmailRecord[];
  loading: boolean;
  type: Page;
}) {
  if (loading) return <LoadingState />;

  if (!emails.length) {
    return (
      <EmptyState
        icon={type === "Sent" ? Send : Clock3}
        title={
          type === "Sent"
            ? "No sent emails found"
            : "Your queue is clear"
        }
        detail={
          type === "Sent"
            ? "Successfully delivered messages will show up here."
            : "Newly scheduled messages will appear here."
        }
      />
    );
  }

  return (
    <div className="rf-table-scroll">
      <table className="rf-table">
        <thead>
          <tr>
            <th>RECIPIENT</th>
            <th>SUBJECT</th>
            <th>CAMPAIGN</th>
            <th>SENDER</th>
            <th>STATUS</th>
            <th>
              {type === "Sent" ? "SENT AT" : "SCHEDULED FOR"}
            </th>
          </tr>
        </thead>

        <tbody>
          {emails.map((email) => (
            <tr key={email.id}>
              <td>
                <strong className="rf-recipient-text">
                  {email.recipient}
                </strong>
              </td>

              <td>
                <span className="rf-subject-text">
                  {email.subject}
                </span>
              </td>

              <td>{email.campaign?.name || "—"}</td>
              <td>{email.sender?.email || "—"}</td>

              <td>
                <span
                  className={`rf-email-status ${email.status.toLowerCase()}`}
                >
                  <i />
                  {email.status}
                </span>
              </td>

              <td>
                {formatDate(
                  type === "Sent"
                    ? email.sentAt
                    : email.scheduledAt
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default App;







