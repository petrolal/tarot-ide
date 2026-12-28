pub const SAFE_MODE_ENV_VAR: &str = "TAROT_SAFE_MODE";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SafeModeSource {
    Off,
    Env,
    Setting,
    Command,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SafeModeState {
    pub active: bool,
    pub source: SafeModeSource,
    pub env_activated: bool,
}

pub fn parse_safe_mode_env_flag(raw: Option<&str>) -> bool {
    let Some(val) = raw else {
        return false;
    };
    matches!(
        val.trim().to_ascii_lowercase().as_str(),
        "1" | "true" | "yes" | "on"
    )
}

pub struct SafeModeController {
    state: SafeModeState,
}

impl SafeModeController {
    pub fn new(env_val: Option<&str>, setting_enabled: bool) -> Self {
        let env_activated = parse_safe_mode_env_flag(env_val);
        let state = if env_activated {
            SafeModeState {
                active: true,
                source: SafeModeSource::Env,
                env_activated: true,
            }
        } else if setting_enabled {
            SafeModeState {
                active: true,
                source: SafeModeSource::Setting,
                env_activated: false,
            }
        } else {
            SafeModeState {
                active: false,
                source: SafeModeSource::Off,
                env_activated: false,
            }
        };
        Self { state }
    }

    pub fn from_env(setting_enabled: bool) -> Self {
        let env_val = std::env::var(SAFE_MODE_ENV_VAR).ok();
        Self::new(env_val.as_deref(), setting_enabled)
    }

    pub fn is_active(&self) -> bool {
        self.state.active
    }

    pub fn state(&self) -> &SafeModeState {
        &self.state
    }

    pub fn enable(&mut self, source: SafeModeSource) -> bool {
        if self.state.active {
            return false;
        }
        self.state.active = true;
        self.state.source = source;
        true
    }

    /// Exits Safe Mode ONLY when `confirmed == true`.
    pub fn disable(&mut self, confirmed: bool) -> Result<(), &'static str> {
        if !self.state.active {
            return Err("not-active");
        }
        if !confirmed {
            return Err("confirmation-required");
        }
        self.state.active = false;
        self.state.source = SafeModeSource::Off;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_explicit_confirmation_to_disable() {
        let mut ctrl = SafeModeController::new(Some("1"), false);
        assert!(ctrl.is_active());
        assert_eq!(ctrl.disable(false), Err("confirmation-required"));
        assert!(ctrl.is_active());
        assert_eq!(ctrl.disable(true), Ok(()));
        assert!(!ctrl.is_active());
    }
}
