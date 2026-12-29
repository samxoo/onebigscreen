//! Uploaded photos and videos.
//!
//! Files live in a temporary directory for as long as the server runs.

use axum::body::Body;
use futures_util::StreamExt;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex, PoisonError};
use std::{env, fs, io};
use tokio::io::AsyncWriteExt;

/// How many files are kept. The oldest makes way for a new one.
const MAX_FILES: usize = 16;

/// Types a browser can only show, never run. SVG is left out because it can contain scripts.
static TYPES: LazyLock<Vec<&str>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("media-types.json")).expect("a JSON list of names")
});

pub struct Media {
    dir: PathBuf,
    max_bytes: u64,
    files: Mutex<VecDeque<(String, &'static str)>>,
}

#[derive(Debug)]
pub enum UploadError {
    WrongType,
    TooLarge,
    Interrupted,
    Disk(io::Error),
}

impl Media {
    pub fn new(max_bytes: u64) -> io::Result<Self> {
        let dir = env::temp_dir().join(format!("onebigscreen-{}", secret()));
        fs::create_dir(&dir)?;
        Ok(Self { dir, max_bytes, files: Mutex::default() })
    }

    /// Stores an upload and returns its id, which cannot be guessed.
    pub async fn save(&self, mime: &str, body: Body) -> Result<String, UploadError> {
        let mime = mime.split(';').next().unwrap_or_default().trim();
        let mime = *TYPES.iter().find(|t| **t == mime).ok_or(UploadError::WrongType)?;
        let id = secret();
        let path = self.dir.join(&id);
        if let Err(error) = self.write(&path, body).await {
            let _ = tokio::fs::remove_file(&path).await;
            return Err(error);
        }
        let oldest = {
            let mut files = self.files.lock().unwrap_or_else(PoisonError::into_inner);
            files.push_back((id.clone(), mime));
            if files.len() > MAX_FILES { files.pop_front() } else { None }
        };
        if let Some((oldest, _)) = oldest {
            let _ = tokio::fs::remove_file(self.dir.join(oldest)).await;
        }
        Ok(id)
    }

    async fn write(&self, path: &PathBuf, body: Body) -> Result<(), UploadError> {
        let mut file = tokio::fs::File::create(path).await.map_err(UploadError::Disk)?;
        let mut body = body.into_data_stream();
        let mut size = 0;
        while let Some(chunk) = body.next().await {
            let chunk = chunk.map_err(|_| UploadError::Interrupted)?;
            size += chunk.len() as u64;
            if size > self.max_bytes {
                return Err(UploadError::TooLarge);
            }
            file.write_all(&chunk).await.map_err(UploadError::Disk)?;
        }
        file.flush().await.map_err(UploadError::Disk)
    }

    /// Path and type of a file, if it is still there.
    pub fn find(&self, id: &str) -> Option<(PathBuf, &'static str)> {
        let files = self.files.lock().unwrap_or_else(PoisonError::into_inner);
        files.iter().find(|(known, _)| known == id).map(|(_, mime)| (self.dir.join(id), *mime))
    }
}

/// A name that nobody can guess.
fn secret() -> String {
    format!("{:032x}", u128::from_ne_bytes(crate::random()))
}

impl Drop for Media {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}
