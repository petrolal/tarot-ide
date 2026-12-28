#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteCommand {
    pub id: &'static str,
    pub label: &'static str,
    pub shortcut: Option<&'static str>,
}

pub const BUILTIN_COMMANDS: &[PaletteCommand] = &[
    PaletteCommand {
        id: "tarot.spec.openCanvas",
        label: "Tarot: Open Spec & Conversation Canvas",
        shortcut: Some("Ctrl+Shift+S"),
    },
    PaletteCommand {
        id: "tarot.review.openStage",
        label: "Tarot: Open Hunk Review Stage",
        shortcut: Some("Ctrl+Shift+R"),
    },
    PaletteCommand {
        id: "tarot.terminal.toggle",
        label: "Tarot: Toggle Embedded Terminal",
        shortcut: Some("Ctrl+`"),
    },
    PaletteCommand {
        id: "tarot.theme.toggle",
        label: "Tarot: Toggle Arcana Dark / Light Theme",
        shortcut: None,
    },
    PaletteCommand {
        id: "tarot.agent.startTurn",
        label: "Tarot: Focus Agent Composer",
        shortcut: Some("Ctrl+L"),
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
