//! `run_with_lookup` reads its settings from the lookup it is given, not from the process
//! environment: with a lookup that answers nothing the process refuses to start, whatever the
//! environment holds.

use std::process::ExitCode;

#[tokio::test]
async fn a_lookup_without_a_database_url_refuses_to_start() {
    let code = ls_server::run_with_lookup(|_| None, ls_control_plane::app::build).await;
    assert_eq!(code, ExitCode::FAILURE);
}
