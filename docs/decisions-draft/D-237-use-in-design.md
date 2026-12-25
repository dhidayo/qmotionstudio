## D-237 — Use in design: a file on a message or a comment goes straight into the open design

The owner asked on 25 December 2026 for the step D-234 left for later: a picture, video or sound sent in a message or on a comment should go into the design with one click, instead of Save and then adding it again from the device.

**Where it shows.** Beside Save on each file, whenever a design is open in the studio: in the comments panel (a sheet on a phone) and in the Inbox when it opens as a window over the studio. The Inbox page and the Inbox over Home have no open design, so their files keep Save only. The studio provides the action (`src/ui/editing/InDesignProvider.tsx`, around the comments and the Inbox window in `AppShell`); the message list only reads whether it is there (`src/messages/inDesign.ts`), so neither the Inbox page nor Home downloads any of the studio for it.

**What it does.** The file is read with the person's own session, from the same address the picture is shown from, and handed to the studio's own way in for that kind of file, so every check, limit, placement and message is the one people already know:
- a picture goes in as + Photos puts one: in place of the next sample photo, or on top where the design has no photo spots, with the same toast ("Your photo replaced a sample.") and kept with the design's photos;
- a video clip goes in as + Video clip does, as a layer at the playhead, only in a video and only where + Video clip is allowed;
- a sound goes in as "Upload your own sound or music" does, as a clip from the start of the video, selected, only in a video.

Each is one step to undo. The button says "Adding…" while it works, then "Added to your design." beneath the file, or "That file could not be added. Try saving it and adding it from your device." A design the person may only view offers nothing, as + Photos is not offered to them either. On a phone, Save and Use in design are each at least 44 pixels tall.

**What a picture design offers.** A picture design takes pictures only: a clip or a sound in a message has Save there, and Use in design once a video is open.

**Tests.** `src/messages/inDesign.test.ts` covers which kinds each design takes and how a file is read. `tests/accounts/useInDesign.spec.ts`, against the real Worker: a picture from the team chat and one from a comment fill two photo spots, Undo and Redo take the first out and back, the Inbox page has Save only, the phone's Inbox window and comments sheet work with full-size targets, and in a video a clip and a sound are added while a picture design offers Save only.

**Considered and not done.**
- Showing Use in design on the Inbox page or over Home, opening the studio first: it would have to choose which design to open and leave the page; for now the person opens the design, then uses the file.
- Asking where a picture should go (which spot, or on top): + Photos already has one clear rule, and a file from a message should land where the same file from the device would. The photo can be moved or swapped afterwards.
- Downloading through Save and reading the downloaded file: a browser does not hand a downloaded file back to the page; reading it directly is the same file, with the same session, and nothing new is sent anywhere.
- Copying the file into the design's storage on the server without the device: the studio decodes and checks media on the device, as it does for every file a person adds.
