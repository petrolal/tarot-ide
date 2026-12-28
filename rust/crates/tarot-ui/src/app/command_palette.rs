#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteCommand {
    pub id: &'static str,
    pub label: &'static str,
    pub shortcut: Option<&'static str>,
}

pub const BUILTIN_COMMANDS: &[PaletteCommand] = &[
    PaletteCommand {
        id: "tarot.canvas.editor",
        label: "Tarot: Focus Center Editor",
        shortcut: Some("Ctrl+1"),
    },
    PaletteCommand {
        id: "tarot.canvas.spec",
        label: "Tarot: Open Spec View",
        shortcut: Some("Ctrl+2"),
    },
    PaletteCommand {
        id: "tarot.canvas.diff",
        label: "Tarot: Open Diff / Hunk Review",
        shortcut: Some("Ctrl+3"),
    },
    PaletteCommand {
        id: "tarot.canvas.flows",
        label: "Tarot: Open Flow DAG Canvas",
        shortcut: Some("Ctrl+4"),
    },
    PaletteCommand {
        id: "tarot.docks.leftRail",
        label: "Tarot: Toggle Left Rail (Files / Specs / Flows)",
        shortcut: Some("Ctrl+B"),
    },
    PaletteCommand {
        id: "tarot.docks.rightDock",
        label: "Tarot: Toggle Right Agent Dock",
        shortcut: Some("Ctrl+Shift+B"),
    },
    PaletteCommand {
        id: "tarot.docks.bottomDock",
        label: "Tarot: Toggle Bottom Dock (Terminal / Verification / MCP)",
        shortcut: Some("Ctrl+`"),
    },
    PaletteCommand {
        id: "tarot.theme.toggle",
        label: "Tarot: Toggle Arcana Dark / Light Theme",
        shortcut: None,
    },
];

/// Case-insensitive subsequence fuzzy filter for the command palette.
pub fn filter_commands<'a>(commands: &'a [PaletteCommand], query: &str) -> Vec<&'a PaletteCommand> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return commands.iter().collect();
    }
    commands
        .iter()
        .filter(|cmd| is_subsequence(&q, &cmd.label.to_ascii_lowercase()))
        .collect()
}

fn is_subsequence(needle: &str, haystack: &str) -> bool {
    let mut chars = needle.chars();
    let Some(mut cur) = chars.next() else {
        return true;
    };
    for h in haystack.chars() {
        if h == cur {
            if let Some(next) = chars.next() {
                cur = next;
            } else {
                return true;
            }
        }
    }
    false
}
