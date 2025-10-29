import { FormEvent, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/tauri";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import ChannelList, {
  CHANNEL_IMPORT_PRESET,
  type ChannelRecord,
  type ChannelSeed,
} from "./components/ChannelList";

type PlaybackControl = {
  id: "volume" | "fullscreen";
  label: string;
  icon: ReactNode;
};

type PlaybackCommand = "play_channel" | "pause_channel" | "stop_channel";

type PlaybackSnapshot = {
  state: "idle" | "playing" | "paused" | "stopped";
  url?: string | null;
};

type PlaybackEventPayload = {
  url?: string | null;
};

const PLACEHOLDER_POSTER =
  "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%20640%20360'%20fill='none'%3E%3Crect%20width='640'%20height='360'%20rx='28'%20fill='%231f2937'/%3E%3Crect%20x='40'%20y='52'%20width='560'%20height='256'%20rx='24'%20fill='%23111a27'/%3E%3Cpath%20d='M272%20140l96%2040-96%2040V140Z'%20fill='%232563eb'/%3E%3Ctext%20x='50%25'%20y='310'%20fill='%23e2e8f0'%20font-size='28'%20font-family='system-ui'%20text-anchor='middle'%3ENo%20Stream%20Loaded%3C/text%3E%3C/svg%3E";

const playbackControls: PlaybackControl[] = [
  { id: "volume", label: "Volume", icon: createVolumeIcon() },
  { id: "fullscreen", label: "Fullscreen", icon: createFullscreenIcon() },
];

function App() {
  const [channels, setChannels] = useState<ChannelRecord[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackSnapshot>({ state: "idle" });

  const selectedChannel = useMemo(
    () => channels.find((channel) => channel.id === selectedChannelId),
    [channels, selectedChannelId],
  );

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
    } finally {
      setIsLoading(false);
    }
  }, [selectedChannelId]);

  useEffect(() => {
    void refreshChannels();
  }, [refreshChannels]);

  useEffect(() => {
    let active = true;
    const unlistenFns: UnlistenFn[] = [];

    const attach = async (eventName: string, state: PlaybackSnapshot["state"]) => {
      const unlisten = await listen<PlaybackEventPayload>(eventName, (event) => {
        if (!active) {
          return;
        }
        const payload = event.payload;
        setPlaybackStatus({
          state,
          url: payload?.url ?? null,
        });
      });

      if (!active) {
        unlisten();
        return;
      }

      unlistenFns.push(unlisten);
    };

    void (async () => {
      await attach("playing", "playing");
      await attach("paused", "paused");
      await attach("stopped", "stopped");
    })();

    return () => {
      active = false;
      unlistenFns.forEach((unlisten) => unlisten());
    };
  }, []);

  const handleImportSamples = useCallback(async () => {
    try {
      setIsLoading(true);
      await Promise.all(
        CHANNEL_IMPORT_PRESET.map((channel) =>
          invoke("add_channel", {
            name: channel.name,
            url: channel.url,
            logo: channel.logo,
            group_name: channel.group_name,
          }),
        ),
      );
      await refreshChannels();
    } catch (error) {
      console.error("[App] Failed to import sample channels", error);
    } finally {
      setIsLoading(false);
    }
  }, [refreshChannels]);

  const handleDeleteChannel = useCallback(
    async (channel: ChannelRecord) => {
      try {
        setIsLoading(true);
        await invoke("delete_channel", { id: channel.id });
        await refreshChannels();
      } catch (error) {
        console.error("[App] Failed to delete channel", error);
      } finally {
        setIsLoading(false);
      }
    },
    [refreshChannels],
  );

  return (
    <div className="flex min-h-screen flex-col bg-slate-900/95 text-slate-100 lg:flex-row">
      <ChannelList
        channels={channels}
        activeChannelId={selectedChannel?.id}
        onChannelSelected={(channel) => setSelectedChannelId(channel.id)}
        onChannelDeleted={handleDeleteChannel}
        onImportSample={channels.length === 0 ? handleImportSamples : undefined}
      />

      <div className="flex flex-1 flex-col">
        <TopBar channel={selectedChannel} isLoading={isLoading} playback={playbackStatus} />
        <main className="flex-1 space-y-6 overflow-y-auto p-4 lg:p-6">
          <VideoPlayer channel={selectedChannel} playback={playbackStatus} />
          <ChannelImportForm onChannelAdded={refreshChannels} preset={CHANNEL_IMPORT_PRESET} />
        </main>
        <Footer
          channelName={selectedChannel?.name ?? "Unknown Channel"}
          playback={playbackStatus}
        />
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

  const sendCommand = useCallback(
    async (command: PlaybackCommand, args?: Record<string, unknown>) => {
      try {
        const result = await invoke(command, args);
        console.info(`[Tauri] ${command} succeeded`, { args, result });
      } catch (error) {
        console.error(`[Tauri] ${command} failed`, error);
      }
    },
    [],
  );

  const handlePlay = useCallback(
    () => {
      if (!channel?.url) {
        console.warn("[TopBar] No channel URL available for play_channel");
        return;
      }
      void sendCommand("play_channel", { url: channel.url });
    },
    [channel?.url, sendCommand],
  );

  const handlePause = useCallback(() => sendCommand("pause_channel"), [sendCommand]);

  const handleStop = useCallback(() => sendCommand("stop_channel"), [sendCommand]);

  const handleControl = (controlId: PlaybackControl["id"]) => {
    console.info(`[Playback] ${controlId} pressed for ${channelName}`);
  };

  const playbackButtonClass =
    "flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-medium text-slate-200 shadow-inner transition hover:border-primary/70 hover:bg-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60";

  return (
    <header className="flex flex-col gap-4 border-b border-slate-800 bg-slate-900/80 px-4 py-4 backdrop-blur lg:flex-row lg:items-center lg:justify-between lg:px-6">
      <div>
        <p className="text-xs uppercase tracking-wide text-slate-400">Now Streaming</p>
        <h1 className="text-xl font-semibold text-slate-100">{channelName}</h1>
        <p className="text-xs text-slate-400">Status: {statusLabel}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handlePlay}
          className={playbackButtonClass}
          disabled={!channel?.url || isLoading}
        >
          <span className="h-5 w-5 text-primary-foreground" aria-hidden="true">
            {createPlayIcon()}
          </span>
          <span>Play</span>
        </button>
        <button
          type="button"
          onClick={handlePause}
          className={playbackButtonClass}
          disabled={isLoading}
        >
          <span className="h-5 w-5 text-primary-foreground" aria-hidden="true">
            {createPauseIcon()}
          </span>
          <span>Pause</span>
        </button>
        <button
          type="button"
          onClick={handleStop}
          className={playbackButtonClass}
          disabled={isLoading}
        >
          <span className="h-5 w-5 text-primary-foreground" aria-hidden="true">
            {createStopIcon()}
          </span>
          <span>Stop</span>
        </button>
        {playbackControls.map((control) => (
          <button
            key={control.id}
            type="button"
            onClick={() => handleControl(control.id)}
            className={playbackButtonClass}
          >
            <span className="h-5 w-5 text-primary-foreground" aria-hidden="true">
              {control.icon}
            </span>
            <span>{control.label}</span>
          </button>
        ))}
      </div>
    </header>
  );
}

type VideoPlayerProps = {
  channel?: ChannelRecord;
  playback: PlaybackSnapshot;
};

function VideoPlayer({ channel, playback }: VideoPlayerProps) {
  const channelName = channel?.name ?? "Unknown Channel";
  const playbackLabel = formatPlaybackStatus(playback);
  const indicatorColor = getPlaybackIndicatorColor(playback.state);
  const badgeLabel = (() => {
    switch (playback.state) {
      case "playing":
        return "Live";
      case "paused":
        return "Paused";
      case "stopped":
        return "Stopped";
      default:
        return "Idle";
    }
  })();

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950 shadow-lg">
        <img
          src={PLACEHOLDER_POSTER}
          alt={`Placeholder for ${channelName}`}
          className="h-full w-full object-cover"
        />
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
  preset: ChannelSeed[];
};

function ChannelImportForm({ onChannelAdded, preset }: ChannelImportFormProps) {
  const [formState, setFormState] = useState<ChannelSeed>({
    name: "",
    url: "",
    logo: "",
    group_name: null,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!formState.name.trim() || !formState.url.trim()) {
        console.warn("[ChannelImportForm] Name and URL are required to add a channel.");
        return;
      }

      try {
        setIsSubmitting(true);
        await invoke("add_channel", {
          name: formState.name.trim(),
          url: formState.url.trim(),
          logo: formState.logo.trim(),
          group_name: formState.group_name ? formState.group_name.trim() : null,
        });
        setFormState({
          name: "",
          url: "",
          logo: "",
          group_name: null,
        });
        await Promise.resolve(onChannelAdded());
      } catch (error) {
        console.error("[ChannelImportForm] Failed to add channel", error);
      } finally {
        setIsSubmitting(false);
      }
    },
    [formState, onChannelAdded],
  );

  const applyPreset = useCallback((seed: ChannelSeed) => {
    setFormState({
      name: seed.name,
      url: seed.url,
      logo: seed.logo,
      group_name: seed.group_name,
    });
  }, []);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-inner">
      <h2 className="text-base font-semibold text-slate-100">Manage Channels</h2>
      <p className="mt-1 text-slate-400">
        Add a custom IPTV channel or apply one of the presets below to populate your library.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {preset.map((seed) => (
          <button
            key={seed.url}
            type="button"
            onClick={() => applyPreset(seed)}
            className="rounded-md border border-slate-700 bg-slate-800/60 px-3 py-1 text-xs font-medium text-slate-200 transition hover:border-primary/60 hover:bg-primary/20"
          >
            Use {seed.name}
          </button>
        ))}
      </div>
      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="channel-name" className="text-xs uppercase tracking-wide text-slate-400">
            Channel Name
          </label>
          <input
            id="channel-name"
            type="text"
            value={formState.name}
            onChange={(event) =>
              setFormState((prev) => ({ ...prev, name: event.currentTarget.value }))
            }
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
            onChange={(event) =>
              setFormState((prev) => ({ ...prev, group_name: event.currentTarget.value || null }))
            }
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="e.g. Documentary"
          />
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="channel-url" className="text-xs uppercase tracking-wide text-slate-400">
            Stream URL
          </label>
          <input
            id="channel-url"
            type="url"
            value={formState.url}
            onChange={(event) =>
              setFormState((prev) => ({ ...prev, url: event.currentTarget.value }))
            }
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
            onChange={(event) =>
              setFormState((prev) => ({ ...prev, logo: event.currentTarget.value }))
            }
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

function createPlayIcon() {
  return (
    <svg
      className="h-full w-full"
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-hidden="true"
    >
      <path d="M7 5.337c0-.771.83-1.256 1.5-.864l9 4.663a1 1 0 0 1 0 1.749l-9 4.662A1 1 0 0 1 7 14.586V5.337Z" />
    </svg>
  );
}

function createPauseIcon() {
  return (
    <svg
      className="h-full w-full"
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-hidden="true"
    >
      <path d="M8 5a1 1 0 0 1 1 1v12a1 1 0 0 1-2 0V6a1 1 0 0 1 1-1Zm8 0a1 1 0 0 1 1 1v12a1 1 0 0 1-2 0V6a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

function createStopIcon() {
  return (
    <svg
      className="h-full w-full"
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-hidden="true"
    >
      <path d="M6 6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6Z" />
    </svg>
  );
}

function createVolumeIcon() {
  return (
    <svg
      className="h-full w-full"
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-hidden="true"
    >
      <path d="M4.5 10.5a1.5 1.5 0 0 0 0 3h1.707l2.853 2.854A.5.5 0 0 0 10 16V8a.5.5 0 0 0-.84-.36L6.207 10.5H4.5Zm11.55-3.692a1 1 0 1 1 1.4-1.43 8 8 0 0 1 0 11.244 1 1 0 0 1-1.4-1.43 6 6 0 0 0 0-8.384Zm-2.8 2.79a1 1 0 0 1 1.4-1.43 4 4 0 0 1 0 5.664 1 1 0 0 1-1.4-1.43 2 2 0 0 0 0-2.804Z" />
    </svg>
  );
}

function createFullscreenIcon() {
  return (
    <svg
      className="h-full w-full"
      viewBox="0 0 24 24"
      fill="currentColor"
      role="img"
      aria-hidden="true"
    >
      <path d="M5 5a1 1 0 0 1 1-1h4a1 1 0 1 1 0 2H7v3a1 1 0 1 1-2 0V5Zm13 0v4a1 1 0 1 1-2 0V6h-3a1 1 0 1 1 0-2h4a1 1 0 0 1 1 1Zm0 14a1 1 0 0 0 1-1v-4a1 1 0 1 0-2 0v3h-3a1 1 0 1 0 0 2h4Zm-12-4a1 1 0 0 0-2 0v4a1 1 0 0 0 1 1h4a1 1 0 1 0 0-2H6v-3Z" />
    </svg>
  );
}

export default App;
