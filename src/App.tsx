import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/tauri";
import ChannelList, { type ChannelRecord } from "./components/ChannelList";
import Hls from "hls.js";

type Toast = {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
};

type PlaybackSnapshot = {
  state: "idle" | "loading" | "playing" | "paused" | "stopped";
  url?: string | null;
};

type XtreamImportResult = {
  inserted: number;
  skipped: number;
  total_remote: number;
  expires_at?: number | null;
  account_status?: string | null;
};

type AccountRecord = {
  id: number;
  name: string;
  server_url: string;
  username: string;
  status?: string | null;
  expires_at?: number | null;
};

const PLACEHOLDER_POSTER =
  "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%20640%20360'%20fill='none'%3E%3Crect%20width='640'%20height='360'%20rx='28'%20fill='%231f2937'/%3E%3Crect%20x='40'%20y='52'%20width='560'%20height='256'%20rx='24'%20fill='%23111a27'/%3E%3Cpath%20d='M272%20140l96%2040-96%2040V140Z'%20fill='%232563eb'/%3E%3Ctext%20x='50%25'%20y='310'%20fill='%23e2e8f0'%20font-size='28'%20font-family='system-ui'%20text-anchor='middle'%3ENo%20Stream%20Loaded%3C/text%3E%3C/svg%3E";

function App() {
  const [channels, setChannels] = useState<ChannelRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackSnapshot>({ state: "idle" });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryQuery, setCategoryQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [mediaType, setMediaType] = useState<"all" | "live" | "vod" | "series">("all");
  const [activeTab, setActiveTab] = useState<"player" | "library" | "accounts">("player");

  const pushToast = useCallback((toast: Omit<Toast, "id">) => {
    setToasts((prev) => {
      const nextId = prev.length > 0 ? prev[prev.length - 1].id + 1 : 1;
      return [...prev, { ...toast, id: nextId }];
    });
  }, []);

  const handlePlayChannel = useCallback(
    async (channel: ChannelRecord) => {
      if (!channel.url) {
        pushToast({ tone: "error", message: "Channel URL missing." });
        return;
      }
      setSelectedChannelId(channel.id);
      setPlaybackStatus({ state: "loading", url: channel.url });
      try {
        const proxied = await invoke<string>("create_proxy_session", { url: channel.url });
        setPlaybackStatus({ state: "loading", url: proxied });
      } catch (error) {
        console.error("[App] Failed to prepare proxy", error);
        pushToast({ tone: "error", message: "Failed to prepare stream proxy." });
        setPlaybackStatus({ state: "stopped", url: channel.url });
      }
    },
    [pushToast],
  );

  useEffect(() => {
    if (toasts.length === 0) return;
    const timers = toasts.map((toast) =>
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== toast.id));
      }, 4000),
    );
    return () => timers.forEach(clearTimeout);
  }, [toasts]);

  const selectedChannel = useMemo(
    () => channels.find((channel) => channel.id === selectedChannelId),
    [channels, selectedChannelId],
  );

  const baseChannels = useMemo(() => {
    return channels.filter((channel) => {
      const accountMatch = selectedAccountId ? channel.account_id === selectedAccountId : true;
      const mediaMatch =
        mediaType === "all" ? true : (channel.media_type ?? "live").toLowerCase() === mediaType;
      return accountMatch && mediaMatch;
    });
  }, [channels, mediaType, selectedAccountId]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    baseChannels.forEach((channel) => {
      const name = channel.group_name ?? "Uncategorised";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    const query = categoryQuery.trim().toLowerCase();
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .filter((cat) => cat.name.toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [baseChannels, categoryQuery]);

  const categoryFiltered = useMemo(() => {
    return selectedCategory
      ? baseChannels.filter((channel) => (channel.group_name ?? "Uncategorised") === selectedCategory)
      : baseChannels;
  }, [baseChannels, selectedCategory]);

  const filteredChannels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return categoryFiltered;
    return categoryFiltered.filter((channel) => {
      const haystack = `${channel.name} ${channel.group_name ?? ""} ${channel.account_name ?? ""}`
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [categoryFiltered, searchQuery]);

  const visibleChannels = useMemo(() => filteredChannels.slice(0, 500), [filteredChannels]);

  const refreshChannels = useCallback(async () => {
    try {
      setIsLoading(true);
      const result = await invoke<ChannelRecord[]>("get_channels");
      setChannels(result);
      if (result.length === 0) {
        setSelectedChannelId(null);
      } else if (!result.some((channel) => channel.id === selectedChannelId)) {
        setSelectedChannelId(result[0].id);
      }
    } catch (error) {
      console.error("[App] Failed to load channels", error);
      pushToast({ tone: "error", message: "Failed to load channels" });
    } finally {
      setIsLoading(false);
    }
  }, [pushToast, selectedChannelId]);

  const refreshAccounts = useCallback(async () => {
    try {
      const result = await invoke<AccountRecord[]>("get_accounts");
      setAccounts(result);
    } catch (error) {
      console.error("[App] Failed to load accounts", error);
      pushToast({ tone: "error", message: "Failed to load accounts" });
    }
  }, [pushToast]);

  useEffect(() => {
    void refreshChannels();
    void refreshAccounts();
  }, [refreshAccounts, refreshChannels]);

  useEffect(() => {
    if (
      selectedCategory &&
      !categories.some((category) => category.name === selectedCategory)
    ) {
      setSelectedCategory(null);
    }
  }, [categories, selectedCategory]);

  const handleDeleteChannel = useCallback(
    async (channel: ChannelRecord) => {
      try {
        setIsLoading(true);
        await invoke("delete_channel", { id: channel.id });
        await refreshChannels();
      } catch (error) {
        console.error("[App] Failed to delete channel", error);
        pushToast({ tone: "error", message: "Failed to delete channel" });
      } finally {
        setIsLoading(false);
      }
    },
    [pushToast, refreshChannels],
  );

  return (
    <div className="flex min-h-screen flex-col bg-slate-900/95 text-slate-100 lg:flex-row">
      <ChannelList
        channels={visibleChannels}
        activeChannelId={selectedChannel?.id}
        onChannelSelected={(channel) => setSelectedChannelId(channel.id)}
        onChannelDeleted={handleDeleteChannel}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        categoryQuery={categoryQuery}
        onCategoryQueryChange={setCategoryQuery}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        onClearCategory={() => setSelectedCategory(null)}
        accounts={accounts}
        selectedAccountId={selectedAccountId}
        onSelectAccount={setSelectedAccountId}
        mediaType={mediaType}
        onMediaTypeChange={setMediaType}
        onChannelPlay={handlePlayChannel}
      />

      <div className="flex flex-1 flex-col">
        <TopBar
          channel={selectedChannel}
          isLoading={isLoading}
          playback={playbackStatus}
        />
        <main className="flex-1 space-y-6 overflow-y-auto p-4 lg:p-6">
          <TabNav active={activeTab} onChange={setActiveTab} />

          {activeTab === "player" && (
            <>
              <VideoPlayer
                channel={selectedChannel}
                playback={playbackStatus}
                onPlaybackChange={setPlaybackStatus}
                notify={pushToast}
              />
            </>
          )}

          {activeTab === "accounts" && (
            <>
              <XtreamImportForm
                onImported={async () => {
                  await refreshAccounts();
                  await refreshChannels();
                }}
                notify={pushToast}
              />
              <AccountList
                accounts={accounts}
                onDeleted={async () => {
                  await refreshAccounts();
                  await refreshChannels();
                }}
                notify={pushToast}
              />
              <ChannelImportForm
                onChannelAdded={refreshChannels}
                notify={pushToast}
                accounts={accounts}
              />
            </>
          )}
        </main>
        <Footer
          channelName={selectedChannel?.name ?? "Unknown Channel"}
          playback={playbackStatus}
        />
        <ToastStack toasts={toasts} />
      </div>
    </div>
  );
}

function ToastStack({ toasts }: { toasts: Toast[] }) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
      <div className="flex w-full max-w-md flex-col gap-2">
        {toasts.map((toast) => {
          const toneStyles =
            toast.tone === "success"
              ? "border-emerald-500/60 bg-emerald-900/70 text-emerald-50"
              : toast.tone === "error"
                ? "border-rose-500/60 bg-rose-900/70 text-rose-50"
                : "border-slate-500/60 bg-slate-800/80 text-slate-50";
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto rounded-lg border px-3 py-2 text-sm shadow-lg backdrop-blur ${toneStyles}`}
            >
              {toast.message}
            </div>
          );
        })}
      </div>
    </div>
  );
}

type TopBarProps = {
  channel?: ChannelRecord;
};

function TopBar({
  channel,
  isLoading,
  playback,
}: TopBarProps & { isLoading: boolean; playback: PlaybackSnapshot }) {
  const channelName = channel?.name ?? "Unknown Channel";
  const statusLabel = formatPlaybackStatus(playback);

  return (
    <header className="flex flex-col gap-4 border-b border-slate-800 bg-slate-900/80 px-4 py-4 backdrop-blur lg:flex-row lg:items-center lg:justify-between lg:px-6">
      <div>
        <p className="text-xs uppercase tracking-wide text-slate-400">Now Streaming</p>
        <h1 className="text-xl font-semibold text-slate-100">{channelName}</h1>
        <p className="text-xs text-slate-400">Status: {statusLabel}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <span>{isLoading ? "Loading…" : "Ready"}</span>
      </div>
    </header>
  );
}

type VideoPlayerProps = {
  channel?: ChannelRecord;
  playback: PlaybackSnapshot;
  onPlaybackChange: (snapshot: PlaybackSnapshot) => void;
  notify: (toast: Omit<Toast, "id">) => void;
};

function VideoPlayer({
  channel,
  playback,
  onPlaybackChange,
  notify,
}: VideoPlayerProps) {
  const channelName = channel?.name ?? "Unknown Channel";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentUrl, setCurrentUrl] = useState<string | null>(playback.url ?? null);

  useEffect(() => {
    setCurrentUrl(playback.url ?? null);
  }, [playback.url]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    if (!currentUrl) {
      videoEl.removeAttribute("src");
      videoEl.load();
      return;
    }

    const url = currentUrl;
    let hls: Hls | null = null;
    let hasFailed = false;

    const attach = () => {
      if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
        videoEl.muted = true;
        videoEl.src = url;
        videoEl.load();
        const playPromise = videoEl.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch((err: unknown) => {
            if (hasFailed) return;
            hasFailed = true;
            console.error("[VideoPlayer] play failed", err);
            notify({
              tone: "error",
              message: "Playback blocked. Click play or unmute to start.",
            });
            onPlaybackChange({ state: "stopped", url: null });
          });
        }
      } else if (Hls.isSupported()) {
        hls = new Hls();
        hls.loadSource(url);
        hls.attachMedia(videoEl);
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) {
            if (hasFailed) return;
            hasFailed = true;
            console.error("[VideoPlayer] HLS fatal error", data);
            notify({ tone: "error", message: "Stream error. Cannot play this channel." });
            onPlaybackChange({ state: "stopped", url: null });
          }
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          videoEl.muted = true;
          const playPromise = videoEl.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch((err: unknown) => {
              if (hasFailed) return;
              hasFailed = true;
              console.error("[VideoPlayer] play failed", err);
              notify({
                tone: "error",
                message: "Playback blocked. Click play or unmute to start.",
              });
              onPlaybackChange({ state: "stopped", url: null });
            });
          }
        });
      } else {
        notify({ tone: "error", message: "HLS not supported in this environment." });
        onPlaybackChange({ state: "stopped", url: null });
      }
    };

    attach();

    const onPlay = () => onPlaybackChange({ state: "playing", url });
    const onPause = () => onPlaybackChange({ state: "paused", url });
    const onEnded = () => onPlaybackChange({ state: "stopped", url: null });
    const onError = () => {
      onPlaybackChange({ state: "stopped", url: null });
      notify({ tone: "error", message: "Playback error on this stream." });
    };

    videoEl.addEventListener("playing", onPlay);
    videoEl.addEventListener("pause", onPause);
    videoEl.addEventListener("ended", onEnded);
    videoEl.addEventListener("error", onError);

    return () => {
      videoEl.removeEventListener("playing", onPlay);
      videoEl.removeEventListener("pause", onPause);
      videoEl.removeEventListener("ended", onEnded);
      videoEl.removeEventListener("error", onError);
      if (hls) {
        hls.destroy();
      }
    };
  }, [currentUrl, notify, onPlaybackChange]);

  const playbackLabel = formatPlaybackStatus(playback);
  const indicatorColor = getPlaybackIndicatorColor(playback.state);
  const badgeLabel =
    playback.state === "playing"
      ? "Live"
      : playback.state === "paused"
        ? "Paused"
        : playback.state === "stopped"
          ? "Stopped"
          : playback.state === "loading"
            ? "Loading"
          : "Idle";

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950 shadow-lg">
        {currentUrl ? (
          <video
            ref={videoRef}
            className="h-full w-full bg-black object-contain"
            controls
            autoPlay
            playsInline
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-black text-sm text-slate-200">
            <div className="space-y-2 text-center">
              <p className="text-base font-semibold">No stream loaded</p>
              <p className="text-xs text-slate-400">Select a channel to start playback.</p>
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/10 to-transparent" />
        <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between rounded-lg bg-slate-950/70 px-4 py-3 text-sm text-slate-200 backdrop-blur">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-400">Status</p>
            <p className="font-semibold">{playbackLabel}</p>
          </div>
          <div className="hidden items-center gap-2 text-xs text-slate-400 sm:flex">
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1">
              <span className={`h-2 w-2 rounded-full ${indicatorColor}`} aria-hidden="true" />
              {badgeLabel}
            </span>
            <span>00:00:00</span>
          </div>
        </div>
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-300 shadow-inner">
        <h2 className="text-base font-semibold text-slate-100">Channel Details</h2>
        <p className="mt-2 text-slate-300">
          {channel
            ? `Group: ${channel.group_name ?? "Uncategorised"}`
            : "Connect your IPTV stream URL to start playback. This placeholder will render the live video feed once the backend wiring is complete."}
        </p>
      </div>
    </section>
  );
}

type ChannelImportFormProps = {
  onChannelAdded: () => Promise<void> | void;
  notify: (toast: Omit<Toast, "id">) => void;
  accounts: AccountRecord[];
};

type XtreamImportFormProps = {
  onImported: () => Promise<void> | void;
  notify: (toast: Omit<Toast, "id">) => void;
};

type AccountListProps = {
  accounts: AccountRecord[];
  onDeleted: () => Promise<void> | void;
  notify: (toast: Omit<Toast, "id">) => void;
};

type SearchBarProps = {
  query: string;
  onChange: (value: string) => void;
  total: number;
  visible: number;
};

type CategoryOption = {
  name: string;
  count: number;
};

function TabNav({
  active,
  onChange,
}: {
  active: "player" | "library" | "accounts";
  onChange: (tab: "player" | "library" | "accounts") => void;
}) {
  return (
    <div className="flex gap-2">
      {[
        { id: "player", label: "Player" },
        { id: "library", label: "Library" },
        { id: "accounts", label: "Accounts" },
      ].map((tab) => {
        const isActive = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id as "library" | "accounts")}
            className={[
              "rounded-lg border px-3 py-2 text-sm font-semibold transition",
              isActive
                ? "border-primary/60 bg-primary/20 text-primary-50"
                : "border-slate-700 bg-slate-800/60 text-slate-100 hover:border-primary/40 hover:bg-primary/10",
            ].join(" ")}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

type XtreamCredentials = {
  name?: string;
  server_url: string;
  username: string;
  password: string;
};

function XtreamImportForm({ onImported, notify }: XtreamImportFormProps) {
  const [credentials, setCredentials] = useState<XtreamCredentials>({
    server_url: "",
    username: "",
    password: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!credentials.server_url.trim() || !credentials.username.trim() || !credentials.password) {
        console.warn("[XtreamImportForm] Server URL, username, and password are required.");
        return;
      }

      try {
        setIsSubmitting(true);
        setFeedback(null);
        const result = await invoke<XtreamImportResult>("import_xtream_account", {
          server_url: credentials.server_url.trim(),
          serverUrl: credentials.server_url.trim(), // compatibility for camelCase arg parsing
          username: credentials.username.trim(),
          userName: credentials.username.trim(),
          password: credentials.password,
          account_name: credentials.name?.trim(),
          accountName: credentials.name?.trim(),
        });
        const expiryText =
          result.expires_at != null
            ? `Expires: ${new Date(result.expires_at * 1000).toLocaleString()}`
            : "Expires: unknown";
        setFeedback(
          `Imported ${result.inserted} new channels, skipped ${result.skipped} existing out of ${result.total_remote} from provider. ${expiryText}`,
        );
        notify({
          tone: "success",
          message: `Imported ${result.inserted} channels; skipped ${result.skipped}`,
        });
        await Promise.resolve(onImported());
      } catch (error) {
        console.error("[XtreamImportForm] Failed to import channels", error);
        setFeedback("Failed to import from Xtream account. Check credentials and server URL.");
        notify({ tone: "error", message: "Xtream import failed. Check credentials/server URL." });
      } finally {
        setIsSubmitting(false);
      }
    },
    [credentials, notify, onImported],
  );

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <h2 className="text-base font-semibold text-slate-100">Xtream / XC Import</h2>
      <p className="mt-1 text-slate-400">
        Connect with your provider credentials (server URL, username, password) to pull your channel
        lineup into the app.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 md:grid-cols-3">
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="xtream-name" className="text-xs uppercase tracking-wide text-slate-400">
            Account Label (optional)
          </label>
          <input
            id="xtream-name"
            type="text"
            value={credentials.name ?? ""}
            onChange={(event) =>
              setCredentials((prev) => ({ ...prev, name: event.currentTarget.value }))
            }
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="e.g. Provider Main"
          />
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="xtream-server" className="text-xs uppercase tracking-wide text-slate-400">
            Server URL
          </label>
          <input
            id="xtream-server"
            type="url"
            value={credentials.server_url}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setCredentials((prev) => ({ ...prev, server_url: value }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="https://example.com:8080"
            required
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="xtream-username" className="text-xs uppercase tracking-wide text-slate-400">
            Username
          </label>
          <input
            id="xtream-username"
            type="text"
            value={credentials.username}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setCredentials((prev) => ({ ...prev, username: value }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="Your provider username"
            required
          />
        </div>
        <div className="flex flex-col gap-1 md:col-span-3">
          <label htmlFor="xtream-password" className="text-xs uppercase tracking-wide text-slate-400">
            Password
          </label>
          <input
            id="xtream-password"
            type="password"
            value={credentials.password}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setCredentials((prev) => ({ ...prev, password: value }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="Your provider password"
            required
          />
        </div>
        <div className="md:col-span-3 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 rounded-lg border border-primary/60 bg-primary/30 px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? "Importing..." : "Import Channels"}
          </button>
          {feedback && <span className="text-xs text-slate-400">{feedback}</span>}
        </div>
      </form>
    </section>
  );
}

function AccountList({ accounts, onDeleted, notify }: AccountListProps) {
  const handleDelete = useCallback(
    async (id: number) => {
      try {
        await invoke("delete_account", { id });
        notify({ tone: "info", message: "Account removed" });
        await Promise.resolve(onDeleted());
      } catch (error) {
        console.error("[AccountList] Failed to delete account", error);
        notify({ tone: "error", message: "Failed to delete account" });
      }
    },
    [notify, onDeleted],
  );

  if (accounts.length === 0) {
    return null;
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <h2 className="text-base font-semibold text-slate-100">Accounts</h2>
      <p className="mt-1 text-slate-400">Stored Xtream accounts with expiry and status.</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((account) => (
          <div
            key={account.id}
            className="flex flex-col gap-1 rounded-lg border border-slate-700 bg-slate-800/60 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-slate-100">{account.name}</div>
              <button
                type="button"
                onClick={() => handleDelete(account.id)}
                className="text-xs font-semibold uppercase tracking-wide text-rose-300 hover:text-rose-200"
              >
                Remove
              </button>
            </div>
            <div className="text-xs text-slate-400 break-all">
              {account.server_url} / {account.username}
            </div>
            <div className="text-xs text-slate-300">
              Status: {account.status ?? "unknown"} · Expires:{" "}
              {account.expires_at
                ? new Date(account.expires_at * 1000).toLocaleString()
                : "unknown"}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function SearchBar({ query, onChange, total, visible }: SearchBarProps) {
  const capped = visible < total;
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Channels</h2>
          <p className="text-xs text-slate-400">
            Showing {visible} of {total} {capped ? "(filter to see more)" : ""}
          </p>
        </div>
        <input
          type="search"
          value={query}
          onChange={(event) => onChange(event.currentTarget.value)}
          className="w-full max-w-xs rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          placeholder="Search channels, groups, accounts"
        />
      </div>
    </section>
  );
}

function CategoryList({
  categories,
  selected,
  onSelect,
  onClear,
}: {
  categories: CategoryOption[];
  selected: string | null;
  onSelect: (name: string) => void;
  onClear: () => void;
}) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Categories</h2>
          <p className="text-xs text-slate-400">Tap a category to filter channels.</p>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="text-xs font-semibold uppercase tracking-wide text-primary-200 hover:text-primary-100"
        >
          Clear
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-4">
        {categories.map((category) => {
          const isActive = selected === category.name;
          return (
            <button
              key={category.name}
              type="button"
              onClick={() => onSelect(category.name)}
              className={[
                "flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition",
                isActive
                  ? "border-primary/60 bg-primary/20 text-primary-50"
                  : "border-slate-700 bg-slate-800/60 text-slate-100 hover:border-primary/40 hover:bg-primary/10",
              ].join(" ")}
            >
              <span className="truncate">{category.name}</span>
              <span className="text-xs text-slate-400">{category.count}</span>
            </button>
          );
        })}
        {categories.length === 0 && (
          <div className="col-span-full rounded-lg border border-dashed border-slate-700 bg-slate-800/40 px-3 py-2 text-xs text-slate-400">
            No categories found.
          </div>
        )}
      </div>
    </section>
  );
}

function FilterControls({
  accounts,
  selectedAccountId,
  onSelectAccount,
  mediaType,
  onMediaTypeChange,
  categoryQuery,
  onCategoryQueryChange,
}: {
  accounts: AccountRecord[];
  selectedAccountId: number | null;
  onSelectAccount: (id: number | null) => void;
  mediaType: "all" | "live" | "vod" | "series";
  onMediaTypeChange: (value: "all" | "live" | "vod" | "series") => void;
  categoryQuery: string;
  onCategoryQueryChange: (value: string) => void;
}) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <div className="grid gap-3 md:grid-cols-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs uppercase tracking-wide text-slate-400">Account</label>
          <select
            value={selectedAccountId ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onSelectAccount(value ? Number(value) : null);
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <option value="">All Accounts</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} — {account.username}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs uppercase tracking-wide text-slate-400">Media Type</label>
          <select
            value={mediaType}
            onChange={(event) =>
              onMediaTypeChange(event.currentTarget.value as "all" | "live" | "vod" | "series")
            }
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <option value="all">All</option>
            <option value="live">Live TV</option>
            <option value="vod">Movies</option>
            <option value="series">TV Shows</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs uppercase tracking-wide text-slate-400">Search Categories</label>
          <input
            type="search"
            value={categoryQuery}
            onChange={(event) => onCategoryQueryChange(event.currentTarget.value)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="Filter categories"
          />
        </div>
      </div>
    </section>
  );
}

type ChannelDraft = {
  name: string;
  url: string;
  logo: string;
  group_name: string | null;
  media_type: "live" | "vod" | "series";
};

function ChannelImportForm({ onChannelAdded, notify, accounts }: ChannelImportFormProps) {
  const [formState, setFormState] = useState<ChannelDraft>({
    name: "",
    url: "",
    logo: "",
    group_name: null,
    media_type: "live",
  });
  const [accountId, setAccountId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!formState.name.trim() || !formState.url.trim()) {
        console.warn("[ChannelImportForm] Name and URL are required to add a channel.");
        notify({ tone: "error", message: "Channel name and URL are required." });
        return;
      }

      try {
        setIsSubmitting(true);
        await invoke("add_channel", {
          name: formState.name.trim(),
          url: formState.url.trim(),
          logo: formState.logo.trim(),
          group_name: formState.group_name ? formState.group_name.trim() : null,
          account_id: accountId,
          media_type: formState.media_type,
        });
        setFormState({
          name: "",
          url: "",
          logo: "",
          group_name: null,
          media_type: "live",
        });
        setAccountId(null);
        await Promise.resolve(onChannelAdded());
      } catch (error) {
        console.error("[ChannelImportForm] Failed to add channel", error);
        notify({ tone: "error", message: "Failed to add channel" });
      } finally {
        setIsSubmitting(false);
      }
    },
    [formState, notify, onChannelAdded],
  );

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <h2 className="text-base font-semibold text-slate-100">Manage Channels</h2>
      <p className="mt-1 text-slate-400">
        Add a custom IPTV channel to populate your library.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="channel-name" className="text-xs uppercase tracking-wide text-slate-400">
            Channel Name
          </label>
          <input
            id="channel-name"
            type="text"
            value={formState.name}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setFormState((prev) => ({ ...prev, name: value }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="e.g. Discovery HD"
            required
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="channel-group" className="text-xs uppercase tracking-wide text-slate-400">
            Group
          </label>
          <input
            id="channel-group"
            type="text"
            value={formState.group_name ?? ""}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setFormState((prev) => ({ ...prev, group_name: value || null }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="e.g. Documentary"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="channel-type" className="text-xs uppercase tracking-wide text-slate-400">
            Media Type
          </label>
          <select
            id="channel-type"
            value={formState.media_type}
            onChange={(event) =>
              setFormState((prev) => ({
                ...prev,
                media_type: event.currentTarget.value as "live" | "vod" | "series",
              }))
            }
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <option value="live">Live TV</option>
            <option value="vod">Movie</option>
            <option value="series">TV Show</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="channel-account" className="text-xs uppercase tracking-wide text-slate-400">
            Account (optional)
          </label>
          <select
            id="channel-account"
            value={accountId ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setAccountId(value ? Number(value) : null);
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <option value="">Unassigned</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} — {account.username}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="channel-url" className="text-xs uppercase tracking-wide text-slate-400">
            Stream URL
          </label>
          <input
            id="channel-url"
            type="url"
            value={formState.url}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setFormState((prev) => ({ ...prev, url: value }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="https://example.com/stream.m3u8"
            required
          />
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="channel-logo" className="text-xs uppercase tracking-wide text-slate-400">
            Logo URL
          </label>
          <input
            id="channel-logo"
            type="url"
            value={formState.logo}
            onChange={(event) => {
              const value = event.currentTarget?.value ?? "";
              setFormState((prev) => ({ ...prev, logo: value }));
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="https://example.com/logo.png"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 rounded-lg border border-primary/60 bg-primary/30 px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? "Adding..." : "Add Channel"}
          </button>
        </div>
      </form>
    </section>
  );
}

type FooterProps = {
  channelName: string;
  playback: PlaybackSnapshot;
};

function Footer({ channelName, playback }: FooterProps) {
  const statusLabel = formatPlaybackStatus(playback);
  return (
    <footer className="border-t border-slate-800 bg-slate-900/80 px-4 py-3 text-sm text-slate-300 backdrop-blur lg:px-6">
      Now Playing: <span className="font-semibold text-slate-100">{channelName}</span>
      <span className="mx-2 text-slate-600">•</span>
      Status: <span className="font-semibold text-slate-100">{statusLabel}</span>
    </footer>
  );
}

function formatPlaybackStatus(status: PlaybackSnapshot): string {
  const url = formatStreamUrl(status.url);
  switch (status.state) {
    case "playing":
      return url ? `Playing — ${url}` : "Playing";
    case "paused":
      return url ? `Paused — ${url}` : "Paused";
    case "stopped":
      return "Stopped";
    default:
      return "Idle — awaiting stream URL";
  }
}

function getPlaybackIndicatorColor(state: PlaybackSnapshot["state"]): string {
  switch (state) {
    case "playing":
      return "bg-emerald-400";
    case "paused":
      return "bg-amber-400";
    case "stopped":
      return "bg-rose-400";
    default:
      return "bg-slate-500";
  }
}

function formatStreamUrl(url?: string | null): string | undefined {
  if (!url) {
    return undefined;
  }
  return url.length > 48 ? `${url.slice(0, 45)}…` : url;
}

export default App;
