use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use percent_encoding::{percent_decode_str, percent_encode, NON_ALPHANUMERIC};
use reqwest::Url;
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use tokio::sync::RwLock;
use uuid::Uuid;

#[derive(Clone)]
pub struct ProxyHandle {
    pub base_url: String,
    state: Arc<ProxyState>,
}

struct ProxyState {
    client: reqwest::Client,
    sessions: RwLock<HashMap<String, ProxySession>>,
}

#[derive(Clone)]
struct ProxySession {
    upstream: Url,
}

#[derive(Debug, serde::Deserialize)]
struct SegmentQuery {
    u: String,
}

pub async fn start_proxy_server() -> Result<ProxyHandle, String> {
    let client = reqwest::Client::new();
    let state = Arc::new(ProxyState {
        client,
        sessions: RwLock::new(HashMap::new()),
    });

    // Bind to a fixed local port to keep URLs predictable.
    let addr: SocketAddr = "127.0.0.1:17890"
        .parse()
        .map_err(|err| format!("Invalid proxy bind address: {err}"))?;

    let router = Router::new()
        .route("/playlist/:token", get(handle_playlist))
        .route("/segment/:token", get(handle_segment))
        .with_state(state.clone());

    let server_state = state.clone();
    tokio::spawn(async move {
        let listener = match tokio::net::TcpListener::bind(&addr).await {
            Ok(l) => l,
            Err(err) => {
                eprintln!("[proxy] failed to bind: {err}");
                return;
            }
        };
        if let Err(err) = axum::serve(listener, router).await {
            eprintln!("[proxy] server error: {err}");
        }
    });

    Ok(ProxyHandle {
        base_url: format!("http://{addr}"),
        state: server_state,
    })
}

pub async fn register_session(handle: &ProxyHandle, url: &str) -> Result<String, String> {
    let parsed = Url::parse(url).map_err(|err| format!("Invalid URL: {err}"))?;
    let token = Uuid::new_v4().to_string();

    {
        let mut sessions = handle.state.sessions.write().await;
        sessions.insert(token.clone(), ProxySession { upstream: parsed });
    }

    Ok(format!("{}/playlist/{}", handle.base_url, token))
}

async fn handle_playlist(
    State(state): State<Arc<ProxyState>>,
    Path(token): Path<String>,
) -> Result<Response, StatusCode> {
    let session = {
        let sessions = state.sessions.read().await;
        sessions
            .get(&token)
            .cloned()
            .ok_or(StatusCode::NOT_FOUND)?
    };

    let res = state
        .client
        .get(session.upstream.clone())
        .send()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;

    if !res.status().is_success() {
        return Err(StatusCode::BAD_GATEWAY);
    }

    let body = res
        .text()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;

    let rewritten = rewrite_playlist(&body, &session.upstream, &token, &state).unwrap_or(body);

    Ok(([(axum::http::header::CONTENT_TYPE, "application/vnd.apple.mpegurl")], rewritten).into_response())
}

async fn handle_segment(
    State(state): State<Arc<ProxyState>>,
    Path(token): Path<String>,
    Query(query): Query<SegmentQuery>,
) -> Result<Response, StatusCode> {
    {
        let sessions = state.sessions.read().await;
        if !sessions.contains_key(&token) {
            return Err(StatusCode::NOT_FOUND);
        }
    }

    let decoded = percent_decode_str(&query.u)
        .decode_utf8()
        .map_err(|_| StatusCode::BAD_REQUEST)?
        .to_string();

    let upstream_url = Url::parse(&decoded).map_err(|_| StatusCode::BAD_REQUEST)?;

    let res = state
        .client
        .get(upstream_url)
        .send()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?;

    if !res.status().is_success() {
        return Err(StatusCode::BAD_GATEWAY);
    }

    let status = res.status();
    let headers = res.headers().clone();
    let bytes = res.bytes().await.map_err(|_| StatusCode::BAD_GATEWAY)?;

    let mut builder = axum::http::Response::builder().status(status);
    if let Some(content_type) = headers.get(axum::http::header::CONTENT_TYPE) {
        builder = builder.header(axum::http::header::CONTENT_TYPE, content_type.clone());
    }
    builder
        .body(axum::body::Body::from(bytes))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn rewrite_playlist(
    body: &str,
    base: &Url,
    token: &str,
    _state: &ProxyState,
) -> Result<String, String> {
    let mut out = String::with_capacity(body.len());

    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.is_empty() {
            out.push_str(line);
            out.push('\n');
            continue;
        }

        let resolved = if let Ok(abs) = Url::parse(trimmed) {
            abs
        } else {
            base.join(trimmed).map_err(|err| err.to_string())?
        };

        let encoded = percent_encode(resolved.as_str().as_bytes(), NON_ALPHANUMERIC).to_string();
        let proxied = format!("/segment/{token}?u={encoded}");
        out.push_str(&proxied);
        out.push('\n');
    }

    Ok(out)
}
