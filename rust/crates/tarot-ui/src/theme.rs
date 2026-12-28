use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    ArcanaDark,
    ArcanaLight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RgbColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

impl RgbColor {
    pub const fn from_hex(hex: u32) -> Self {
        Self {
            r: ((hex >> 16) & 0xff) as u8,
            g: ((hex >> 8) & 0xff) as u8,
            b: (hex & 0xff) as u8,
        }
    }
}

/// Official Tarot Arcana theme tokens matching `tarot-ide.instructions.md`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArcanaThemeTokens {
    pub mode: ThemeMode,
    pub base_bg: RgbColor,
    pub editor_bg: RgbColor,
    pub sidebar_bg: RgbColor,
    pub surface_bg: RgbColor,
    pub primary: RgbColor,
    pub gold_accent: RgbColor,
    pub teal_success: RgbColor,
    pub arcana_error: RgbColor,
    pub foreground: RgbColor,
    pub muted_foreground: RgbColor,
    pub border: RgbColor,
}

impl ArcanaThemeTokens {
    pub const fn dark() -> Self {
        Self {
            mode: ThemeMode::ArcanaDark,
            base_bg: RgbColor::from_hex(0x0A0A16), // Midnight Cosmic
            editor_bg: RgbColor::from_hex(0x16141E), // Neutral graphite-violet
            sidebar_bg: RgbColor::from_hex(0x100F17), // Sidebar surface
            surface_bg: RgbColor::from_hex(0x1D1135), // Deep Indigo
            primary: RgbColor::from_hex(0x5B21B6), // Royal Purple action
            gold_accent: RgbColor::from_hex(0xD4AF37), // Starlight Gold
            teal_success: RgbColor::from_hex(0x4FD1C5), // Mystic Teal
            arcana_error: RgbColor::from_hex(0x8B0000), // Arcana Red
            foreground: RgbColor::from_hex(0xE8E6F2),
            muted_foreground: RgbColor::from_hex(0x9892AC),
            border: RgbColor::from_hex(0x2A253A),
        }
    }

    pub const fn light() -> Self {
        Self {
            mode: ThemeMode::ArcanaLight,
            base_bg: RgbColor::from_hex(0xF8F7FC),
            editor_bg: RgbColor::from_hex(0xFFFFFF),
            sidebar_bg: RgbColor::from_hex(0xF1EFF8),
            surface_bg: RgbColor::from_hex(0xEAE6F6),
            primary: RgbColor::from_hex(0x4B0082), // Royal Purple
            gold_accent: RgbColor::from_hex(0x8F6B0A), // Starlight Gold (Light)
            teal_success: RgbColor::from_hex(0x0D7377), // Mystic Teal (Light)
            arcana_error: RgbColor::from_hex(0x8B0000),
            foreground: RgbColor::from_hex(0x1A1625),
            muted_foreground: RgbColor::from_hex(0x5E5873),
            border: RgbColor::from_hex(0xD8D3E8),
        }
    }

    pub const fn for_mode(mode: ThemeMode) -> Self {
        match mode {
            ThemeMode::ArcanaDark => Self::dark(),
            ThemeMode::ArcanaLight => Self::light(),
        }
    }
}
