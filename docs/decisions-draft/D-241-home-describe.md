## D-241 — "What do you want to make?" on Home: Describe your design from the dashboard

D-230 built Describe your design for the studio menu and left it ready for Home, but not placed there. This puts it on the Home dashboard (`/home`).

**Where and when.** A box headed "What do you want to make?" sits above the three Create tiles, under the greeting and any notice. It shows only when the person is signed in and the AI service says it is on (`GET /api/ai/status` returns `enabled` and `signedIn`). Signed out, Home makes no AI request at all. Signed in with AI off, or before the answer comes, Home draws nothing new, so nothing moves on a visit without AI.

**What it holds.** One text field ("Say what it is for, in a few words"), a Describe your design button, three example buttons (A Friday bread offer, Our new opening hours, A birthday wish for a customer) and a line with the cost: "Three designs to choose from · uses 10 credits of your 30 credits". An example fills the field and puts the cursor in it, so the person can add detail before going on.

**What the button does.** It opens the studio's own Describe your design window, with the typed words already in it. The person sees the credits, the privacy note, Image or Video and the shape there, and nothing is sent until they press Make three designs in the window. The three pictures come from the same picker (`VariationsPicker`). The design picked is saved to this device as a new design, made the last one opened, and opened in the studio by its address (`/studio?project=…`), as Home opens any design (`src/home/openMadeDesign.ts`). On Home there are no photos of the open design to deal in, and the shape starts at Square 1:1.

**Keeping Home light.** The box itself is small and part of Home. The window, the picker and the template catalogue (D-230) are fetched the first time the box is used: when the field gets focus, an example is pressed or the button is pressed. Home's first load is as the speed pass (D-236) left it. Because Home has no editor, the window gets its own media store there for drawing the pictures (`src/home/HomeDescribeWindow.tsx`).

**Layouts and access.** On a computer the field and button share a line, with the examples below. On a phone (390 wide) the button goes under the field at full width and the examples wrap, one to a line where needed. Every field and button is at least 44 pixels tall, the field has a label for screen readers, and Tab moves from the field to the button. Closing the window puts the cursor back in the field.

**Tests.** `src/home/homeDescribe.test.ts` checks when the box shows, its words and examples, and that a picked design is saved, made the last opened and opened by its address. `tests/visual/homeDescribe.spec.ts` uses a stand-in AI service on a computer and a phone: the box above the tiles, no window code on first load, 44-pixel targets, an example and the keyboard into the window with the words carried over, nothing sent before Make three designs, three drawn pictures, and the picked design open in the studio. Two more cases check that a signed-out Home shows no box and never asks the AI service, and that a signed-in Home with AI off shows no box.

**Choices made for the owner (reversible).**
- The button opens the window rather than sending at once, so the cost and privacy note are always seen before credits are spent.
- An example fills the field rather than opening the window straight away.
- After a design opens from Home, the studio does not show the "Change it by asking" offer it shows after Describe in the studio (D-238): that needs a new address flag in the studio. It can be added later.

Considered and not done:
- Sending the words straight from Home with the cost on the button: quicker, but the privacy note and the Image or Video and shape choices would be skipped or need repeating on Home.
- Loading the window with Home: it would add the template catalogue (about 40,000 characters) to every visit, against D-236.
- Showing the box signed out with a sign-in prompt: it would ask the AI service on every signed-out visit and add a box most visitors cannot use yet.
- Scrolling the examples sideways on a phone: the third example was cut off and easy to miss; wrapping shows all three.
