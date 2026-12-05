use std::process::ExitCode;

use ls_control_plane::{app, server};

#[tokio::main]
async fn main() -> ExitCode {
    server::run(app::build).await
}
