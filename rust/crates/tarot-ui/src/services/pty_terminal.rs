use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use std::collections::VecDeque;
use std::io::Read;

const TERMINAL_CAPTURE_CAPACITY: usize = 1000;

pub struct TerminalBuffer {
    lines: VecDeque<String>,
}

impl Default for TerminalBuffer {
    fn default() -> Self {
        Self {
            lines: VecDeque::with_capacity(TERMINAL_CAPTURE_CAPACITY),
        }
    }
}

impl TerminalBuffer {
    pub fn push_chunk(&mut self, text: &str) {
        for line in text.lines() {
            if self.lines.len() >= TERMINAL_CAPTURE_CAPACITY {
                self.lines.pop_front();
            }
            self.lines.push_back(line.to_string());
        }
    }

    /// Captures recent terminal output for `#terminal` context attachment.
    pub fn capture_tail(&self, max_lines: usize) -> String {
        let start = self.lines.len().saturating_sub(max_lines);
        self.lines
            .iter()
            .skip(start)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    }
}

pub fn run_pty_oneshot(program: &str, args: &[&str]) -> anyhow::Result<String> {
    let pty_system = native_pty_system();
    let pair = pty_system.openpty(PtySize {
        rows: 24,
        cols: 80,
        pixel_width: 0,
        pixel_height: 0,
    })?;

    let mut cmd = CommandBuilder::new(program);
    cmd.args(args);
    let mut child = pair.slave.spawn_command(cmd)?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader()?;
    let _ = child.wait()?;

    let mut buf = String::new();
    let _ = reader.read_to_string(&mut buf);
    Ok(buf)
}
