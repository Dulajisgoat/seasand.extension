# seasand

**find your rhythm. focus naturally.**

A premium, coastal-minimal Pomodoro extension for Chrome. Built with Manifest V3 and dependency-free JavaScript.

## Features

- **Pomodoro timer:** focus, short-break and long-break modes; start, pause, resume and reset; custom lengths; configurable long-break cadence; optional automatic session transitions.
- **Reliable timing:** the service worker stores an absolute end timestamp and schedules a `chrome.alarms` event. The popup is only a view of the timer, so closing it does not stop or reset a session.
- **Tasks:** create, edit, complete and delete tasks; set a planned number of focus sessions; assign a task to the active timer.
- **Insights:** completed focus time, completed sessions, current streak, a seven-day activity chart and recent session history. Values are based on completed sessions, not sample data.
- **Ambient sound:** original procedural ocean, rain and wind textures. Audio is generated locally with the Web Audio API and continues after the popup closes using an MV3 offscreen document. No third-party audio files or remote audio services are used.
- **Preferences:** light, dark and system themes; timer lengths; long-break interval; automatic transitions; notifications; sound volume; daily focus goal; reset to defaults.
- **Local-first:** tasks, settings, timer state and statistics are stored in `chrome.storage.local`.

## Install locally (Chrome)

1. Download and unzip the project folder.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Select **Load unpacked**.
5. Choose the unzipped `seasand-extension` folder (the folder containing `manifest.json`).
6. Pin seasand from the Extensions menu if you want it beside the address bar.

No build step, package manager or account is required.

## Use

1. Open seasand from the Chrome toolbar.
2. Select **focus**, **short**, or **long** and press **start**.
3. Open **tasks** to add work and choose how many focus sessions you want to assign to it. Press **focus** on a task to attach it to the current timer.
4. Open **insights** to see completed sessions and weekly activity.
5. Open **settings** to change session lengths, the daily goal, notifications, theme and automatic transitions.
6. Choose **ocean**, **rain** or **wind** under ambient sounds. Choose **off** or set volume to zero to mute it.

## Project structure

```text
seasand-extension/
├── manifest.json       # MV3 manifest and minimal API permissions
├── background.js       # timer state machine, alarms, task/stat storage, notifications
├── src/core.js         # shared domain defaults, validation and timer/stat helpers
├── popup.html          # popup views and controls
├── popup.css           # coastal design system and responsive popup styles
├── popup.js            # UI rendering and message-based interactions
├── offscreen.html      # hidden audio document for background playback
├── offscreen.js        # original procedural ambient audio engine
├── assets/             # extension toolbar icons
└── tests/              # dependency-free Node tests for shared logic and timer flows
