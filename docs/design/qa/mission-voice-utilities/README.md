# Design QA — Mission Control, conversation mode and More

Result: **passed with follow-ups**. Android emulator review on 17 December 2026.

## Visual evidence

| Surface | Approved reference | Running Android app |
| --- | --- | --- |
| Mission Control | [Target](targets/mission-control.png) | [Screenshot](screenshots/android-mission.png) |
| Conversation mode | [Target](targets/conversation-mode.png) | [Screenshot](screenshots/android-conversation.png) |
| More | [Target](targets/more.png) | [Screenshot](screenshots/android-more.png) |

The Android emulator ran at 1080 × 2400 pixels and 420 dpi with system dark mode and the default green accent. The app connected to the local V2 test server. The conversation screenshot uses a completed test prompt. The Mission screenshot uses the server's available usage and activity data. The test server had one connection and no GUI plugins installed.

The screenshots were compared visually with the references on the emulator. Browser flows also exercised navigation, scope selection, reconnection and dashboard interactions. Plugin selection and removal are covered by the extension component tests with a controlled inventory.

## Findings and fidelity

- `P2`: The initial Android review showed a clipped Automations label and an oversized activity chart. The final layout gives the label additional width and bounds the chart height.
- `P2`: The initial voice transcript included tool summaries. Conversation mode now shows chat messages only and uses the server's working state for activity feedback.
- Typography and spacing use the existing app controls and text scale. Mission keeps status shortcuts above the horizontally scrolling view selector. The More sheet retains three compact utility rows.
- Colors follow the user's theme and accent. The reference uses blue, while the emulator uses green. Live values and available plugin chips depend on the connected server.
- The conversation waveform, compact transcript and edge fades preserve room around the voice cue. The More sheet overlays the current destination and retains its navigation context.

## Follow-ups

iOS visual verification remains outstanding because no iOS simulator runtime is installed in this environment. Physical-device microphone recognition, VoiceOver/TalkBack and a live server with a GUI plugin still need verification. The emulator screenshot does not establish those checks.

## Validation

The commit gate, affected browser flows, Storybook build and documentation checks were run. Android debug compilation and the emulator screenshots provide native Android evidence. Human validation of the modified browser tests remains required by the repository guidance.
