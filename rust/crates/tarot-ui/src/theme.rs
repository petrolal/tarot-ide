use serde::{Deserialize, Serialize};

pub const UI_FONT_FAMILY: &str = "Inter";
pub const MONO_FONT_FAMILY: &str = "JetBrains Mono";

pub const FONT_SIZE_BODY: f32 = 13.0;
pub const FONT_SIZE_META: f32 = 12.0;
pub const FONT_SIZE_BADGE: f32 = 11.0;
pub const FONT_SIZE_CODE: f32 = 13.0;

pub const SPACE_1: f32 = 4.0;
pub const SPACE_2: f32 = 8.0;
pub const SPACE_3: f32 = 12.0;
pub const SPACE_4: f32 = 16.0;
pub const SPACE_6: f32 = 24.0;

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

    pub const fn to_hex(self) -> u32 {
        ((self.r as u32) << 16) | ((self.g as u32) << 8) | (self.b as u32)
    }
}

/// Complete 15-token Tarot Arcana design system (`Arcana Dark` and `Arcana Light`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArcanaThemeTokens {
    pub mode: ThemeMode,
    pub bg_canvas: RgbColor,
    pub bg_editor: RgbColor,
    pub bg_elevated: RgbColor,
    pub bg_hover: RgbColor,
    pub border_subtle: RgbColor,
    pub border_strong: RgbColor,
    pub text_primary: RgbColor,
    pub text_secondary: RgbColor,
    pub text_muted: RgbColor,
    pub accent_gold: RgbColor,
    pub accent_amethyst: RgbColor,
    pub status_success: RgbColor,
    pub status_warning: RgbColor,
    pub status_danger: RgbColor,
    pub status_info: RgbColor,
}

impl ArcanaThemeTokens {
    /// Arcana Dark (Midnight Cosmic)
    pub const fn dark() -> Self {
        Self {
            mode: ThemeMode::ArcanaDark,
            bg_canvas: RgbColor::from_hex(0x0A0A16),
            bg_editor: RgbColor::from_hex(0x16141E),
            bg_elevated: RgbColor::from_hex(0x1E1B2B),
            bg_hover: RgbColor::from_hex(0x272338),
            border_subtle: RgbColor::from_hex(0x252236),
            border_strong: RgbColor::from_hex(0x3B3554),
            text_primary: RgbColor::from_hex(0xEAE6F5),
            text_secondary: RgbColor::from_hex(0xA49DB8),
            text_muted: RgbColor::from_hex(0x6E6685),
            accent_gold: RgbColor::from_hex(0xD4AF37),
            accent_amethyst: RgbColor::from_hex(0x9F7AEA),
            status_success: RgbColor::from_hex(0x38B287),
            status_warning: RgbColor::from_hex(0xE09F3E),
            status_danger: RgbColor::from_hex(0xE05A6D),
            status_info: RgbColor::from_hex(0x5B9BD5),
        }
    }

    /// Arcana Light (Parchment Alabaster)
    pub const fn light() -> Self {
        Self {
            mode: ThemeMode::ArcanaLight,
            bg_canvas: RgbColor::from_hex(0xF6F4EF),
            bg_editor: RgbColor::from_hex(0xFFFFFF),
            bg_elevated: RgbColor::from_hex(0xEFECE4),
            bg_hover: RgbColor::from_hex(0xE5E0D5),
            border_subtle: RgbColor::from_hex(0xDDD7CA),
            border_strong: RgbColor::from_hex(0xC2B9A7),
            text_primary: RgbColor::from_hex(0x1A1625),
            text_secondary: RgbColor::from_hex(0x574F6B),
            text_muted: RgbColor::from_hex(0x847B99),
            accent_gold: RgbColor::from_hex(0x9A7B1C),
            accent_amethyst: RgbColor::from_hex(0x6B46C1),
            status_success: RgbColor::from_hex(0x1E7E5A),
            status_warning: RgbColor::from_hex(0xA86D14),
            status_danger: RgbColor::from_hex(0xB82E43),
            status_info: RgbColor::from_hex(0x2B6CB0),
        }
    }

    pub const fn for_mode(mode: ThemeMode) -> Self {
        match mode {
            ThemeMode::ArcanaDark => Self::dark(),
            ThemeMode::ArcanaLight => Self::light(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arcana_dark_tokens_match_exact_spec_hex() {
        let d = ArcanaThemeTokens::dark();
        assert_eq!(d.bg_canvas.to_hex(), 0x0A0A16);
        assert_eq!(d.bg_editor.to_hex(), 0x16141E);
        assert_eq!(d.bg_elevated.to_hex(), 0x1E1B2B);
        assert_eq!(d.bg_hover.to_hex(), 0x272338);
        assert_eq!(d.border_subtle.to_hex(), 0x252236);
        assert_eq!(d.border_strong.to_hex(), 0x3B3554);
        assert_eq!(d.text_primary.to_hex(), 0xEAE6F5);
        assert_eq!(d.text_secondary.to_hex(), 0xA49DB8);
        assert_eq!(d.text_muted.to_hex(), 0x6E6685);
        assert_eq!(d.accent_gold.to_hex(), 0xD4AF37);
        assert_eq!(d.accent_amethyst.to_hex(), 0x9F7AEA);
        assert_eq!(d.status_success.to_hex(), 0x38B287);
        assert_eq!(d.status_warning.to_hex(), 0xE09F3E);
        assert_eq!(d.status_danger.to_hex(), 0xE05A6D);
        assert_eq!(d.status_info.to_hex(), 0x5B9BD5);
    }

    #[test]
    fn arcana_light_tokens_match_exact_spec_hex() {
        let l = ArcanaThemeTokens::light();
        assert_eq!(l.bg_canvas.to_hex(), 0xF6F4EF);
        assert_eq!(l.bg_editor.to_hex(), 0xFFFFFF);
        assert_eq!(l.bg_elevated.to_hex(), 0xEFECE4);
        assert_eq!(l.bg_hover.to_hex(), 0xE5E0D5);
        assert_eq!(l.border_subtle.to_hex(), 0xDDD7CA);
        assert_eq!(l.border_strong.to_hex(), 0xC2B9A7);
        assert_eq!(l.text_primary.to_hex(), 0x1A1625);
        assert_eq!(l.text_secondary.to_hex(), 0x574F6B);
        assert_eq!(l.text_muted.to_hex(), 0x847B99);
        assert_eq!(l.accent_gold.to_hex(), 0x9A7B1C);
        assert_eq!(l.accent_amethyst.to_hex(), 0x6B46C1);
        assert_eq!(l.status_success.to_hex(), 0x1E7E5A);
        assert_eq!(l.status_warning.to_hex(), 0xA86D14);
        assert_eq!(l.status_danger.to_hex(), 0xB82E43);
        assert_eq!(l.status_info.to_hex(), 0x2B6CB0);
    }

    #[test]
    fn typography_and_4px_grid_constants() {
        assert_eq!(UI_FONT_FAMILY, "Inter");
        assert_eq!(MONO_FONT_FAMILY, "JetBrains Mono");
        assert_eq!(SPACE_1, 4.0);
        assert_eq!(SPACE_2, 8.0);
        assert_eq!(SPACE_3, 12.0);
        assert_eq!(SPACE_4, 16.0);
        assert_eq!(SPACE_6, 24.0);
    }

    fn srgb_channel_linear(c: u8) -> f64 {
        let s = c as f64 / 255.0;
        if s <= 0.03928 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    }

    fn relative_luminance(c: RgbColor) -> f64 {
        0.2126 * srgb_channel_linear(c.r)
            + 0.7152 * srgb_channel_linear(c.g)
            + 0.0722 * srgb_channel_linear(c.b)
    }

    fn contrast_ratio(a: RgbColor, b: RgbColor) -> f64 {
        let la = relative_luminance(a);
        let lb = relative_luminance(b);
        let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
        (hi + 0.05) / (lo + 0.05)
    }

    #[test]
    fn wcag_aa_contrast_on_canvas_and_editor() {
        for tokens in [ArcanaThemeTokens::dark(), ArcanaThemeTokens::light()] {
            assert!(contrast_ratio(tokens.text_primary, tokens.bg_canvas) >= 4.5);
            assert!(contrast_ratio(tokens.text_primary, tokens.bg_editor) >= 4.5);
            assert!(contrast_ratio(tokens.text_primary, tokens.bg_elevated) >= 4.5);
        }
    }
}
