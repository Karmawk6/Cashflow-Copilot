# What's New in Duebird — in plain English

_Last updated: August 5, 2026_

Duebird is your assistant that automatically chases clients who owe you money.
Here are the recent changes, in plain English with no technical jargon — newest first.

## Early August 2026 — the Inbox: draft and send emails to any client

### "Follow-Ups" is now your Inbox

**The problem:** You could only draft an email when Duebird put an item in your queue — an
overdue invoice, a stale proposal. If you just wanted to email a client directly — a reminder
about a specific invoice, a heads-up about a new one, or a quick note — there was no way to
start one yourself from inside Duebird.

**What's new:** The **Follow-Ups** page is now your **Inbox**. It keeps everything you had —
your priority-sorted follow-up queue lives on the **Follow-ups** tab, unchanged — and adds:

- A **"Draft email" button** that lets you start an email to *any* client from scratch. It
  walks you through it: pick **who** it's for, pick **what it's about** (a payment reminder, a
  new invoice, or anything else), then choose how to write it — **from a saved template**,
  **write it yourself**, or **let AI draft it** (just tell it what you want to say). Edit
  anything, then send.
- A **Sent** tab that lists the emails you've already sent to clients, so you have a record in
  one place.

A couple of honest notes:

- This is for **sending**. Client replies still land in your own email inbox (that's where your
  reply-to points), not back inside Duebird — so the Inbox isn't a two-way conversation yet.
- A freeform "Other" email is treated like marketing under anti-spam law, so it needs your
  business mailing address on file (Settings) and respects a client's unsubscribe. Payment
  reminders and new-invoice notices are transactional and always send.

Everything still runs on the same guardrails: it won't let you email a client too often without
a heads-up, it warns before a firm tone to a reliably on-time payer, and nothing goes out until
you hit send.

## Early August 2026 — amounts now show the exact cents

### No more rounding on dollar amounts

**The problem:** Amounts were being rounded to whole dollars everywhere they showed up —
including in the payment reminders we email your clients. So a `$235.45` invoice went out
saying `$235`, and a `$999.99` one could even read as `$1,000`. The correct amount was always
stored safely; only the *display* was dropping the cents.

**What's new:** Every dollar amount now shows to the exact cent — `$235.45`, `$750.00`,
`$1,000.00` — across your dashboard, invoices, the weekly digest, and the reminder emails your
clients receive. Nothing about your data changed; the numbers just read correctly now.

## Early August 2026 — close your account whenever you want

### A "Delete account" button in Settings

**The problem:** There was no self-serve way to close a Duebird account. If you wanted to
leave, you had to ask us to do it for you — and our privacy policy already promised you could
delete your account yourself.

**What's new:** Settings now has a **Danger zone** at the bottom with a **Delete account**
button. It permanently deletes your account and **everything** in your workspace — clients,
proposals, invoices, and follow-ups — in one go. Because it can't be undone, we make you
**type `DELETE`** to confirm first. Once it's done, you're signed out and sent back to the
login screen with a note confirming the deletion.

- **Only the workspace owner** sees it — a single teammate can't wipe the whole team's data.
- If you still have **teammates**, the button is **switched off** until you remove them first
  (in Settings → Team). Deleting the workspace erases the shared data for everyone, so we don't
  let it happen by surprise while others are still relying on it.

_Founder note:_ deleting your account frees up your email to sign up fresh later if you ever
want to come back.

## Late July 2026 — a setup checklist for new accounts

### A guided "get started" card on your dashboard

**The problem:** A brand-new Duebird account opens to a dashboard full of zeroes, with no
obvious first move. The handful of things that actually get you to value — adding your
clients, saving a payment link, seeing the emails Duebird will send, and sending that first
follow-up — were spread across different screens.

**What's new:** New workspaces now see a friendly **checklist card** at the top of the
dashboard with four steps:

1. **Import or add your first clients**
2. **Add your payment link**
3. **Review your email templates**
4. **Send your first follow-up**

- **Each step ticks itself off** the moment you've actually done it — there are no boxes to
  check by hand. Add a client and step one is done; save a payment link in Settings and step
  two is done; and so on.
- **Every step is a shortcut** — click it to jump straight to the right screen.
- A little **progress bar** shows how far along you are, and once all four are done the card
  gives you a quick "you're all set" and **disappears for good**. Prefer to skip it? There's
  an **X** to dismiss it, and it won't come back.

_Founder note:_ the card only shows to the workspace owner (the person setting things up), and
it's a place to save a **default payment link** for your workspace, right from Settings.

## Late July 2026 — snooze a single reminder

### "Snooze" a follow-up until you're ready

**The problem:** Sometimes one specific reminder just isn't for today — a client asked for a
few days, or you know you'll deal with it next week. Skipping it only clears it until tomorrow,
and pausing the client silences *everything* for them. There was no "just this one, just for a
bit" option.

**What's new:** Every item in your follow-up list now has a **Snooze** button. Push it off for
**3 days, 1 week, or a date you pick** — that one item disappears from your list and comes back
on its own on the day you chose, marked "snoozed on {date}." Everything else for that client
stays exactly as it was.

- It's smarter than a plain reminder: if the unpaid invoice gets **more overdue** while it's
  snoozed, it comes back at a **higher priority**, not the old one — so snoozing never quietly
  lets a debt go cold.
- Snoozed items are kept out of your dashboard's "due today" count **and** your Monday summary
  email, so those numbers always reflect what's actually on your plate.
- Each item keeps a little **History** you can expand to see when it was snoozed and brought
  back, and there's a **"Bring back now"** button if you change your mind.

## Late July 2026 — imports, a weekly summary, and unsubscribes

### "Do not chase this client" switch

**The problem:** Sometimes you agree to a payment plan offline, or a client is going
through a hard time, and you want Duebird to leave them completely alone — but the
temporary pause button wasn't meant for "indefinitely."

**What's new:** Each client now has a **"Do not chase"** switch. Turn it on and Duebird
stops queueing *every* kind of automated follow-up for that client, and cancels anything
already waiting — while still generating their recurring invoices, so billing keeps going.
You can still email them by hand. They're clearly marked so it's obvious automation is off.

### Your Monday-morning summary email

**What's new:** Every Monday, Duebird can email you a **one-glance summary of your week**:
how much you collected in the last 7 days, what's still outstanding and overdue, how many
follow-ups you handled versus skipped, and which clients have been sitting in your queue for
over a week — with a link straight into the app. It's **on by default** and you can switch it
off anytime in **Settings** (nobody with an empty account gets one).

### Unsubscribe links + your business address (email-law compliance)

**The problem:** Sales-type emails — proposal nudges and check-ins with quiet leads — legally
need a physical mailing address and a real way to unsubscribe. Straight payment reminders don't.

**What's new:** Add your **business mailing address** once in Settings. From then on, those
sales-type emails automatically include your address and a one-click **Unsubscribe** link (you
can't send them until the address is filled — Duebird tells you why). If a contact unsubscribes,
they stop getting sales emails but **still receive their invoice reminders**, and they're marked
"opted out of marketing" on their profile. Your address is added to invoice reminders too — it
costs nothing and looks professional.

### Import from QuickBooks (early access)

**What's new:** Pilot workspaces can now **pull their invoices in from QuickBooks Online**
automatically. Duebird matches your QuickBooks customers to your clients (with a review screen
for anything unclear) and keeps the imported invoices up to date. Imported invoices are
read-only in Duebird so the two systems never fight over the numbers.

### Spreadsheet import, upgraded

**What's new:** The importer now takes **Excel files (.xlsx / .xls) as well as CSV**, figures out
your column names for you (and lets you fix any it can't), shows you a **preview with any problems
flagged before anything is saved**, and **catches duplicate invoices** so you can choose what to
skip.

## Earlier in July 2026 — teaching Duebird some manners

Duebird was being a little too pushy in a few ways, so we taught it some manners.

## 1. "My client already replied — stop bugging them" button

**The problem:** If a client emailed you back to say "I'll pay next week," Duebird
didn't know that (the reply goes to your own inbox), so it kept firing off
reminders and made you look disorganized.

**What's new:** There's now a **pause button** on each reminder and on the
client's page. Click it, pick **3 days / 7 days / 14 days / or a specific date**,
and Duebird goes quiet for that client until then — and then it automatically
wakes back up on its own. Paused clients get tucked into a greyed-out
"Paused until…" list so you can still see them at a glance.

## 2. "Don't email the same client twice in a row" safety net

**The problem:** Nothing stopped Duebird from emailing the same client two days
running, which feels like nagging.

**What's new:** In **Settings** there's now a control for the **minimum number of
days between emails to the same person** — it starts at 4. If you try to send
again too soon, Duebird gently holds it back and shows a "held" note, but you can
still click **"Send anyway"** if you really mean it. Set it to 0 to turn the
safety net off.

## 3. "They paid — stop chasing them, immediately"

**The problem:** When you marked an invoice as paid, the reminders already lined
up didn't disappear right away — they lingered until the next day's automatic
check, so a paid client could still get chased.

**What's new:** The moment you mark an invoice paid (or cancel or delete it),
those reminders **vanish instantly**. And if a client paid only *part* of a bill,
the reminder now shows the correct **remaining amount** (e.g. "$600 left")
instead of wrongly showing the original full amount.

## 4. "Be nice to your good clients" heads-up

**The problem:** Duebird would send the same firm, stern reminder to everyone —
even loyal clients who always pay on time.

**What's new:** If you're about to send a firm reminder to someone who's paid
their last few invoices promptly, Duebird pops up a friendly note:
_"This client always pays on time — maybe soften the tone?"_ You can click
**"Switch to friendly draft"** or **"Send as is."** It never blocks you; it just
gives you the nudge.

---

Everything above is **live on [duebird.io](https://duebird.io)** and was
tested end-to-end before release.
