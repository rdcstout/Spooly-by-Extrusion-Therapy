# Changelog

## 0.1.27

- Added Bambu Lab R1 monitoring with job progress, time remaining, water temperature, fan and coolant flow indicators, and cooling alerts.
- Added the active tool number and filament color for H3C and P3C printers when reported.

## 0.1.26

- Fixed Bambu Cloud printer discovery and restored live status updates when the networking library requires initialization before connecting.

## 0.1.25

- Fixed a lingering completed job on Snapmaker U1 and other Moonraker printers holding Spooly in idle while another printer is printing. After acknowledging the celebration, Spooly reflects the remaining printers' activity.

## 0.1.24

- Updated Electron with security fixes and improvements to network recovery and platform stability.
- Updated URI parsing dependencies with security fixes.

## 0.1.23

- Prevented a lingering completed job on Snapmaker U1 and other Moonraker printers from replaying the celebration after restarting or reconnecting.
- Simplified Bambu Cloud setup: choose Find printers instead of entering a serial number.

## 0.1.22

- Introduced the Bambu Local and experimental Bambu Cloud names in Setup. Bambu Cloud was previously called Bambu Fallback; both connection methods retain their existing behavior.
- Refreshed connection guidance and documentation for current features.

## 0.1.21

- Added experimental Bambu Fallback for Bambu printers that have difficulty connecting through the regular Spooly connection.

## 0.1.20

- Updated IP-address and URI parsing dependencies.
- Updated the HTTP library used by Electron build tooling with upstream security fixes.
- Updated Electron to 43.5.0 and refreshed XML/YAML build dependencies.

## 0.1.19

- Added macOS network-permission troubleshooting in Setup, with a Privacy Settings button and a saved-printer connection check.
- Failed scans and setup connections now reveal the Mac troubleshooting steps. When all printers are offline, click the popup’s Offline information link for help.
- Added a clear explanation to the macOS local-network permission prompt.

## 0.1.18

- Added Linux x86-64 `.deb` and AppImage packages, tested on Ubuntu with XWayland.
- Fixed Bambu discovery on computers with multiple network adapters, including VPN adapters, by sending discovery requests independently on each interface.
- Added Linux desktop integration and appropriately sized application and tray icons.

## 0.1.17

- Limited setup connection messages and error codes to printers added during the current save.
- Preserved existing printer connections when saving unchanged settings.

## 0.1.16

- Added persistent Bambu connection-status messages in Setup for discovery, network, secure-connection, access-code, subscription, and printer-data failures.
- Changed Bambu setup success so it appears only after Spooly receives live printer data.

## 0.1.15

- Added printer-reported time remaining beside print progress when that data is available.
- Added an optional quiet weekly update check while keeping the manual update button.
- Improved add-printer scanning so an already-added printer no longer pulls the setup view away from the new printer entry.

## 0.1.14

- Fixed a white background appearing around Spooly at the smallest size on some standard-DPI displays.

## 0.1.13

- Added proportional resizing for the printer-status popup, including remembered size and multi-monitor placement.
- Changed fleet layout to fill up to four printer rows before adding another column.
- Reduced the popup's mouse-away close delay to 1.5 seconds.
- Added a manual Check for updates button in Setup.
- Adjusted the macOS installer layout so the Applications shortcut remains fully visible.

## 0.1.12

- Replaced ad-hoc macOS signing with an Apple Developer ID signature.
- Enabled the hardened runtime required by Apple's notarization service.
- Added notarization, ticket stapling, and Gatekeeper verification to the macOS release pipeline.
- Removed the obsolete macOS Security Settings workaround from the signed installer.

## 0.1.11

- Fixed mascot size drift while dragging Spooly between Windows displays using different scaling levels.
- Kept drag movement and window sizing atomic across mixed-DPI monitor transitions.
- Added regression coverage for repeated 100% to 125% display transitions and display-edge clamping.

## 0.1.10

- Fixed fleet-state priority so a completed printer takes precedence when another printer is still printing.
- Preserved higher-priority error, filament-out, and paused states above completion.
- Added regression coverage for mixed-printer completion scenarios regardless of printer order.
- Updated patched transitive dependencies used by configuration and network libraries.

## 0.1.8

- Added status-colored telemetry, progress bars, multi-nozzle handling, fan reporting, configuration backup/restore, and the current animated Spooly states.
- Improved duplicate-printer detection, local discovery, window placement, live resizing, launch-at-login behavior, and status-bubble layout.
