use lsp_types::{Diagnostic, DiagnosticSeverity, Uri};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsUpdatedEvent {
    pub uri: String,
    pub error_count: usize,
    pub warning_count: usize,
}

#[derive(Debug, Default)]
pub struct LspDiagnosticsStore {
    by_uri: HashMap<String, Vec<Diagnostic>>,
}

impl LspDiagnosticsStore {
    pub fn update(&mut self, uri: &Uri, diagnostics: Vec<Diagnostic>) -> DiagnosticsUpdatedEvent {
        let key = uri.as_str().to_string();
        let error_count = diagnostics
            .iter()
            .filter(|d| d.severity == Some(DiagnosticSeverity::ERROR))
            .count();
        let warning_count = diagnostics
            .iter()
            .filter(|d| d.severity == Some(DiagnosticSeverity::WARNING))
            .count();
        self.by_uri.insert(key.clone(), diagnostics);
        DiagnosticsUpdatedEvent {
            uri: key,
            error_count,
            warning_count,
        }
    }

    pub fn get(&self, uri: &str) -> &[Diagnostic] {
        self.by_uri.get(uri).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn total_counts(&self) -> (usize, usize) {
        let mut errors = 0;
        let mut warnings = 0;
        for diags in self.by_uri.values() {
            for d in diags {
                match d.severity {
                    Some(DiagnosticSeverity::ERROR) => errors += 1,
                    Some(DiagnosticSeverity::WARNING) => warnings += 1,
                    _ => {}
                }
            }
        }
        (errors, warnings)
    }
}
