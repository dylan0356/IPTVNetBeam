use mpv::MpvHandlerBuilder;
use serde::Serialize;
use std::{
    sync::mpsc::{self, Receiver, Sender},
    thread,
};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

#[derive(Debug)]
enum MpvCommand {
    Play {
        url: String,
        responder: oneshot::Sender<Result<(), String>>,
    },
    Pause {
        responder: oneshot::Sender<Result<(), String>>,
    },
    Stop {
        responder: oneshot::Sender<Result<(), String>>,
    },
    SetVolume {
        level: f32,
        responder: oneshot::Sender<Result<(), String>>,
    },
}

#[derive(Debug, Clone, Serialize)]
struct PlaybackEventPayload {
    url: Option<String>,
}

pub struct MpvManager {
    sender: Sender<MpvCommand>,
}

impl MpvManager {
    pub fn new(app_handle: AppHandle) -> Result<Self, String> {
        let (sender, receiver) = mpsc::channel::<MpvCommand>();
        let (init_tx, init_rx) = mpsc::channel::<Result<(), String>>();

        let thread_app_handle = app_handle.clone();
        let thread_sender = sender.clone();

        thread::Builder::new()
            .name(String::from("mpv-playback-loop"))
            .spawn(move || run_mpv_loop(thread_app_handle, receiver, init_tx))
            .map_err(|err| err.to_string())?;

        match init_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                sender: thread_sender,
            }),
            Ok(Err(err)) => Err(err),
            Err(err) => Err(format!("Failed to initialize mpv worker: {err}")),
        }
    }

    async fn send_command<F>(&self, make_command: F) -> Result<(), String>
    where
        F: FnOnce(oneshot::Sender<Result<(), String>>) -> MpvCommand,
    {
        let (responder, receiver) = oneshot::channel();

        self.sender
            .send(make_command(responder))
            .map_err(|err| format!("Failed to send command to playback worker: {err}"))?;

        receiver
            .await
            .map_err(|_| String::from("Playback worker dropped the response channel"))?
    }

    pub async fn play(&self, url: String) -> Result<(), String> {
        self.send_command(|responder| MpvCommand::Play { url, responder })
            .await
    }

    pub async fn pause(&self) -> Result<(), String> {
        self.send_command(|responder| MpvCommand::Pause { responder })
            .await
    }

    pub async fn stop(&self) -> Result<(), String> {
        self.send_command(|responder| MpvCommand::Stop { responder })
            .await
    }

    pub async fn set_volume(&self, level: f32) -> Result<(), String> {
        self.send_command(|responder| MpvCommand::SetVolume { level, responder })
            .await
    }
}

fn run_mpv_loop(
    app_handle: AppHandle,
    receiver: Receiver<MpvCommand>,
    init_notifier: mpsc::Sender<Result<(), String>>,
) {
    let mut builder = match MpvHandlerBuilder::new() {
        Ok(builder) => builder,
        Err(error) => {
            let _ = init_notifier.send(Err(format!("Failed to create mpv builder: {error}")));
            return;
        }
    };

    // Keep mpv alive without auto-closing the window.
    let _ = builder.set_option("idle", "yes");
    let _ = builder.set_option("force-window", "no");
    let _ = builder.set_option("keep-open", "yes");
    // Prevent mpv from creating its own window since rendering is currently handled separately.
    let _ = builder.set_option("vo", "gpu");

    let mut mpv = match builder.build() {
        Ok(player) => {
            let _ = init_notifier.send(Ok(()));
            player
        }
        Err(error) => {
            let _ = init_notifier.send(Err(format!("Failed to initialize mpv: {error}")));
            return;
        }
    };

    let mut current_url: Option<String> = None;

    for command in receiver {
        match command {
            MpvCommand::Play { url, responder } => {
                let result = mpv
                    .command(&["loadfile", &url])
                    .and_then(|_| mpv.set_property("pause", false))
                    .map_err(|err| format!("Failed to play channel: {err}"));

                if result.is_ok() {
                    current_url = Some(url.clone());
                    let _ = app_handle.emit("playing", PlaybackEventPayload { url: Some(url) });
                }

                let _ = responder.send(result);
            }
            MpvCommand::Pause { responder } => {
                let result = mpv
                    .set_property("pause", true)
                    .map_err(|err| format!("Failed to pause channel: {err}"));

                if result.is_ok() {
                    let _ = app_handle.emit(
                        "paused",
                        PlaybackEventPayload {
                            url: current_url.clone(),
                        },
                    );
                }

                let _ = responder.send(result);
            }
            MpvCommand::Stop { responder } => {
                let result = mpv
                    .command(&["stop"])
                    .map_err(|err| format!("Failed to stop channel: {err}"));

                if result.is_ok() {
                    let emit_payload = PlaybackEventPayload {
                        url: current_url.clone(),
                    };
                    let _ = app_handle.emit("stopped", emit_payload);
                    current_url = None;
                }

                let _ = responder.send(result);
            }
            MpvCommand::SetVolume { level, responder } => {
                let clamped = level.clamp(0.0, 100.0);
                let result = mpv
                    .set_property("volume", f64::from(clamped))
                    .map_err(|err| format!("Failed to set volume: {err}"));
                let _ = responder.send(result);
            }
        }
    }
}
