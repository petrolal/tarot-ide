pub mod command_palette;
pub mod status_bar;
pub mod title_bar;
pub mod workspace_view;

use crate::theme::RgbColor;

pub fn gpui_rgb(c: RgbColor) -> gpui::Rgba {
    gpui::rgb(c.to_hex())
}

pub use workspace_view::{TarotWorkspaceView, launch_gpui_app};
