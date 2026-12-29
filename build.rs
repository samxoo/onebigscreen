//! Lists every file under `web/`, so that the server can carry them all inside its own binary.

use std::path::{Path, PathBuf};
use std::{env, fs, io};

fn main() -> io::Result<()> {
    println!("cargo::rerun-if-changed=web");
    let web = Path::new(&env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("web");
    let mut files = Vec::new();
    collect(&web, &mut files)?;
    files.sort();
    let entries = files.iter().map(|file| {
        let name = file.strip_prefix(&web).unwrap().to_str().expect("file names are UTF-8");
        format!("    (\"/{}\", include_bytes!({file:?})),\n", name.replace('\\', "/"))
    });
    let list = format!("static FILES: &[(&str, &[u8])] = &[\n{}];\n", entries.collect::<String>());
    fs::write(Path::new(&env::var_os("OUT_DIR").unwrap()).join("files.rs"), list)
}

fn collect(dir: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            collect(&path, files)?;
        } else if !path.file_name().is_some_and(|name| name.as_encoded_bytes().starts_with(b".")) {
            files.push(path);
        }
    }
    Ok(())
}
