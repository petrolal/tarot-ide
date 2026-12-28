use serde::{Deserialize, Serialize};

pub const TITLE_BAR_HEIGHT: f32 = 36.0;
pub const STATUS_BAR_HEIGHT: f32 = 24.0;
pub const STEPPER_HEIGHT: f32 = 44.0;
pub const GUTTER_WIDTH: f32 = 44.0;

pub const LEFT_RAIL_WIDTH: f32 = 220.0;
pub const LEFT_RAIL_MIN_WIDTH: f32 = 180.0;
pub const LEFT_RAIL_MAX_WIDTH: f32 = 360.0;

pub const RIGHT_DOCK_WIDTH: f32 = 320.0;
pub const RIGHT_DOCK_MIN_WIDTH: f32 = 260.0;
pub const RIGHT_DOCK_MAX_WIDTH: f32 = 480.0;

pub const BOTTOM_DOCK_HEIGHT: f32 = 220.0;
pub const BOTTOM_DOCK_MIN_HEIGHT: f32 = 140.0;
pub const BOTTOM_DOCK_MAX_HEIGHT: f32 = 420.0;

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
    FlowDag,
    Spec,
    Editor,
    DiffReview,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RightDockTab {
    Agent,
    RunLog,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BottomDockTab {
    Terminal,
    Verification,
    McpLogs,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActiveSplitter {
    LeftRail,
    RightDock,
    BottomDock,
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
    pub left_rail_width: f32,
    pub left_rail_tab: LeftRailTab,
    pub center_tab: CenterCanvasTab,
    pub right_dock_open: bool,
    pub right_dock_width: f32,
    pub right_dock_tab: RightDockTab,
    pub bottom_dock_open: bool,
    pub bottom_dock_height: f32,
    pub bottom_dock_tab: BottomDockTab,
    pub active_splitter: Option<ActiveSplitter>,
}

impl Default for ZedLayoutState {
    fn default() -> Self {
        Self {
            left_rail_open: true,
            left_rail_width: LEFT_RAIL_WIDTH,
            left_rail_tab: LeftRailTab::Specs,
            center_tab: CenterCanvasTab::FlowDag,
            right_dock_open: true,
            right_dock_width: RIGHT_DOCK_WIDTH,
            right_dock_tab: RightDockTab::Agent,
            bottom_dock_open: true,
            bottom_dock_height: BOTTOM_DOCK_HEIGHT,
            bottom_dock_tab: BottomDockTab::Terminal,
            active_splitter: None,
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

    pub fn resize_left_rail(&mut self, pointer_x: f32, total_width: f32) {
        let right_w = if self.right_dock_open {
            self.right_dock_width
        } else {
            0.0
        };
        let max_allowed = (total_width - right_w - CENTER_MIN_WIDTH)
            .clamp(LEFT_RAIL_MIN_WIDTH, LEFT_RAIL_MAX_WIDTH);
        self.left_rail_width = pointer_x.clamp(LEFT_RAIL_MIN_WIDTH, max_allowed);
    }

    pub fn resize_right_dock(&mut self, pointer_x: f32, total_width: f32) {
        let left_w = if self.left_rail_open && total_width >= NARROW_BREAKPOINT {
            self.left_rail_width
        } else {
            0.0
        };
        let desired = total_width - pointer_x;
        let max_allowed = (total_width - left_w - CENTER_MIN_WIDTH)
            .clamp(RIGHT_DOCK_MIN_WIDTH, RIGHT_DOCK_MAX_WIDTH);
        self.right_dock_width = desired.clamp(RIGHT_DOCK_MIN_WIDTH, max_allowed);
    }

    pub fn resize_bottom_dock(&mut self, pointer_y: f32, total_height: f32) {
        let desired = total_height - STATUS_BAR_HEIGHT - pointer_y;
        self.bottom_dock_height = desired.clamp(BOTTOM_DOCK_MIN_HEIGHT, BOTTOM_DOCK_MAX_HEIGHT);
    }

    pub fn compute_geometry(&self, total_width: f32) -> ZedLayoutGeometry {
        let total = total_width.max(CENTER_MIN_WIDTH);
        let is_narrow = total < NARROW_BREAKPOINT;

        let show_left_rail = self.left_rail_open && !is_narrow;
        let show_right_dock = self.right_dock_open && (!is_narrow || !show_left_rail);

        let left_rail_width = if show_left_rail {
            self.left_rail_width
                .clamp(LEFT_RAIL_MIN_WIDTH, LEFT_RAIL_MAX_WIDTH)
        } else {
            0.0
        };
        let right_dock_width = if show_right_dock {
            let max_r = (total - left_rail_width - CENTER_MIN_WIDTH).max(RIGHT_DOCK_MIN_WIDTH);
            self.right_dock_width.clamp(
                RIGHT_DOCK_MIN_WIDTH.min(max_r),
                max_r.min(RIGHT_DOCK_MAX_WIDTH),
            )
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
                self.bottom_dock_height
                    .clamp(BOTTOM_DOCK_MIN_HEIGHT, BOTTOM_DOCK_MAX_HEIGHT)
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
        let g = layout.compute_geometry(1440.0);
        assert!(g.show_left_rail && g.show_right_dock && g.show_bottom_dock);
        assert_eq!(g.left_rail_width, 220.0);
        assert_eq!(g.right_dock_width, 320.0);
        assert_eq!(g.bottom_dock_height, 220.0);
        assert_eq!(g.center_width, 900.0);

        layout.toggle_left_rail();
        layout.toggle_bottom_dock();
        let g2 = layout.compute_geometry(1440.0);
        assert!(!g2.show_left_rail && !g2.show_bottom_dock);
        assert_eq!(g2.center_width, 1120.0);
    }

    #[test]
    fn splitter_clamping_respects_center_min_width() {
        let mut layout = ZedLayoutState::default();
        layout.resize_left_rail(900.0, 1440.0);
        assert!(layout.left_rail_width <= LEFT_RAIL_MAX_WIDTH);

        layout.resize_right_dock(200.0, 1440.0);
        assert!(layout.right_dock_width <= RIGHT_DOCK_MAX_WIDTH);

        let g = layout.compute_geometry(1440.0);
        assert!(g.center_width >= CENTER_MIN_WIDTH);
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
