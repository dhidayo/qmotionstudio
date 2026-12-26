## D-243 — word-by-word subtitles: "Word by word" and "Big words"

Subtitles (D-239) showed a whole line at a time. Short social videos now commonly show each word lighting up as it is said, or a few large words at a time. Two looks are added beside Box and Outline.

**Word by word.** The line on screen is drawn in white with a dark outline, and the word being said is drawn in the highlight colour. The lit word is the last one to have started: nothing is lit before the first word, and a pause keeps the last word lit rather than flicker it off and on.

**Big words.** One to three words at a time, large (about 1.8 times the line size) and in capitals, the word being said lit the same way. A group ends after three words, at a comma or full stop, or before it would pass 16 characters, so it stays readable at that size. The first group shows until the speaking starts.

**The highlight colour.** The brand kit's accent, when it has at least 7:1 contrast with the black outline (WCAG's enhanced level, so only a light, bright colour) and is plainly different from the white words (at least 1.3:1 against white). Otherwise a strong yellow, `#ffd43b` (about 14:1 on black). The first screenshots used a mid purple accent that passed 4.5:1 but was hard to read over a photo, so the bar was raised from 4.5:1 to 7:1. The picker explains this in one line.

**Word timings.**
- *From the service.* Workers AI Whisper already returns each segment's `words` with `start` and `end`, and `server/ai/transcriber.ts` already read them (D-239). They were used only to split lines; now they are kept on each line as `words: { text, startMs, endMs }[]`, on the project clock, one per space-separated word of the line, inside the line and in order. Times are kept only when the service gave them; times shared out by length are not stored.
- *Lines without them.* Lines written before D-243, typed by hand, or where the service gave no word times have no `words`. They still work: the words are shared out over the line by length at drawing time, so a long word stays lit longer than a short one.
- *Reading back.* A saved line's `words` are checked like the rest (`readSubtitles`): kept only when there is exactly one per word of the line, with number times, then clamped into the line and put in order. Anything else is dropped, and the line falls back to shared-out times. An unknown look falls back to Box.
- *Migration.* The shape change is a new optional field, so no `schemaVersion` step is needed: designs from before D-243 open unchanged (tested through `migrate()`), and the reader above handles any value.

**Editing.** When the person changes a line's words, words left as they were keep their times (matched by longest common sequence). A word put in place of another, between the same kept words, takes its time. New words share the time between the kept words either side; if that is under 80 ms a word, the neighbouring words give theirs up too, until there is room or the whole line is shared out again. A removed word leaves the others where they were. When a line's start or end changes, its word times move and stretch with it. Every change stays one undoable action.

**Preview and export match.** The looks are drawn by the one renderer the preview and the export share (`src/core/render/subtitles.ts`), as a function of the moment alone, so the frame the file has at a moment is the frame the preview showed there. The whole run is laid out once, centred and wrapped, and each word is drawn where it fell in its own colour. The .srt download stays a line at a time.

**Reduced motion.** In the studio preview only, when the person has asked for less motion, Big words shows the whole line, lit word by word, instead of flashing a few words at a time. Word by word is unchanged there: only a colour changes, nothing moves. The export always keeps the chosen look. This is a new `stillWords` switch on the render rig, set only by the studio's own preview.

**Picker.** The Look picker has four choices: Box, Outline, Word by word, Big words. On a phone they sit two to a row so no name is cut short.

**Tests.** Unit tests for keeping, reading, sharing out and editing word times, Big words groups, the highlight colour, the old-design migration and the drawing (the lit word changes on exactly its first millisecond); a browser test with the transcription faked, on a computer and a phone; and an export test checking that the lit word in the file is in the same place as in the preview at two moments, and not the other moment's place.

Considered and not done:
- *Using the accent at 4.5:1.* That is enough for plain text, but a mid-tone accent on a thin outline over a moving photo was hard to read in testing.
- *Storing shared-out times on every line.* It would make old and new lines look alike, but would freeze a guess as if it were heard, and an edit could not tell the two apart.
- *A box behind the line for Word by word.* The outline reads over any video and lets the accent colour stand out; a box would dull it. Box remains available for whole lines.
- *A pop or bounce on the lit word.* It would add motion the reduced-motion rule then has to remove, and a scale change makes words jump about. Colour alone is clear.
- *A colour picker for the highlight.* The brand accent keeps designs consistent; a separate choice can come later if people ask.
- *Word-level .srt (or another format with word times).* Platforms take plain .srt lines; word timings in a download would not be shown by most of them.
- *A `schemaVersion` bump.* Nothing old needs converting; a bump would only stop older builds opening new designs.

Choices made for the owner (reversible): the 7:1 bar and the yellow default; the 16-character and three-word limit for Big words; capitals for Big words; Big words held to the whole line under reduced motion in the preview, Word by word left as it is.
