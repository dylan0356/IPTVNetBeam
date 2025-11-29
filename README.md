# IPTV Player (Tauri + React)

A desktop IPTV player prototype built with Tauri 2, React 19, Tailwind CSS, SQLite via `sqlx`, and an MPV playback worker.

## Prerequisites

- Node.js 18+ and Yarn 1.x (`corepack enable` recommended)
- Rust toolchain with `cargo` (via [rustup](https://rustup.rs))
- `libmpv` runtime (install with `brew install mpv` on macOS or the equivalent package for your platform)

## Install

```bash
yarn install
```

This pulls both frontend dependencies and the Rust CLI tools required by Tauri.

## Development

| Task | Command | Notes |
| ---- | ------- | ----- |
| React SPA only | `yarn dev` | Runs Vite on <http://localhost:1420>. Playback commands will fail without MPV. |
| Full Tauri app | `yarn tauri dev` | Builds the Rust backend, launches the desktop shell, and starts the Vite dev server. |

During the first run the app creates `channels.db` inside the Tauri app config directory and seeds nothing by default. Use the sidebar import button or the channel form to populate records.

## Verification

```bash
yarn tsc --noEmit   # Type-check the React code
cargo check         # Validate the Rust backend
```

## Building

```bash
yarn build          # Bundles the React frontend
yarn tauri build    # Produces a platform-specific desktop bundle
```

Built binaries target the default Tauri output directory (`src-tauri/target`).

## Channel Management

- Use the Xtream/XC import form to log in with your provider’s server URL, username, and password and pull your channel list into the app (uses `player_api.php?action=get_live_streams` and `get_live_categories`, plus user info for expiry).
- If your provider expects camelCase fields, both `server_url` and `serverUrl` / `username` and `userName` are sent.
- The import feedback shows the provider-reported expiry date when available.
- Accounts (server URL + username) are stored locally in SQLite; importing replaces channels for that account but preserves other accounts’ channels.
- Filters: account selector, media-type selector (live/vod/series), category search/list, channel search. The UI shows up to 500 matched channels at a time to keep performance smooth.
- Use the manual form below the player to add your own streams (name, URL, logo, and group).
- Each channel row exposes `Play` and `Delete`; playback buttons dispatch `play_channel`, `pause_channel`, `stop_channel`, and `set_volume` commands to the Rust MPV worker, with state updates delivered back to React via Tauri events (`playing`, `paused`, `stopped`).

## Troubleshooting

- If `yarn tauri dev` errors with “libmpv not found”, ensure MPV is installed and visible on your PATH/LD_LIBRARY_PATH.
- To reset the channel list, delete the generated `channels.db` file from your platform’s Tauri config directory (macOS: `~/Library/Application Support/com.dylanb.iptv-player/`).
