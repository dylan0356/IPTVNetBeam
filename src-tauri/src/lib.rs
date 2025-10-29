mod mpv_controller;

use mpv_controller::MpvManager;
use serde::{Deserialize, Serialize};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    FromRow, SqlitePool,
};
use std::{fs, str::FromStr};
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
        "SELECT id, name, url, logo, group_name FROM channels ORDER BY name ASC",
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
) -> Result<(), String> {
    sqlx::query("INSERT INTO channels (name, url, logo, group_name) VALUES (?1, ?2, ?3, ?4)")
        .bind(name)
        .bind(url)
        .bind(logo)
        .bind(group_name)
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
            group_name TEXT
        );
        ",
        )
        .execute(&pool),
    )?;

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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            play_channel,
            pause_channel,
            stop_channel,
            set_volume,
            get_channels,
            add_channel,
            delete_channel
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
