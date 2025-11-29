import { useCallback } from "react";

export type ChannelRecord = {
  id: number;
  name: string;
  url: string;
  logo: string;
  group_name: string | null;
  account_id?: number | null;
  account_name?: string | null;
  media_type?: string | null;
};

type CategoryOption = {
  name: string;
  count: number;
};

type ChannelListProps = {
  channels: ChannelRecord[];
  activeChannelId?: number;
  onChannelSelected?: (channel: ChannelRecord) => void;
  onChannelDeleted?: (channel: ChannelRecord) => void;
  onChannelPlay?: (channel: ChannelRecord) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  categoryQuery: string;
  onCategoryQueryChange: (value: string) => void;
  categories: CategoryOption[];
  selectedCategory: string | null;
  onSelectCategory: (name: string) => void;
  onClearCategory: () => void;
  accounts: Array<{ id: number; name: string; username: string }>;
  selectedAccountId: number | null;
  onSelectAccount: (id: number | null) => void;
  mediaType: "all" | "live" | "vod" | "series";
  onMediaTypeChange: (value: "all" | "live" | "vod" | "series") => void;
};

export function ChannelList({
  channels,
  activeChannelId,
  onChannelSelected,
  onChannelDeleted,
  onChannelPlay,
  searchQuery,
  onSearchChange,
  categoryQuery,
  onCategoryQueryChange,
  categories,
  selectedCategory,
  onSelectCategory,
  onClearCategory,
  accounts,
  selectedAccountId,
  onSelectAccount,
  mediaType,
  onMediaTypeChange,
}: ChannelListProps) {
  const handlePlay = useCallback(
    (channel: ChannelRecord) => {
      onChannelSelected?.(channel);
      onChannelPlay?.(channel);
    },
    [onChannelPlay, onChannelSelected],
  );

  return (
    <aside className="flex w-full flex-col border-b border-slate-800 bg-slate-950/70 backdrop-blur lg:w-80 lg:border-b-0 lg:border-r">
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-400">Channels</p>
          <h2 className="text-lg font-semibold text-slate-100">Channel List</h2>
        </div>
        <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
          {channels.length}
        </span>
      </div>
      <div className="space-y-3 px-4 pb-4">
        <div className="flex flex-col gap-2">
          <label className="text-[11px] uppercase tracking-wide text-slate-400">Search</label>
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.currentTarget.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="Search channels"
          />
        </div>
        <div className="flex flex-col gap-2">
          <label className="text-[11px] uppercase tracking-wide text-slate-400">Account</label>
          <select
            value={selectedAccountId ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              onSelectAccount(value ? Number(value) : null);
            }}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <option value="">All Accounts</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} — {account.username}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <label className="text-[11px] uppercase tracking-wide text-slate-400">Media Type</label>
          <select
            value={mediaType}
            onChange={(event) =>
              onMediaTypeChange(event.currentTarget.value as "all" | "live" | "vod" | "series")
            }
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <option value="all">All</option>
            <option value="live">Live TV</option>
            <option value="vod">Movies</option>
            <option value="series">TV Shows</option>
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wide text-slate-400">
            <span>Categories</span>
            <button
              type="button"
              onClick={onClearCategory}
              className="text-primary-200 hover:text-primary-100"
            >
              Clear
            </button>
          </div>
          <input
            type="search"
            value={categoryQuery}
            onChange={(event) => onCategoryQueryChange(event.currentTarget.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus-visible:border-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            placeholder="Search categories"
          />
          {categories.length > 10 && categoryQuery.trim().length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
              Too many categories to display. Start typing to filter.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {categories.map((category) => {
                const isActive = selectedCategory === category.name;
                return (
                  <button
                    key={category.name}
                    type="button"
                    onClick={() => onSelectCategory(category.name)}
                    className={[
                      "flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs transition",
                      isActive
                        ? "border-primary/60 bg-primary/20 text-primary-50"
                        : "border-slate-700 bg-slate-800/60 text-slate-100 hover:border-primary/40 hover:bg-primary/10",
                    ].join(" ")}
                  >
                    <span className="truncate">{category.name}</span>
                    <span className="text-[10px] text-slate-400">{category.count}</span>
                  </button>
                );
              })}
              {categories.length === 0 && (
                <div className="col-span-full rounded-lg border border-dashed border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
                  No categories found.
                </div>
              )}
            </div>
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
                    {channel.account_name && (
                      <span className="text-[11px] text-slate-500">{channel.account_name}</span>
                    )}
                    {channel.media_type && (
                      <span className="text-[10px] uppercase tracking-wide text-primary-200">
                        {channel.media_type}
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
            No channels available. Add a channel to get started.
          </li>
        )}
      </ul>
    </aside>
  );
}

export default ChannelList;
