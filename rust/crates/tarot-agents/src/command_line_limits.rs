#[cfg(windows)]
const COMMAND_LINE_LIMIT: usize = 30_000;
#[cfg(not(windows))]
const COMMAND_LINE_LIMIT: usize = 400_000;

#[cfg(not(windows))]
const POSIX_SINGLE_ARG_BYTES_LIMIT: usize = 120_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CommandLineCheck {
    pub ok: bool,
    pub total_chars: usize,
    pub limit: usize,
}

pub fn check_command_line_length(binary_path: &str, args: &[String]) -> CommandLineCheck {
    let total_chars = binary_path.len() + args.iter().map(|a| a.len() + 1).sum::<usize>();
    if total_chars > COMMAND_LINE_LIMIT {
        return CommandLineCheck {
            ok: false,
            total_chars,
            limit: COMMAND_LINE_LIMIT,
        };
    }
    #[cfg(not(windows))]
    for arg in args {
        let arg_bytes = arg.len();
        if arg_bytes > POSIX_SINGLE_ARG_BYTES_LIMIT {
            return CommandLineCheck {
                ok: false,
                total_chars: arg_bytes,
                limit: POSIX_SINGLE_ARG_BYTES_LIMIT,
            };
        }
    }
    CommandLineCheck {
        ok: true,
        total_chars,
        limit: COMMAND_LINE_LIMIT,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_normal_command_lines_and_rejects_oversized_arg() {
        let ok = check_command_line_length("claude", &["-p".into(), "hello".into()]);
        assert!(ok.ok);

        #[cfg(not(windows))]
        {
            let huge = "a".repeat(120_001);
            let fail = check_command_line_length("claude", &[huge]);
            assert!(!fail.ok);
        }
    }
}
