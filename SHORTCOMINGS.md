# Fab_art Studio — Shortcomings to fix

The list of things that don't work well yet. We'll work through it next week.
Tick a box (`[x]`) when something is done.

**Last updated:** 21 Dec 2026

---

## 1. Your list

Write anything you notice here: what you tried, what happened, and what you expected.
One line is enough. Screenshots help.

- [ ]
- [ ]
- [ ]

---

## 2. Already known

### People and roles
- [ ] **A person can have only one role.** For example, someone can't be both *Uploader* and *Social media*.
  Today the role decides everything they can see, and it's checked on the server for every request.
  Fix: let a person have several roles and see everything any of their roles allows.
  This also needs the Team page to show tick boxes instead of one role choice.

### Orders and data
- [ ] **Order numbers aren't locked as unique yet.** Fix the duplicates and the missing number on
  **Settings → Order number check** until it says "All clear". Then run the last database upgrade (`0008`).
- [ ] **Old orders still ask "Were these delivered?"** Answer them on Home or Pending.
- [x] **No saved measurements per customer.** Solved by **Phase 6**: every order has parts (suit, salwar,
  lehenga…), each with its own measurement card, remembered per customer. Live once `alembic upgrade 0009` is run.
- [x] **No boutique manager role** to give out and check the work. Added in **Phase 6**.
- [ ] **The order scanner doesn't read measurements.** Measurements on the paper form are typed in by hand for now.
- [x] **One advance can't cover several suits.** A customer booking 3 suits often pays one advance for all of
  them, but the app keeps the advance on each suit separately, and a bill can't take a new advance. Built as
  **Phase 8** in ROADMAP.md (advances for one or many suits, also added while making a bill). Needs upgrade 0010.
- [x] **Paid bills could record too much money** when one suit's advance was more than its price. Fixed.
- [x] **Merging two customers lost the second one's measurements.** They move to the kept customer now.
- [x] **Measurements one part at a time.** Several parts can be added together, and a measurement typed once can
  go on several parts ("Measure several parts together").
- [ ] **No cost per step, so no profit per suit.** Profit today is only money received − salaries. Planned as
  **Phase 7** in ROADMAP.md (cost on every step, profit per suit and per month).
- [ ] **When checking a scanned order, the scanned page isn't shown next to the fields**
  (ROADMAP section 9, idea 1).

### Photos
- [ ] **A real photo upload hasn't been confirmed yet** on the live app, with the Cloudinary key in Render.
  Test: add a photo to an order, and add one while creating an order.
- [x] **Some photos wouldn't upload** (3 Dec). Photos the browser can't open (often iPhone HEIC photos) are now
  sent to Cloudinary as they are, uploads retry once when the connection drops or the server is waking up, and
  a photo over 10 MB says so instead of a general error.
- [x] **Old finished suits with no bill** (3 Dec). Uploading or adding an order has an **"Already paid in full"**
  switch (total paid + date), so no bill is needed. Orders already saved get an **"Already paid"** button under
  Bills → To bill and on the customer's Payments view.

### Payments and bills on the order page (suggestions, 2 Dec)
- [x] **Owner buttons right under the payment steps on the order page.** *(built 3 Dec)*
  - **Under "1. Advance":** an **"Add advance payment"** button that opens a small form (amount and date),
    so the advance can be recorded without going through Edit order. If an advance is already there, the button
    changes it.
  - **Under "2. Bill":** a proper **"Make bill"** button instead of today's small "Create bill →" text link.
    It starts a bill for this customer with this suit already ticked. When the suit is already billed, it shows
    "Open bill B-…".
  - Owner only, like making bills today. The uploader keeps recording payments as now.
- [x] **Editing a bill that's already paid takes too many steps.** *(built 3 Dec)* Today a paid bill is locked (on purpose: its
  payment is already counted as money received). You tap "Undo payment", then edit, then mark it paid again.
  Suggestion: an **Edit** button on paid bills that explains this and offers **"Undo payment and edit"** in one
  tap, then asks whether to mark it paid again on the same date. The money records stay correct, and every step
  goes in the activity log.

### Customer page (suggestion, 2 Dec)
- [x] **Opening a customer shows a WhatsApp-style chat, but what we want to see is their suits.** *(built 3 Dec)*
  Today the customer page is a chat timeline: orders as green bubbles, bills as white bubbles.
  Suggestion: open on **all the suits this customer has booked**, as cards (newest order number first), each with:
  the suit's photo, order number, design, stage (received / in work / ready / delivered), delivery date and
  payment state (advance / billed / paid).
  - At the top: the customer's name, phone (call / WhatsApp buttons), number of suits and anything still owed.
  - Filters: All / Still being made / Ready / Delivered.
  - Bills and notes & measurements stay on the page, below the suits or on their own tab, not mixed in as chat
    bubbles.
  - Keep the "New order for …" and "Create bill" buttons.

### Bills on WhatsApp
- [ ] **Bills can't go to a customer's chat fully automatically.** "Send to … on WhatsApp" gets as close as a
  website can: on phones it opens WhatsApp with the bill picture and message (you pick WhatsApp Business, then
  the customer); on laptops it copies the picture and opens their chat (you paste and send).
  Sending a picture straight to one number with no taps needs the paid **WhatsApp Business Platform API**
  (Meta approval, an approved message template, roughly ₹0.15–0.80 per message; check Meta's current rate card).

### Calendar
- [ ] **Orders have dates but no times,** so the Week view has rows for deliveries / trials / work instead of hours.
  If trials have fixed times, we could add a time to trials and show them by hour.

### Hosting and speed
- [ ] **The app is slow after a quiet spell.** Render's free plan sleeps after about 15 minutes, so the first open
  takes 30–60 seconds. Since 21 Dec the app waits for it instead of saying "check your internet", but the
  first open is still slow. The fix is Render's paid plan (about $7/month), or an uptime checker (below).
- [x] **Uptime checker** (26 Dec): `.github/workflows/keep-awake.yml` opens the server every 10 minutes from
  9 AM to 7 PM India time, so it stays awake in shop hours (after 7 PM it sleeps and the app waits for it), and GitHub emails the owner if it doesn't answer. See runs on GitHub → Actions.
  GitHub may run it a few minutes late, so the server can still fall asleep now and then. GitHub stops
  scheduled runs in a repository with no changes for 60 days (it emails first): then press "Enable".
  Keeping a free server awake bends Render's free-plan rules; the clean alternative is the paid plan.
- [ ] **PDF scanning stops after about 20 scans a day** (Gemini's free limit). The fix is a paid Gemini key,
  which is cheap per scan.
- [ ] **The old PythonAnywhere site is still online.** It runs old code against an old copy of the data. Delete it
  (Web tab → Delete), so nobody uses it by mistake.

### On your PC
- [ ] **`Start-Boutique-App.bat` won't start.** The PC's own database copy needs the photos upgrade (`0007`).
  The live app is not affected.
- [ ] **`Backup-Boutique-DB.bat` still points to PythonAnywhere.** Use `backup-neon.py` instead (below), and
  delete the old `.bat`/`.ps1` some time.
- [x] **Backups:** `repo\backend\.venv\Scripts\python.exe backup-neon.py` (in the BoutiqueManagement folder)
  copies the live database, checks every table, then keeps only the newest backup (21 Dec).

### Quality
- [ ] **No automated tests.** Every change is checked by hand and with screenshots. A small set of tests for
  login, saving orders, bills and photos would catch mistakes before they go live.

### Open questions (ROADMAP section 11)
- [x] Should the uploader see all earnings and reports? **No** (21 Nov): the uploader sees order counts, what's
  still being made and who hasn't paid, but not money received, order values or the monthly / yearly reviews.
  (They still see amounts on single orders and bills, to make bills and record payments.)
- [ ] Should workers see customer names?
- [ ] Should the social media person see prices?
- [ ] Which platforms do you post on?

---

## 3. Done recently

- [x] **One advance for several suits** (Phase 8), also added while making a bill; measuring several parts
  together (19 Dec).
- [x] "Check your internet" when the server was waking up: the app now waits up to a minute (21 Dec).
- [x] Logged out after 30 days even when using the app: logins now renew themselves (21 Dec).

- [x] Bills: a **To bill** tab — ready or delivered suits with no bill, and bills not paid yet (3 Dec).
- [x] Bills: suit photos next to each order number when making a bill (3 Dec).
- [x] Bills always go out in English (screen, picture and WhatsApp message) (3 Dec).
- [x] Workers (and the social media person) open the app straight on their own first screen (3 Dec).
- [x] Monthly salaries per person and **profit** (money received − salaries) in the monthly and yearly
  reviews (3 Dec).
- [x] **Orders missing details** screen: orders without the customer's name, phone number or a photo (3 Dec).
- [x] Settings → **Storage used**: Neon database and Cloudinary photo usage against the free plans (3 Dec).

- [x] Backend moved from PythonAnywhere to Render; data moved to Neon (13 Nov).
- [x] Photos on orders, through Cloudinary (21 Nov).
- [x] New design: round shapes, cocoa / warm grey colours, earthy status colours, new logo, new welcome page (21 Nov).
- [x] Week view in the calendar; photos while adding or uploading orders (21 Nov).
- [x] Phone tab bar scrolls and shows every screen, not only 5 (21 Nov).
