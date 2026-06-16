.PHONY: dev build icon clean

# Run the app in dev mode (hot-reloads the frontend).
dev:
	cargo tauri dev

# Build the release .app + .dmg into src-tauri/target/release/bundle/.
build:
	cargo tauri build

# Regenerate the icon set from a source PNG: make icon SRC=path/to/icon.png
icon:
	cargo tauri icon $(SRC)

clean:
	rm -rf src-tauri/target
