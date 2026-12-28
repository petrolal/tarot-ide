# Tarot IDE — Rust App Development, Installation & Run Makefile

SHELL := /usr/bin/env bash
export PATH := $(HOME)/.cargo/bin:$(PATH)

CARGO := cargo
RUST_DIR := rust
PREFIX ?= $(HOME)/.cargo

.PHONY: help setup setup-rust setup-linux-deps build build-release test lint fmt install run run-daemon run-cli clean

help: ## Show available targets
	@echo "Tarot IDE (Rust) — Available targets:"
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

setup-rust: ## Install Rust stable toolchain (rustup, cargo, rustfmt, clippy)
	@if ! command -v cargo >/dev/null 2>&1; then \
		curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --component rustfmt,clippy; \
	else \
		echo "Rust already installed: $$(rustc --version)"; \
	fi

setup-linux-deps: ## Install Ubuntu/Debian system dev libraries required for gpui GUI windowing
	@if command -v apt-get >/dev/null 2>&1; then \
		sudo apt-get update && sudo apt-get install -y \
			pkg-config build-essential \
			libxkbcommon-dev libxkbcommon-x11-dev \
			libvulkan-dev libwayland-dev \
			libx11-dev libxcb1-dev \
			libfontconfig1-dev libfreetype-dev libasound2-dev; \
	else \
		echo "apt-get not found; please install X11/Wayland/Vulkan/xkbcommon/fontconfig dev packages for your distro."; \
	fi

setup: setup-rust setup-linux-deps ## Full development environment setup (Rust + Linux GUI deps)

build: ## Build all Rust crates (debug)
	cd $(RUST_DIR) && $(CARGO) build --workspace

build-release: ## Build tarot-daemon, tarot-cli, and tarot-ui in release mode
	cd $(RUST_DIR) && $(CARGO) build --release -p tarot-daemon -p tarot-cli -p tarot-ui

test: ## Run all Rust workspace unit & integration tests
	cd $(RUST_DIR) && $(CARGO) test --workspace

lint: ## Run clippy and rustfmt check across the Rust workspace
	cd $(RUST_DIR) && $(CARGO) clippy --workspace --all-targets
	cd $(RUST_DIR) && $(CARGO) fmt --all -- --check

fmt: ## Format all Rust code with rustfmt
	cd $(RUST_DIR) && $(CARGO) fmt --all

install: ## Install tarot-daemon, tarot-cli, and tarot-ui binaries to $(PREFIX)/bin
	cd $(RUST_DIR) && $(CARGO) install --path crates/tarot-daemon --root "$(PREFIX)" --force
	cd $(RUST_DIR) && $(CARGO) install --path crates/tarot-cli --root "$(PREFIX)" --force
	cd $(RUST_DIR) && $(CARGO) install --path crates/tarot-ui --root "$(PREFIX)" --force

run: ## Run the Tarot IDE Rust GUI (tarot-ui)
	cd $(RUST_DIR) && $(CARGO) run -p tarot-ui

run-daemon: ## Run tarot-daemon (Unix socket by default, pass ARGS="--stdio" for stdio)
	cd $(RUST_DIR) && $(CARGO) run -p tarot-daemon -- $(ARGS)

run-cli: ## Run tarot-cli (example: make run-cli ARGS="--workspace . --trust spec list")
	cd $(RUST_DIR) && $(CARGO) run -p tarot-cli -- $(ARGS)

clean: ## Remove Rust build artifacts (rust/target)
	cd $(RUST_DIR) && $(CARGO) clean
