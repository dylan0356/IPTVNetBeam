import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/tauri";

export type ChannelRecord = {
  id: number;
  name: string;
  url: string;
  logo: string;
  group_name: string | null;
};

export type ChannelSeed = {
  name: string;
  url: string;
  logo: string;
  group_name: string | null;
};

export const CHANNEL_IMPORT_PRESET: ChannelSeed[] = [
  {
    name: "Global News 24",
    url: "https://example.com/streams/global-news.m3u8",
    logo: "https://dummyimage.com/64x64/2563eb/0f172a.png&text=GN",
    group_name: "News",
  },
  {
    name: "Retro Cinema",
    url: "https://example.com/streams/retro-cinema.m3u8",
    logo: "https://dummyimage.com/64x64/22d3ee/0f172a.png&text=RC",
    group_name: "Movies",
  },
  {
    name: "Sports Arena HD",
    url: "https://example.com/streams/sports-arena.m3u8",
    logo: "https://dummyimage.com/64x64/f97316/0f172a.png&text=SA",
    group_name: "Sports",
  },
  {
    name: "Lo-Fi Lounge",
    url: "https://example.com/streams/lofi-lounge.m3u8",
    logo: "https://dummyimage.com/64x64/22c55e/0f172a.png&text=LL",
    group_name: "Music",
  },
  {
    name: "Kids Club",
    url: "https://example.com/streams/kids-club.m3u8",
    logo: "https://dummyimage.com/64x64/facc15/0f172a.png&text=KC",
    group_name: "Family",
  },
];

type ChannelListProps = {
  channels: ChannelRecord[];
  activeChannelId?: number;
  onChannelSelected?: (channel: ChannelRecord) => void;
  onChannelDeleted?: (channel: ChannelRecord) => void;
  onImportSample?: () => void;
};

export function ChannelList({
  channels,
  activeChannelId,
  onChannelSelected,
  onChannelDeleted,
  onImportSample,
}: ChannelListProps) {
  const handlePlay = useCallback(
    async (channel: ChannelRecord) => {
      try {
        const result = await invoke("play_channel", { url: channel.url });
        console.info(`[ChannelList] play_channel dispatched`, { channel, result });
        onChannelSelected?.(channel);
      } catch (error) {
        console.error(`[ChannelList] Failed to play channel`, { channel, error });
      }
    },
    [onChannelSelected],
  );

  return (
    <aside className="flex w-full flex-col border-b border-slate-800 bg-slate-950/70 backdrop-blur lg:w-80 lg:border-b-0 lg:border-r">
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-400">Channels</p>
          <h2 className="text-lg font-semibold text-slate-100">Channel List</h2>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
            {channels.length}
          </span>
          {onImportSample && (
            <button
              type="button"
              onClick={onImportSample}
              className="rounded-lg border border-primary/60 bg-primary/25 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-primary-foreground/90 transition hover:bg-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              Import Samples
            </button>
          )}
        </div>
      </div>
      <ul className="flex-1 space-y-2 overflow-y-auto px-4 pb-6 lg:max-h-[calc(100vh-5.25rem)]">
        {channels.map((channel) => {
          const isActive = channel.id === activeChannelId;
          return (
            <li key={channel.id}>
              <div
                className={[
                  "flex items-center gap-3 rounded-xl border px-3 py-3 transition-colors",
                  isActive
                    ? "border-primary/60 bg-primary/15 ring-2 ring-primary/40"
                    : "border-transparent bg-slate-800/50 hover:border-slate-700 hover:bg-slate-800",
                ].join(" ")}
              >
                <button
                  type="button"
                  onClick={() => onChannelSelected?.(channel)}
                  className="flex flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                  <img
                    src={channel.logo}
                    alt={`${channel.name} logo`}
                    className="h-12 w-12 flex-shrink-0 rounded-lg border border-slate-700 object-cover"
                  />
                  <div className="flex flex-col">
                    <span className="text-sm font-semibold text-slate-100">{channel.name}</span>
                    {channel.group_name && (
                      <span className="text-xs uppercase tracking-wide text-slate-400">
                        {channel.group_name}
                      </span>
                    )}
                  </div>
                </button>
                <div className="flex flex-col items-end gap-1">
                  <button
                    type="button"
                    onClick={() => handlePlay(channel)}
                    className="rounded-lg border border-primary/60 bg-primary/30 px-3 py-1 text-xs font-semibold text-primary-foreground transition hover:bg-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                  >
                    Play
                  </button>
                  {onChannelDeleted && (
                    <button
                      type="button"
                      onClick={() => onChannelDeleted(channel)}
                      className="text-[10px] font-medium uppercase tracking-wide text-red-300/80 transition hover:text-red-200"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
        {channels.length === 0 && (
          <li className="rounded-xl border border-dashed border-slate-700 bg-slate-900/60 px-4 py-6 text-center text-sm text-slate-400">
            No channels available. Use the import button or add a channel to get started.
          </li>
        )}
      </ul>
    </aside>
  );
}

export default ChannelList;
