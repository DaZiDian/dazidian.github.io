use axum::{
    extract::{Path, State},
    http::HeaderValue,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::{
    env, fs,
    net::SocketAddr,
    path::{Path as FsPath, PathBuf},
    sync::Arc,
};
use tokio_postgres::{Client, NoTls};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
struct AppState {
    content_path: Arc<PathBuf>,
    db: Option<Arc<Client>>,
}

fn json_response(value: Value, cache: &'static str) -> Response {
    let mut response = Json(value).into_response();
    response
        .headers_mut()
        .insert("cache-control", HeaderValue::from_static(cache));
    response
}

fn read_content(state: &AppState) -> Result<Value, String> {
    let text = fs::read_to_string(state.content_path.as_path())
        .map_err(|error| format!("read content: {error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("parse content: {error}"))
}

async fn read_database(client: &Client) -> Result<Value, String> {
    let post_rows = client
        .query(
            "select id, slug, title, content, excerpt, tags, status, published_on::text, read_minutes \
             from posts where status = 'published' order by published_on desc, id desc",
            &[],
        )
        .await
        .map_err(|error| format!("query posts: {error}"))?;
    let mut posts = Vec::with_capacity(post_rows.len());
    for row in post_rows {
        posts.push(json!({
            "id": row.get::<_, i64>(0),
            "slug": row.get::<_, String>(1),
            "title": row.get::<_, String>(2),
            "content": row.get::<_, String>(3),
            "excerpt": row.get::<_, String>(4),
            "tags": row.get::<_, Vec<String>>(5),
            "status": row.get::<_, String>(6),
            "date": row.get::<_, String>(7),
            "read": row.get::<_, i32>(8),
        }));
    }

    let message_rows = client
        .query(
            "select id, nickname, content, published_on::text from public_messages \
             order by published_on desc, id desc",
            &[],
        )
        .await
        .map_err(|error| format!("query messages: {error}"))?;
    let messages: Vec<Value> = message_rows
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, i64>(0),
                "nickname": row.get::<_, String>(1),
                "content": row.get::<_, String>(2),
                "date": row.get::<_, String>(3),
            })
        })
        .collect();

    let friend_rows = client
        .query(
            "select id, name, url, description, logo_url from friends \
             where status = 'approved' order by id",
            &[],
        )
        .await
        .map_err(|error| format!("query friends: {error}"))?;
    let friends: Vec<Value> = friend_rows
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, i64>(0),
                "name": row.get::<_, String>(1),
                "url": row.get::<_, String>(2),
                "desc": row.get::<_, String>(3),
                "logo": row.get::<_, String>(4),
            })
        })
        .collect();

    Ok(json!({ "posts": posts, "messages": messages, "friends": friends }))
}

async fn load_content(state: &AppState) -> Result<Value, String> {
    match &state.db {
        Some(client) => read_database(client).await,
        None => read_content(state),
    }
}

fn content_error(error: String) -> Response {
    (
        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({"error": "content_unavailable", "detail": error})),
    )
        .into_response()
}

async fn health() -> Response {
    json_response(
        json!({"ok": true, "service": "dazidian-api", "version": "0.1.0"}),
        "no-store",
    )
}

async fn content_handler(State(state): State<AppState>) -> Response {
    match load_content(&state).await {
        Ok(content) => json_response(content, "public, max-age=5"),
        Err(error) => content_error(error),
    }
}

async fn posts(State(state): State<AppState>) -> Response {
    match load_content(&state).await {
        Ok(content) => json_response(
            content.get("posts").cloned().unwrap_or_else(|| json!([])),
            "public, max-age=5",
        ),
        Err(error) => content_error(error),
    }
}

async fn post_by_slug(State(state): State<AppState>, Path(slug): Path<String>) -> Response {
    let content = match load_content(&state).await {
        Ok(content) => content,
        Err(error) => return content_error(error),
    };
    let post = content
        .get("posts")
        .and_then(Value::as_array)
        .and_then(|items| {
            items
                .iter()
                .find(|item| item.get("slug").and_then(Value::as_str) == Some(slug.as_str()))
        })
        .cloned();
    match post {
        Some(value) => json_response(value, "public, max-age=5"),
        None => (
            axum::http::StatusCode::NOT_FOUND,
            Json(json!({"error": "post_not_found", "slug": slug})),
        )
            .into_response(),
    }
}

async fn friends(State(state): State<AppState>) -> Response {
    match load_content(&state).await {
        Ok(content) => json_response(
            content
                .get("friends")
                .cloned()
                .unwrap_or_else(|| json!([])),
            "public, max-age=30",
        ),
        Err(error) => content_error(error),
    }
}

async fn messages(State(state): State<AppState>) -> Response {
    match load_content(&state).await {
        Ok(content) => json_response(
            content
                .get("messages")
                .cloned()
                .unwrap_or_else(|| json!([])),
            "public, max-age=5",
        ),
        Err(error) => content_error(error),
    }
}

fn default_content_path() -> PathBuf {
    if let Ok(raw) = env::var("CONTENT_PATH") {
        return PathBuf::from(raw);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/content.json")
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_env_filter("info").init();
    let content_path = default_content_path();
    let database_url = env::var("DATABASE_URL").ok().filter(|url| !url.trim().is_empty());
    if !FsPath::new(&content_path).exists() {
        if database_url.is_none() {
            panic!("content file not found: {}", content_path.display());
        }
        tracing::warn!(
            "content snapshot missing, using Postgres only: {}",
            content_path.display()
        );
    }
    let db = match database_url {
        Some(url) => {
            let (client, connection) = tokio_postgres::connect(&url, NoTls)
                .await
                .expect("connect postgres");
            tokio::spawn(async move {
                if let Err(error) = connection.await {
                    eprintln!("postgres connection error: {error}");
                }
            });
            Some(Arc::new(client))
        }
        None => None,
    };
    let using_postgres = db.is_some();
    let state = AppState {
        content_path: Arc::new(content_path.clone()),
        db,
    };
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/content", get(content_handler))
        .route("/api/posts", get(posts))
        .route("/api/posts/{slug}", get(post_by_slug))
        .route("/api/friends", get(friends))
        .route("/api/messages", get(messages))
        .layer(cors)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], 8787));
    tracing::info!(
        "dazidian-api listening on http://{addr} (content: {}, postgres: {})",
        content_path.display(),
        if using_postgres { "yes" } else { "no" }
    );
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind api port");
    axum::serve(listener, app).await.expect("serve api");
}
