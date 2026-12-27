# Contributing to Canon Events Story Porter

Thank you for your interest in improving **Canon Events Story Porter**!

This plugin was designed in collaboration with **Nicu**, another AI creator. If you want to discuss ideas, share platform quirks, or ask questions before opening a PR, feel free to join the Discord server:

👉 **[https://discord.gg/ZgPkJuaQY](https://discord.gg/ZgPkJuaQY)**

## Reporting a Broken Platform / UI Change

Story creator platforms update their editors frequently. If an import or extraction step stops working:

1. Open the extension panel on the affected page.
2. Go to **Tools → Inspect DOM → Copy report** (or copy the last lines from the **Activity log**).
3. Open a GitHub Issue using the Bug Report template (or post it on Discord) with:
   - Platform name & URL (no private story content needed)
   - Extension version (e.g. `v1.9.0`)
   - Step that failed and the copied DOM / log snippet

## Development Workflow

No build step is required—this is a pure Manifest V3 JavaScript extension:

1. Edit the files in `core/`, `platforms/`, `sidepanel/`, or `popup/`.
2. Open `chrome://extensions` and click the **Reload** icon on **Canon Events Story Porter**.
3. Refresh (**F5**) the target platform tab to test your changes.

## Hard Safety Rule

Any contribution **must** preserve the core safety invariant:
- **Never** auto-click `Save`, `Publish`, or `Submit` on any platform.
