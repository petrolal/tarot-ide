use serde::{Deserialize, Serialize};

pub const TITLE_BAR_HEIGHT: f32 = 36.0;
pub const STATUS_BAR_HEIGHT: f32 = 24.0;
pub const STEPPER_HEIGHT: f32 = 44.0;
pub const GUTTER_WIDTH: f32 = 44.0;

pub const LEFT_RAIL_WIDTH: f32 = 220.0;
pub const RIGHT_DOCK_WIDTH: f32 = 320.0;
pub const BOTTOM_DOCK_HEIGHT: f32 = 220.0;
pub const CENTER_MIN_WIDTH: f32 = 360.0;
pub const NARROW_BREAKPOINT: f32 = 1024.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LeftRailTab {
    Files,
    Specs,
    Flows,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CenterCanvasTab {
    Editor,
    Spec,
    DiffReview,
    FlowDag,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BottomDockTab {
    Terminal,
    Verification,
    McpLogs,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ZedLayoutGeometry {
    pub is_narrow: bool,
    pub show_left_rail: bool,
    pub left_rail_width: f32,
    pub center_width: f32,
    pub show_right_dock: bool,
    pub right_dock_width: f32,
    pub show_bottom_dock: bool,
    pub bottom_dock_height: f32,
}

#[derive(Debug, Clone)]
pub struct ZedLayoutState {
    pub left_rail_open: bool,
    pub left_rail_tab: LeftRailTab,
    pub center_tab: CenterCanvasTab,
    pub right_dock_open: bool,
    pub bottom_dock_open: bool,
    pub bottom_dock_tab: BottomDockTab,
}

impl Default for ZedLayoutState {
    fn default() -> Self {
        Self {
            left_rail_open: true,
            left_rail_tab: LeftRailTab::Specs,
            center_tab: CenterCanvasTab::Editor,
            right_dock_open: true,
            bottom_dock_open: false,
            bottom_dock_tab: BottomDockTab::Terminal,
        }
    }
}

impl ZedLayoutState {
    pub fn toggle_left_rail(&mut self) {
        self.left_rail_open = !self.left_rail_open;
    }

    pub fn toggle_right_dock(&mut self) {
        self.right_dock_open = !self.right_dock_open;
    }

    pub fn toggle_bottom_dock(&mut self) {
        self.bottom_dock_open = !self.bottom_dock_open;
    }

    pub fn compute_geometry(&self, total_width: f32) -> ZedLayoutGeometry {
        let total = total_width.max(CENTER_MIN_WIDTH);
        let is_narrow = total < NARROW_BREAKPOINT;

        let show_left_rail = self.left_rail_open && !is_narrow;
        let show_right_dock = self.right_dock_open && (!is_narrow || !show_left_rail);

        let left_rail_width = if show_left_rail { LEFT_RAIL_WIDTH } else { 0.0 };
        let right_dock_width = if show_right_dock {
            RIGHT_DOCK_WIDTH.min((total - left_rail_width - CENTER_MIN_WIDTH).max(240.0))
        } else {
            0.0
        };
        let center_width = (total - left_rail_width - right_dock_width).max(CENTER_MIN_WIDTH);

        ZedLayoutGeometry {
            is_narrow,
            show_left_rail,
            left_rail_width,
            center_width,
            show_right_dock,
            right_dock_width,
            show_bottom_dock: self.bottom_dock_open,
            bottom_dock_height: if self.bottom_dock_open {
                BOTTOM_DOCK_HEIGHT
            } else {
                0.0
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zed_layout_docks_and_toggles() {
        let mut layout = ZedLayoutState::default();
        let g = layout.compute_geometry(1280.0);
        assert!(g.show_left_rail && g.show_right_dock && !g.show_bottom_dock);
        assert_eq!(g.left_rail_width, 220.0);
        assert_eq!(g.right_dock_width, 320.0);
        assert_eq!(g.center_width, 740.0);

        layout.toggle_left_rail();
        layout.toggle_bottom_dock();
        let g2 = layout.compute_geometry(1280.0);
        assert!(!g2.show_left_rail && g2.show_bottom_dock);
        assert_eq!(g2.bottom_dock_height, 220.0);
        assert_eq!(g2.center_width, 960.0);
    }

    #[test]
    fn narrow_viewport_collapses_left_rail() {
        let layout = ZedLayoutState::default();
        let g = layout.compute_geometry(900.0);
        assert!(g.is_narrow);
        assert!(!g.show_left_rail);
        assert!(g.show_right_dock);
    }
}
