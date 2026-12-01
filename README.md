# Techloq Flow

A Manifest V3 Chrome extension that lets you save your default Techloq site request settings once and submit blocked site requests on `https://filter.techloq.com/` with a single click.

## Features

- **Unified Inline Card**: Replaces Techloq's block graphic and raw URL dump with a clean card directly below the title—showing the readable domain/search query (with copy and full-URL toggle icons) and all request controls inline.
- **Per-Request Overrides**: Pre-fills from your saved defaults; inline tweaks apply only to that request without overwriting your permanent defaults.
- **One-Click Wizard Automation**:
  1. Clicks **Request access**
  2. Auto-fills your optional local **Auth code** (or pauses for manual entry)
  3. Selects **Website** or **Page** scope and optional **Comment**
  4. Configures **Images** (`Off` / `On`)
  5. Selects **Temporary** (`1 Hour`, `3 Hours`, `1 Day`, or `Custom`) or **Permanent**
  6. Submits **Request change** automatically (or stops to review if **Auto-submit** is unchecked) and returns to the block page by default
- **Submitted State**: Switches the inline card to a confirmation state with **Open site** and **Request again** actions.
- **Temporary Access Countdowns & Expiry Alerts**: Tracks active temporary requests in the toolbar menu and sends a 5-minute desktop notification before access expires.
- **Menu-Style Toolbar Popup**: Quick access to request the active blocked tab, view/dismiss active timers, and edit your permanent **Defaults**.
- **Privacy First**: 100% local (`chrome.storage.local`), zero external network requests, zero analytics.

## Install Locally (Load Unpacked)

1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.
4. Click the **Techloq Flow** toolbar icon → **Defaults** to save your preferred settings.

---

Built by Dov Rosenberg.
