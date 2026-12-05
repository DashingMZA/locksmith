use std::process::ExitCode;

#[tokio::main]
async fn main() -> ExitCode {
    ls_server::run(ls_control_plane::app::build).await
}
