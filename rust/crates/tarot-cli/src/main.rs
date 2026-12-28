use std::path::PathBuf;
use std::process::ExitCode;
use tarot_protocol::permissions::{Capability, Effect, PermissionScope, PermissionScopeId};
use tarot_sdd::spec_service::list_workspace_specs;
use tarot_security::policy_engine::{
    EvaluationOptions, ShellEvaluationResult, evaluate_capability, evaluate_shell_command,
    tarot_invariant_rules,
};

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TarotExitCode {
    Ok = 0,
    RuntimeError = 1,
    UsageError = 2,
    PermissionDenied = 3,
    PausedNeedsInput = 4,
    UntrustedWorkspace = 5,
}

impl From<TarotExitCode> for ExitCode {
    fn from(code: TarotExitCode) -> Self {
        ExitCode::from(code as u8)
    }
}

pub fn run_cli(args: &[String]) -> TarotExitCode {
    let mut workspace = PathBuf::from(".");
    let mut trust = false;
    let mut positionals: Vec<&str> = Vec::new();

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--trust" => trust = true,
            "--workspace" => {
                if let Some(val) = args.get(i + 1) {
                    workspace = PathBuf::from(val);
                    i += 1;
                } else {
                    return TarotExitCode::UsageError;
                }
            }
            "--help" | "-h" => {
                println!("tarot - Tarot IDE headless CLI");
                println!(
                    "Usage: tarot [--workspace <dir>] [--trust] <spec list | policy check <cap> <value>>"
                );
                return TarotExitCode::Ok;
            }
            "--version" | "-V" => {
                println!("tarot-cli {}", env!("CARGO_PKG_VERSION"));
                return TarotExitCode::Ok;
            }
            other if other.starts_with('-') => {
                eprintln!("Unknown flag: {other}");
                return TarotExitCode::UsageError;
            }
            other => positionals.push(other),
        }
        i += 1;
    }

    match positionals.as_slice() {
        ["spec", "list"] => {
            if !trust && workspace.join(".tarot").exists() {
                eprintln!("Workspace .tarot/ requires --trust in headless mode.");
                return TarotExitCode::UntrustedWorkspace;
            }
            match list_workspace_specs(&workspace) {
                Ok(specs) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&specs).unwrap_or_else(|_| "[]".into())
                    );
                    TarotExitCode::Ok
                }
                Err(e) => {
                    eprintln!("Error listing specs: {e}");
                    TarotExitCode::RuntimeError
                }
            }
        }
        ["policy", "check", cap_str, value] => {
            let scopes = vec![PermissionScope {
                id: PermissionScopeId::Tarot,
                rules: tarot_invariant_rules(),
                source_file: None,
            }];
            let opts = EvaluationOptions { headless: true };
            let effect = match *cap_str {
                "shell" => match evaluate_shell_command(&scopes, value, opts) {
                    ShellEvaluationResult::Ok { decision, .. } => decision.effect,
                    ShellEvaluationResult::Err { decision, .. } => decision.effect,
                },
                "fs_read" => {
                    evaluate_capability(&scopes, Capability::FsRead, Some(value), opts).effect
                }
                "fs_write" => {
                    evaluate_capability(&scopes, Capability::FsWrite, Some(value), opts).effect
                }
                "external_trigger" => {
                    evaluate_capability(&scopes, Capability::ExternalTrigger, Some(value), opts)
                        .effect
                }
                _ => return TarotExitCode::UsageError,
            };
            if effect == Effect::Allow {
                TarotExitCode::Ok
            } else {
                TarotExitCode::PermissionDenied
            }
        }
        _ => TarotExitCode::UsageError,
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    run_cli(&args).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_match_contract() {
        assert_eq!(TarotExitCode::Ok as u8, 0);
        assert_eq!(TarotExitCode::RuntimeError as u8, 1);
        assert_eq!(TarotExitCode::UsageError as u8, 2);
        assert_eq!(TarotExitCode::PermissionDenied as u8, 3);
        assert_eq!(TarotExitCode::PausedNeedsInput as u8, 4);
        assert_eq!(TarotExitCode::UntrustedWorkspace as u8, 5);

        let args = |s: &[&str]| s.iter().map(|x| (*x).to_string()).collect::<Vec<_>>();
        assert_eq!(run_cli(&args(&["tarot", "--help"])), TarotExitCode::Ok);
        assert_eq!(
            run_cli(&args(&["tarot", "unknown"])),
            TarotExitCode::UsageError
        );
        assert_eq!(
            run_cli(&args(&[
                "tarot",
                "policy",
                "check",
                "fs_write",
                ".tarot/settings/permissions.yaml"
            ])),
            TarotExitCode::PermissionDenied
        );
        assert_eq!(
            run_cli(&args(&["tarot", "policy", "check", "shell", "git status"])),
            TarotExitCode::Ok
        );
    }
}
