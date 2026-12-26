# D-244: Voice-over with headphones, and Add to a design from the Inbox

**Status:** draft, for the owner's approval. Built on branch `voice-extras`; not published.

## Context

Two gaps were left by the last round of features:

- **Voice-over (D-240)** keeps the studio silent during a take, so the music never leaks from the speakers into the microphone. People wearing headphones cannot hear the music they are speaking over, which makes timing hard.
- **Use in design (D-237)** only works where a design is open: in the studio's comments and in the Inbox window over the studio. On the Inbox page and the Inbox over Home, a file has Save only, so the person must save it and add it again from their device.

## Decision

### 1. "I'm wearing headphones: let me hear the design"

- A switch in the take window, shown from the moment Record is pressed until the take rolls (during "Allow the microphone" and the 3-2-1). It is also in the voice-over's own panel, beside "Lower other sounds while I speak".
- **Off by default.** One plain line under it says why: "Off unless you turn it on: through speakers, the design's sound would be recorded along with your voice."
- **On:** the design plays during the take, lowered as it will be under the finished voice. A stand-in for the take, from where it starts to the end of the video, goes through the same lowering rules as a real take (`src/core/audio/takeMix.ts`). It has no media, so nothing is played for it. When a take is recorded again, the old take is left out, and its own music setting is kept.
- **Off:** silence, as before.
- **Remembered on this device only** (`localStorage` key `ms.voiceHeadphones`), like Pause previews. The same person may wear headphones at one computer and not at another.
- The microphone asks for echo cancellation, noise suppression and automatic gain either way, as it already did.
- The switch is a real switch (`role="switch"`), 44 pixels tall, with its state in words ("On"/"Off") as well as by its look.

### 2. Add to a design

- Where no design is open (the Inbox page, the Inbox over Home), each file has **Add to a design** beside Save. In the studio, Use in design stays as it was.
- It opens a dialog (a sheet on phones) listing the person's recent designs, from this device and the account, merged in time order as Home merges them (up to 8), plus **New design**.
- **Rules are the same as Use in design:** a picture can go in any design; a video clip or a sound only in a video design. For clips and sounds, only video designs are listed, the dialog says so, and New design starts a video. For pictures, New design starts an image.
- Picking a design saves a small note in **this tab's session storage**: the file's id, name and checked type, which design, and the time. The studio then opens that design (`/studio?project=<id>` or `/studio?new=video|image`). **Nothing about the file is in the address, and the file itself is never carried.**
- Once the studio has opened the design, it reads the note once and removes it. It checks that the open design is the one asked for, fetches the file by its id with the person's own session, and adds it through Use in design's own path: the same checks, one step to undo, and the same messages ("Added to your design." or the plain failure).
- The studio refuses a note that is more than 10 minutes old, that is dated in the future, or that is not well formed (for example, an id that is not a plain id). Reloading never adds the file twice.
- If the design could not be opened, nothing is added and the person is told so.

## Considered and not done

- **Headphones on by default, or detecting headphones.** Browsers do not reliably say whether sound goes to headphones or speakers, and guessing wrong records the music into the take. Off by default is the safe choice.
- **Letting people change the switch mid-take.** Changing it mid-take would reschedule playback while someone is speaking. It is shown before the take rolls, and its state is said during the count-in.
- **Software echo removal of the music from the recording.** This would be heavy and imperfect. The browser's own echo cancellation is asked for, and headphones are the reliable answer.
- **The attachment id in the address** (for example, `?addFile=<id>`). It would be harmless in itself, but it is easy to share or bookmark, which could re-add a file later. Session storage keeps the note to this tab, for one use.
- **Carrying the file itself** (as data in storage or the address). This was rejected: it is large, and the rule is that file contents never travel this way. The studio fetches the file by id with the session.
- **Listing team designs shared by others.** The list shows the person's own designs, as Home's Continue editing does. Team designs open in a different way, and their edit rights vary. This can be added later if people ask for it.
- **Image designs taking clips or sounds.** Not allowed, as with Use in design and + Video clip.

## Decisions for the owner

- The switch is off by default and remembered per device. Its wording follows the request.
- Add to a design lists up to 8 of the person's own recent designs; team designs are not listed.
- The note expires after 10 minutes.

## Approved by the owner (26 December 2026)

The cookie and storage policy (`src/legal/content/cookies.tsx`, the list of things kept in the browser) needs two new lines. They are **not** in this commit, because the legal pages are the owner's to approve. Until they are added, the storage audit unit test (`src/legal/storageAudit.test.ts`) fails on purpose, naming these two keys. Both are necessary and functional, and the promise of no analytics, advertising or tracking still holds.

Proposed wording, in the policy's own columns (key, where kept, what it is for, how long it lasts):

1. **`ms.voiceHeadphones`**, kept on this device (local storage).
   - *What it is for:* "That you said you wear headphones when recording a voice-over, so the design is heard while you record. Holds only the word on."
   - *How long it lasts:* "Until you change it or clear site data"
2. **`ms.addToDesign`**, kept in this tab only (session storage).
   - *What it is for:* "When you use Add to a design in the Inbox: which file and which design, so the studio can add the file once the design opens. Holds the file's id, name and type, never the file itself."
   - *How long it lasts:* "Until the studio opens, ten minutes at most, or you close the tab"

As code, ready to paste beside the `ms.previews` line:

```tsx
  { necessary: true, key: 'ms.voiceHeadphones', where: 'local', purpose: 'That you said you wear headphones when recording a voice-over, so the design is heard while you record. Holds only the word on.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.addToDesign', where: 'session', purpose: "When you use Add to a design in the Inbox: which file and which design, so the studio can add the file once the design opens. Holds the file's id, name and type, never the file itself.", lasts: 'Until the studio opens, ten minutes at most, or you close the tab' },
```

## Also fixed

- **Discard during a take could keep it (D-240).** Discard paused the clock while the "video ended" listener was still attached, and that listener could keep the take. The listeners are now removed first. The test "the studio is silent while recording, and Cancel keeps nothing" failed about 1 run in 3 before the fix, and passed 32 of 32 runs after it.

## Files

- `src/ui/audio/headphones.ts`, `src/core/audio/takeMix.ts` (+ test), `src/ui/audio/VoiceOverRecorder.tsx`, `src/ui/audio/voiceOver.ts`, `src/ui/inspector/VoicePanel.tsx`, `src/ui/shell/AppShell.tsx`
- `src/messages/addToDesign.ts` (+ test), `src/messages/AddToDesignDialog.tsx`, `src/messages/Attachments.tsx`, `src/messages/inDesign.ts`, `src/ui/editing/PendingAttachment.tsx`
- Tests: `tests/visual/voiceOver.spec.ts` (fake microphone), `tests/accounts/addToDesign.spec.ts`


No database changes, no new dependencies, and no change to the security headers.
