mod mpv_controller;
mod proxy;

use mpv_controller::MpvManager;
use proxy::{register_session as proxy_register_session, start_proxy_server, ProxyHandle};
use serde::{Deserialize, Serialize};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    FromRow, Row, SqlitePool,
};
use std::{collections::HashSet, fs, str::FromStr};
use reqwest::Url;
use tauri::{App, AppHandle, Manager, State};

const DATABASE_FILE: &str = "channels.db";

#[derive(Debug, Serialize, Deserialize, FromRow)]
struct Channel {
    id: i64,
    name: String,
    url: String,
    logo: String,
    #[serde(default)]
    group_name: Option<String>,
    #[serde(default)]
    account_id: Option<i64>,
    #[serde(default)]
    account_name: Option<String>,
    #[serde(default)]
    media_type: Option<String>,
}

#[derive(Debug, Serialize)]
struct ImportResult {
    inserted: usize,
    skipped: usize,
    total_remote: usize,
    expires_at: Option<i64>,
    account_status: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, FromRow)]
struct Account {
    id: i64,
    name: String,
    server_url: String,
    username: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    expires_at: Option<i64>,
}

#[tauri::command]
async fn create_proxy_session(proxy: State<'_, ProxyHandle>, url: String) -> Result<String, String> {
    proxy_register_session(&proxy, &url).await
}

#[derive(Debug, Deserialize)]
struct XtreamUserResponse {
    user_info: Option<XtreamUserInfo>,
}

#[derive(Debug, Deserialize)]
struct XtreamUserInfo {
    status: Option<String>,
    exp_date: Option<String>,
    _max_connections: Option<String>,
}

#[derive(Debug, Deserialize)]
struct XtreamLiveStream {
    name: String,
    stream_id: i64,
    stream_icon: Option<String>,
    category_id: Option<String>,
    container_extension: Option<String>,
}

#[derive(Debug, Deserialize)]
struct XtreamCategory {
    category_id: Option<String>,
    category_name: Option<String>,
}

#[tauri::command]
async fn play_channel(mpv: State<'_, MpvManager>, url: String) -> Result<(), String> {
    mpv.play(url).await
}

#[tauri::command]
async fn pause_channel(mpv: State<'_, MpvManager>) -> Result<(), String> {
    mpv.pause().await
}

#[tauri::command]
async fn stop_channel(mpv: State<'_, MpvManager>) -> Result<(), String> {
    mpv.stop().await
}

#[tauri::command]
async fn set_volume(mpv: State<'_, MpvManager>, level: f32) -> Result<(), String> {
    mpv.set_volume(level).await
}

#[tauri::command]
async fn get_channels(pool: State<'_, SqlitePool>) -> Result<Vec<Channel>, String> {
    sqlx::query_as::<_, Channel>(
        "
        SELECT
            c.id,
            c.name,
            c.url,
            c.logo,
            c.group_name,
            c.account_id,
            a.name as account_name,
            c.media_type
        FROM channels c
        LEFT JOIN accounts a ON c.account_id = a.id
        ORDER BY c.name ASC
        ",
    )
    .fetch_all(&*pool)
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn add_channel(
    pool: State<'_, SqlitePool>,
    name: String,
    url: String,
    logo: String,
    group_name: Option<String>,
    account_id: Option<i64>,
    media_type: Option<String>,
) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO channels (name, url, logo, group_name, account_id, media_type) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )
        .bind(name)
        .bind(url)
        .bind(logo)
        .bind(group_name)
        .bind(account_id)
        .bind(media_type.unwrap_or_else(|| "live".to_string()))
        .execute(&*pool)
        .await
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn delete_channel(pool: State<'_, SqlitePool>, id: i64) -> Result<(), String> {
    sqlx::query("DELETE FROM channels WHERE id = ?1")
        .bind(id)
        .execute(&*pool)
        .await
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn get_accounts(pool: State<'_, SqlitePool>) -> Result<Vec<Account>, String> {
    sqlx::query_as::<_, Account>(
        "SELECT id, name, server_url, username, status, expires_at FROM accounts ORDER BY name ASC",
    )
    .fetch_all(&*pool)
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn delete_account(pool: State<'_, SqlitePool>, id: i64) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|error| error.to_string())?;
    sqlx::query("DELETE FROM channels WHERE account_id = ?1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|error| error.to_string())?;
    sqlx::query("DELETE FROM accounts WHERE id = ?1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|error| error.to_string())?;
    tx.commit().await.map_err(|error| error.to_string())?;
    Ok(())
}

fn normalize_server_url(input: &str) -> String {
    let trimmed = input.trim().trim_end_matches('/');
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

async fn fetch_xtream_streams(
    server_url: &str,
    username: &str,
    password: &str,
) -> Result<(Vec<XtreamLiveStream>, Url), String> {
    let normalized = normalize_server_url(server_url);
    let base_url = Url::parse(&normalized)
        .map_err(|err| format!("Invalid server URL: {err}"))?;

    let mut api_url = base_url.clone();
    api_url.set_path("player_api.php");
    api_url.set_query(None);
    api_url
        .query_pairs_mut()
        .append_pair("username", username)
        .append_pair("password", password)
        .append_pair("action", "get_live_streams");

    let client = reqwest::Client::new();
    let response = client
        .get(api_url)
        .send()
        .await
        .map_err(|err| format!("Failed to call Xtream API: {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Xtream API returned HTTP {}",
            response.status().as_u16()
        ));
    }

    let parsed: serde_json::Value = response
        .json()
        .await
        .map_err(|err| format!("Failed to parse Xtream response: {err}"))?;

    // Some providers return a bare array for get_live_streams; others wrap in { live_streams: [...] }
    let streams_value = if parsed.is_array() {
        parsed
    } else {
        parsed
            .get("live_streams")
            .cloned()
            .unwrap_or(serde_json::Value::Array(vec![]))
    };

    let streams: Vec<XtreamLiveStream> = serde_json::from_value(streams_value).unwrap_or_default();
    Ok((streams, base_url))
}

async fn fetch_xtream_live_categories(
    server_url: &str,
    username: &str,
    password: &str,
) -> Result<Vec<XtreamCategory>, String> {
    let normalized = normalize_server_url(server_url);
    let mut api_url = Url::parse(&normalized)
        .map_err(|err| format!("Invalid server URL: {err}"))?;
    api_url.set_path("player_api.php");
    api_url.set_query(None);
    api_url
        .query_pairs_mut()
        .append_pair("username", username)
        .append_pair("password", password)
        .append_pair("action", "get_live_categories");

    let client = reqwest::Client::new();
    let response = client
        .get(api_url)
        .send()
        .await
        .map_err(|err| format!("Failed to call Xtream API (categories): {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Xtream API (categories) returned HTTP {}",
            response.status().as_u16()
        ));
    }

    let parsed: serde_json::Value = response
        .json()
        .await
        .map_err(|err| format!("Failed to parse Xtream categories: {err}"))?;

    // Categories typically return as an array
    let categories: Vec<XtreamCategory> = if parsed.is_array() {
        serde_json::from_value(parsed).unwrap_or_default()
    } else {
        serde_json::from_value(
            parsed
                .get("categories")
                .cloned()
                .unwrap_or(serde_json::Value::Array(vec![])),
        )
        .unwrap_or_default()
    };

    Ok(categories)
}

async fn fetch_xtream_user(
    server_url: &str,
    username: &str,
    password: &str,
) -> Result<Option<XtreamUserInfo>, String> {
    let normalized = normalize_server_url(server_url);
    let mut api_url = Url::parse(&normalized)
        .map_err(|err| format!("Invalid server URL: {err}"))?;
    api_url.set_path("player_api.php");
    api_url.set_query(None);
    api_url
        .query_pairs_mut()
        .append_pair("username", username)
        .append_pair("password", password);

    let client = reqwest::Client::new();
    let response = client
        .get(api_url)
        .send()
        .await
        .map_err(|err| format!("Failed to call Xtream API (user info): {err}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Xtream API (user info) returned HTTP {}",
            response.status().as_u16()
        ));
    }

    let parsed: XtreamUserResponse = response
        .json()
        .await
        .map_err(|err| format!("Failed to parse Xtream user response: {err}"))?;

    Ok(parsed.user_info)
}

#[tauri::command]
async fn import_xtream_account(
    pool: State<'_, SqlitePool>,
    server_url: String,
    username: String,
    password: String,
    account_name: Option<String>,
) -> Result<ImportResult, String> {
    let username = username.trim().to_string();
    let password = password.trim().to_string();

    if username.is_empty() || password.is_empty() {
        return Err(String::from("Username and password are required"));
    }

    let user_info = fetch_xtream_user(&server_url, &username, &password).await?;
    let (streams, base_url) = fetch_xtream_streams(&server_url, &username, &password).await?;
    let categories = fetch_xtream_live_categories(&server_url, &username, &password).await?;
    let total_remote = streams.len();
    let expires_at = user_info
        .as_ref()
        .and_then(|info| info.exp_date.as_ref())
        .and_then(|raw| raw.parse::<i64>().ok());
    let account_status = user_info.as_ref().and_then(|info| info.status.clone());
    let category_lookup: std::collections::HashMap<String, String> = categories
        .into_iter()
        .filter_map(|cat| {
            let id = cat.category_id?;
            let name = cat.category_name.unwrap_or_else(|| "Uncategorised".to_string());
            Some((id, name))
        })
        .collect();

    // Upsert account (by server_url + username)
    let account_id: i64 = {
        let display_name = account_name
            .as_ref()
            .and_then(|s| {
                let trimmed = s.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.to_string())
                }
            })
            .unwrap_or_else(|| "Account".to_string());
        let result = sqlx::query(
            "
            INSERT INTO accounts (name, server_url, username, password, status, expires_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(server_url, username) DO UPDATE SET
              password=excluded.password,
              status=excluded.status,
              expires_at=excluded.expires_at,
              name=excluded.name
            RETURNING id;
            ",
        )
        .bind(display_name)
        .bind(&server_url)
        .bind(&username)
        .bind(&password)
        .bind(account_status.clone())
        .bind(expires_at)
        .fetch_one(&*pool)
        .await
        .map_err(|error| error.to_string())?;
        result.get::<i64, _>("id")
    };

    // Clear previous channels for this account to avoid bloat/duplicates
    sqlx::query("DELETE FROM channels WHERE account_id = ?1")
        .bind(account_id)
        .execute(&*pool)
        .await
        .map_err(|error| error.to_string())?;

    let mut existing_urls: HashSet<String> = sqlx::query("SELECT url FROM channels")
        .fetch_all(&*pool)
        .await
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|row| row.get::<String, _>("url"))
        .collect();

    let mut tx = pool.begin().await.map_err(|error| error.to_string())?;
    let mut inserted = 0usize;
    let mut skipped = 0usize;

    for stream in streams {
        let mut live_url = base_url.clone();
        let ext = stream
            .container_extension
            .as_deref()
            .filter(|ext| !ext.is_empty())
            .unwrap_or("ts");
        live_url.set_path(&format!(
            "live/{}/{}/{}.{}",
            username, password, stream.stream_id, ext
        ));
        live_url.set_query(None);
        let stream_url = live_url.to_string();

        if existing_urls.contains(&stream_url) {
            skipped += 1;
            continue;
        }

        let logo = stream.stream_icon.clone().unwrap_or_default();
        let group_name = stream
            .category_id
            .as_ref()
            .and_then(|id| category_lookup.get(id).cloned())
            .or_else(|| stream.category_id.clone());

        let insert_result = sqlx::query(
            "INSERT INTO channels (name, url, logo, group_name, account_id, media_type) VALUES (?1, ?2, ?3, ?4, ?5, 'live')",
        )
        .bind(stream.name.clone())
        .bind(stream_url.clone())
        .bind(logo)
        .bind(group_name)
        .bind(account_id)
        .execute(&mut *tx)
        .await;

        match insert_result {
            Ok(_) => {
                inserted += 1;
                existing_urls.insert(stream_url);
            }
            Err(error) => {
                skipped += 1;
                eprintln!("[import_xtream_account] Failed to insert channel: {error}");
            }
        }
    }

    tx.commit().await.map_err(|error| error.to_string())?;

    Ok(ImportResult {
        inserted,
        skipped,
        total_remote,
        expires_at,
        account_status,
    })
}

fn initialize_database(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let paths = app.handle().path();
    let config_dir = paths.app_config_dir()?;

    fs::create_dir_all(&config_dir)?;
    let db_path = config_dir.join(DATABASE_FILE);

    let connect_options =
        SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.to_string_lossy()))?
            .create_if_missing(true);

    let pool = tauri::async_runtime::block_on(
        SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(connect_options),
    )?;

    tauri::async_runtime::block_on(
        sqlx::query(
            "
        CREATE TABLE IF NOT EXISTS channels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            url TEXT NOT NULL,
            logo TEXT NOT NULL DEFAULT '',
            group_name TEXT,
            account_id INTEGER,
            media_type TEXT NOT NULL DEFAULT 'live'
        );
        ",
        )
        .execute(&pool),
    )?;

    // Accounts table for Xtream/XC credentials
    tauri::async_runtime::block_on(
        sqlx::query(
            "
        CREATE TABLE IF NOT EXISTS accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL DEFAULT 'Account',
            server_url TEXT NOT NULL,
            username TEXT NOT NULL,
            password TEXT NOT NULL,
            status TEXT,
            expires_at INTEGER,
            UNIQUE(server_url, username)
        );
        ",
        )
        .execute(&pool),
    )?;

    // Attempt to add account_id column if it doesn't exist (older DBs)
    tauri::async_runtime::block_on(async {
        let has_column: bool = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('channels') WHERE name = 'account_id';",
        )
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
            > 0;
        if !has_column {
            let _ = sqlx::query("ALTER TABLE channels ADD COLUMN account_id INTEGER;")
                .execute(&pool)
                .await;
        }

        let has_media_type: bool = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('channels') WHERE name = 'media_type';",
        )
        .fetch_one(&pool)
        .await
        .unwrap_or(0)
            > 0;
        if !has_media_type {
            let _ = sqlx::query(
                "ALTER TABLE channels ADD COLUMN media_type TEXT NOT NULL DEFAULT 'live';",
            )
            .execute(&pool)
            .await;
        }
    });

    app.manage(pool);
    Ok(())
}

fn initialize_mpv(app_handle: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let manager = MpvManager::new(app_handle.clone())
        .map_err(|err| std::io::Error::new(std::io::ErrorKind::Other, err))?;
    app_handle.manage(manager);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            initialize_database(app)?;
            let app_handle = app.app_handle();
            initialize_mpv(&app_handle)?;
            let proxy = match tauri::async_runtime::block_on(start_proxy_server()) {
                Ok(p) => p,
                Err(err) => {
                    let setup_err: Box<dyn std::error::Error + Send + Sync> = Box::new(
                        std::io::Error::new(std::io::ErrorKind::Other, format!("Proxy error: {err}")),
                    );
                    return Err(setup_err);
                }
            };
            app.manage(proxy);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            play_channel,
            pause_channel,
            stop_channel,
            set_volume,
            get_channels,
            add_channel,
            delete_channel,
            create_proxy_session,
            get_accounts,
            delete_account,
            import_xtream_account
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
