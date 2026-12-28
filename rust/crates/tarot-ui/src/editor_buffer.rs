use ropey::Rope;
use tree_sitter::{Parser, Tree};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GutterKind {
    Added,
    Modified,
    Deleted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GutterMark {
    pub line: usize,
    pub kind: GutterKind,
}

pub struct EditorBuffer {
    rope: Rope,
    parser: Parser,
    tree: Option<Tree>,
    pub gutter_marks: Vec<GutterMark>,
}

impl EditorBuffer {
    pub fn from_rust_source(text: &str) -> anyhow::Result<Self> {
        let rope = Rope::from_str(text);
        let mut parser = Parser::new();
        parser.set_language(&tree_sitter_rust::LANGUAGE.into())?;
        let tree = parser.parse(text, None);
        Ok(Self {
            rope,
            parser,
            tree,
            gutter_marks: Vec::new(),
        })
    }

    pub fn text(&self) -> String {
        self.rope.to_string()
    }

    pub fn len_lines(&self) -> usize {
        self.rope.len_lines()
    }

    pub fn insert(&mut self, char_idx: usize, text: &str) {
        self.rope.insert(char_idx, text);
        let full = self.rope.to_string();
        self.tree = self.parser.parse(&full, None);
    }

    pub fn remove(&mut self, start_char: usize, end_char: usize) {
        self.rope.remove(start_char..end_char);
        let full = self.rope.to_string();
        self.tree = self.parser.parse(&full, None);
    }

    pub fn root_kind(&self) -> Option<&'static str> {
        self.tree.as_ref().map(|t| t.root_node().kind())
    }

    pub fn has_syntax_errors(&self) -> bool {
        self.tree
            .as_ref()
            .is_some_and(|t| t.root_node().has_error())
    }
}
