use std::{env, path::PathBuf, process::Command};
fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    for path in [
        "../scripts/native-assets.cjs",
        "../games.json",
        "../core",
        "../build",
        "../dist",
        "../package.json",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let status = Command::new("node")
        .arg("../scripts/native-assets.cjs")
        .arg(out)
        .status()
        .expect("Node.js 26 is required to build the Vue assets");
    assert!(status.success(), "Windows helper build failed");
    tauri_build::build();
}
