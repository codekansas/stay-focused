SHELL := /bin/zsh

ROOT_DIR := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
WEB_DIR := $(ROOT_DIR)/web
MACOS_DIR := $(ROOT_DIR)/macos
CONFIGURATION ?= Debug
DEVELOPMENT_TEAM ?=
XCODE_SETTINGS := $(if $(strip $(DEVELOPMENT_TEAM)),DEVELOPMENT_TEAM=$(DEVELOPMENT_TEAM),)
MACOS_APP_BUNDLE := $(MACOS_DIR)/build/Build/Products/$(CONFIGURATION)/Stay Focused.app
MACOS_INSTALL_DIR ?= /Applications
MACOS_INSTALLED_APP := $(MACOS_INSTALL_DIR)/Stay Focused.app
MACOS_ARCHIVE_PATH := $(MACOS_DIR)/build/StayFocused.xcarchive

.DEFAULT_GOAL := help

.PHONY: help bootstrap check common-build common-check config-init \
	web-install web-build web-check web-test web-test-e2e web-update-categories \
	macos-resolve macos-generate macos-test macos-build-spm macos-build \
	macos-build-unsigned macos-archive macos-install macos-run \
	macos-require-xcode macos-require-team

help:
	@printf '%s\n' \
		'Stay Focused build targets' \
		'' \
		'  make bootstrap              Install web dependencies and generate Xcode project' \
		'  make check                  Run shared, web, and Swift checks' \
		'  make web-build              Regenerate common web data and Chrome rules' \
		'  make web-test-e2e           Run the headed Chrome extension acceptance test' \
		'  make web-update-categories  Refresh pinned category snapshots' \
		'  make macos-test             Run Swift core tests' \
		'  make macos-build-spm        Compile all SwiftPM-compatible native modules' \
		'  make macos-generate         Generate macos/StayFocused.xcodeproj' \
		'  make macos-build            Build the signed app and system extension' \
		'  make macos-build-unsigned   Compile the Xcode targets without signing' \
		'  make macos-archive          Create a signed distributable Xcode archive' \
		'  make macos-install          Build and install the signed app in /Applications' \
		'  make macos-run              Install and launch the signed app from /Applications' \
		'  make config-init            Create ~/.stayfocused/config.json if absent'

bootstrap: web-install macos-resolve macos-generate

check: common-check web-check macos-test macos-build-spm macos-generate

common-build:
	node common/scripts/build-web-assets.mjs

common-check:
	node common/scripts/build-web-assets.mjs --check

config-init:
	@mkdir -p "$$HOME/.stayfocused"
	@if [[ ! -e "$$HOME/.stayfocused/config.json" ]]; then \
		install -m 600 common/config/default-config.json "$$HOME/.stayfocused/config.json"; \
		printf 'Created %s\n' "$$HOME/.stayfocused/config.json"; \
	else \
		printf 'Preserved existing %s\n' "$$HOME/.stayfocused/config.json"; \
	fi

web-install:
	npm --prefix "$(WEB_DIR)" ci

web-build:
	npm --prefix "$(WEB_DIR)" run build:rules

web-check:
	npm --prefix "$(WEB_DIR)" run check

web-test:
	npm --prefix "$(WEB_DIR)" test

web-test-e2e:
	npm --prefix "$(WEB_DIR)" run test:e2e

web-update-categories:
	npm --prefix "$(WEB_DIR)" run update:categories

macos-resolve:
	cd "$(MACOS_DIR)" && swift package resolve

macos-generate: common-build
	@if ! command -v xcodegen >/dev/null 2>&1; then \
		printf '%s\n' 'XcodeGen is required. Install it with: brew install xcodegen' >&2; \
		exit 1; \
	fi
	xcodegen generate --spec "$(MACOS_DIR)/project.yml"

macos-test: common-build
	cd "$(MACOS_DIR)" && swift test

macos-build-spm: common-build
	cd "$(MACOS_DIR)" && swift build

macos-require-xcode:
	@if ! xcodebuild -version >/dev/null 2>&1; then \
		printf '%s\n' 'Full Xcode must be installed and selected; Command Line Tools cannot build a system extension.' >&2; \
		printf '%s\n' 'Select it with: sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer' >&2; \
		exit 1; \
	fi

macos-require-team:
	@if [[ -z "$(strip $(DEVELOPMENT_TEAM))" ]]; then \
		printf '%s\n' 'A development team is required for Network Extension signing.' >&2; \
		printf '%s\n' 'Pass it as: DEVELOPMENT_TEAM=YOUR_TEAM_ID' >&2; \
		exit 1; \
	fi

macos-build: macos-generate macos-require-xcode macos-require-team
	xcodebuild \
		-project "$(MACOS_DIR)/StayFocused.xcodeproj" \
		-scheme StayFocused \
		-configuration "$(CONFIGURATION)" \
		-derivedDataPath "$(MACOS_DIR)/build" \
		-allowProvisioningUpdates \
		-allowProvisioningDeviceRegistration \
		$(XCODE_SETTINGS) \
		build

macos-build-unsigned: macos-generate macos-require-xcode
	xcodebuild \
		-project "$(MACOS_DIR)/StayFocused.xcodeproj" \
		-scheme StayFocused \
		-configuration "$(CONFIGURATION)" \
		-derivedDataPath "$(MACOS_DIR)/build" \
		CODE_SIGNING_ALLOWED=NO \
		build

macos-archive: macos-generate macos-require-xcode macos-require-team
	xcodebuild \
		-project "$(MACOS_DIR)/StayFocused.xcodeproj" \
		-scheme StayFocused \
		-configuration Release \
		-derivedDataPath "$(MACOS_DIR)/build" \
		-archivePath "$(MACOS_ARCHIVE_PATH)" \
		-allowProvisioningUpdates \
		-allowProvisioningDeviceRegistration \
		$(XCODE_SETTINGS) \
		archive

macos-install: macos-build
	@if [[ ! -d "$(MACOS_APP_BUNDLE)" ]]; then \
		printf 'App build not found: %s\n' "$(MACOS_APP_BUNDLE)" >&2; \
		exit 1; \
	fi
	@codesign --verify --deep --strict "$(MACOS_APP_BUNDLE)"
	@ditto "$(MACOS_APP_BUNDLE)" "$(MACOS_INSTALLED_APP)"
	@codesign --verify --deep --strict "$(MACOS_INSTALLED_APP)"
	@printf 'Installed %s\n' "$(MACOS_INSTALLED_APP)"

macos-run: macos-install
	@pkill -x 'Stay Focused' >/dev/null 2>&1 || true
	@sleep 1
	open "$(MACOS_INSTALLED_APP)"
