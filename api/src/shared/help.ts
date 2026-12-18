/**
 * The help guide's topics (the site's /help pages). One list for the site and the API: the site shows
 * them, and the API takes view counts only for these ids. To add or change a topic, edit this file;
 * screenshots are made by web/scripts/help-shots.mjs against the preview server.
 *
 * In `steps` and `tips`, **text** is a button or label exactly as the site shows it.
 */
import type { Feature } from "./features.js";
import type { Role } from "./permissions.js";

/** Who a topic is for. People can be more than one (a coach who's also a parent). */
export const HELP_ROLES = ["parent", "staff", "admin"] as const;
export type HelpRole = (typeof HELP_ROLES)[number];
export const HELP_ROLE_LABELS: Record<HelpRole, string> = {
  parent: "Parents",
  staff: "Coaches and coordinators",
  admin: "Team admins and finance"
};

/** Which help roles a team role reads. */
export function helpRolesFor(roles: readonly string[]): HelpRole[] {
  const out = new Set<HelpRole>();
  for (const r of roles as Role[]) {
    if (r === "parent") out.add("parent");
    if (r === "coach" || r === "coordinator" || r === "food") out.add("staff");
    if (r === "admin" || r === "finance") out.add("admin");
  }
  return HELP_ROLES.filter((r) => out.has(r));
}

/**
 * Where a topic's contextual help (the "?" button on a team) shows it: the team page, and for a
 * tournament its section ("tournament" alone is the game-day sheet).
 */
export type HelpPlace = "home" | "schedule" | "tournaments" | "tournament" | "tournament:ref" | "tournament:meals" | "tournament:travel" | "tournament:matches" | "stats"
  | "fund" | "roster" | "info" | "members" | "communications" | "account" | "email";

export type HelpTopic = {
  id: string;
  title: string;
  role: HelpRole;
  /** One sentence for search results and lists. */
  summary: string;
  /** Other words people search with. */
  keywords: string[];
  steps: string[];
  tips?: string[];
  /** Screenshot under the site's /help/ folder, and what it shows (its alt text). */
  shot?: { file: string; alt: string };
  /** "Take me there": a page on the team (relative to /teams/<id>/) or an absolute path. */
  go?: { label: string; path: string };
  /** The team feature it needs; when the team has it off, the topic says so. */
  feature?: Feature;
  places: HelpPlace[];
  related: string[];
};

export const HELP_TOPICS: HelpTopic[] = [
  // ——— Parents ———
  {
    id: "join-team", role: "parent", title: "Join your team from the invite email",
    summary: "Create your account with the address the invite went to, and the team shows up on Your teams.",
    keywords: ["invite", "sign up", "signup", "create account", "register", "join", "login", "log in", "password", "code", "verify"],
    steps: [
      "Open the email “You're invited to …” from Teem Hub and tap **Accept the invite**.",
      "Create your account with the same email address the invite was sent to. Choose a password.",
      "We email you a code. Enter it to confirm your address.",
      "Read and accept the privacy notice. Your team now appears on **Your teams**.",
      "Already have an account with that address? Just **Sign in**: the new team appears on Your teams."
    ],
    tips: [
      "The invite works only for the address it was sent to, and it expires. If it ran out, ask the coach or team coordinator to send a new one.",
      "Can't find the email? Check spam or promotions, then ask your coordinator to use **Email again** on the Members tab."
    ],
    shot: { file: "join-team.webp", alt: "The Your teams page after joining, with the team listed" },
    go: { label: "Create your account", path: "/signup" },
    places: ["home", "email"], related: ["change-emails", "answer-availability"]
  },
  {
    id: "answer-availability", role: "parent", title: "Answer In, Maybe or Out",
    summary: "Tell the coach whether your player is coming, on the schedule or straight from the reminder email.",
    keywords: ["rsvp", "availability", "attend", "attending", "coming", "going", "absent", "miss", "yes", "no", "respond", "reply", "reminder", "each day", "both days", "one day", "saturday", "sunday", "split"],
    steps: [
      "Open the team's **Schedule** tab.",
      "Find the practice or event and tap **In**, **Maybe** or **Out** under your player's name. It saves right away.",
      "Changed your mind? Tap a different answer. Tap the one you chose again to clear it.",
      "From the reminder email: tap **In**, **Maybe** or **Out** in the email, then tap the button on the page that opens to confirm. You don't need to sign in.",
      "A tournament over more than one day takes one answer for **Both days**. If your player can make one day but not the other, tap **Answer each day separately** and answer each day. **Same answer for both days** goes back to one answer."
    ],
    tips: [
      "The reminder email asks once for the whole tournament. Tap **Different for each day?** in the email to answer each day on the tournament page.",
      "The counts next to each date (“8 in · 1 maybe · 2 out”) show the whole team. Tap them to see who answered.",
      "More than one player on the team? Each one has their own buttons."
    ],
    shot: { file: "answer-availability.webp", alt: "A practice on the schedule with the In, Maybe and Out buttons" },
    go: { label: "Open the schedule", path: "schedule" },
    places: ["schedule", "home", "email"], related: ["add-to-calendar", "see-answers"]
  },
  {
    id: "ask-or-report", role: "parent", title: "Ask a question, report a problem or suggest an idea",
    summary: "Ask your team's coordinators or Teem Hub, report something that isn't working, or share an idea.",
    keywords: ["question", "ask", "contact", "support", "help", "problem", "bug", "broken", "not working", "error", "report", "idea", "suggest", "suggestion", "feedback", "coordinator"],
    steps: [
      "Tap **? Help** on any team page, or **Questions & feedback** at the bottom of any page.",
      "Choose **Ask a question**, **Report a problem** or **Suggest an idea**.",
      "For a question, choose who should answer: **your team's coordinator** (the schedule, dues, travel, the team) or **Teem Hub** (signing in, how the site works).",
      "Write it and tap **Send**. You get a reference number, and the reply comes by email."
    ],
    tips: [
      "Saw an error? Tap **Report this** next to it: the page and the error are filled in for you.",
      "A screenshot helps us see what you saw. It's kept for 60 days.",
      "Can't sign in? Use **Questions & feedback** at the bottom of the sign-in page.",
      "What you've sent, and the replies, are on your **Account** page."
    ],
    places: ["home"], related: ["add-to-calendar"]
  },
  {
    id: "add-to-calendar", role: "parent", title: "Add the schedule to your phone's calendar",
    summary: "Subscribe so your calendar keeps up with schedule changes, or add a single date.",
    keywords: ["calendar", "ical", "ics", "subscribe", "save", "iphone", "apple", "google", "android", "outlook", "phone", "export"],
    steps: [
      "Open the **Schedule** tab and tap **Subscribe to calendar** (or, on any date's **📅 Add to calendar** menu, choose **Every practice** or **Everything on the schedule**).",
      "Untick anything you don't want: **Practices**, **Tournaments** or **Team events**.",
      "Choose your calendar: **Apple Calendar**, **Google Calendar** or **Outlook**. It updates on its own when the coach changes or cancels a date.",
      "Just want one date? On the date's **📅 Add to calendar** menu, pick your calendar under **This date**."
    ],
    tips: [
      "On more than one team? On **Your teams**, use **One calendar for all your teams**: each event starts with the team's name.",
      "Calendar apps check every hour or so (Google can take most of a day), so urgent changes still come by email or text.",
      "Your calendar link is private. If you shared it by mistake, choose **Reset link** on Your teams; **Stop** takes the events out of that calendar.",
      "A single date you add is a copy and won't update. Using Outlook on a computer? Choose **Download .ics (Outlook desktop)** and open the file."
    ],
    shot: { file: "add-to-calendar.webp", alt: "The Add to calendar menu with Apple, Google and Outlook choices" },
    go: { label: "Open the schedule", path: "schedule" },
    places: ["schedule", "tournament"], related: ["answer-availability", "game-day-sheet"]
  },
  {
    id: "game-day-sheet", role: "parent", title: "Find the game-day sheet",
    summary: "Arrival time, court, uniform, what to bring and the tournament rules, all on the tournament's page.",
    keywords: ["tournament", "arrive", "arrival", "court", "uniform", "jersey", "wave", "address", "directions", "rules", "bring", "game day", "match"],
    steps: [
      "Open the **Tournaments** tab and tap the tournament.",
      "The **Game-day sheet** is the first section: when to arrive, where, the court and the uniform.",
      "Scroll for **What to bring** and **Tournament rules**.",
      "Tap an address to open directions, or a code to copy it."
    ],
    tips: ["The coach updates the sheet as the club posts courts and waves, so check it the night before."],
    shot: { file: "game-day-sheet.webp", alt: "A tournament's game-day sheet with arrival, court and uniform" },
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournaments", "tournament"], related: ["travel-plans", "meal-signup", "add-to-calendar"]
  },
  {
    id: "tournament-packet", role: "parent", title: "What's in the tournament packet email",
    summary: "The email before each tournament with the game-day sheet, your matches, your player's ref jobs and what to bring.",
    keywords: ["packet", "tournament email", "game-day", "arrive", "first match", "ref jobs", "jobs", "bring", "hotel", "update", "matches and jobs are in", "why did I get"],
    steps: [
      "Before each tournament the team emails a **Tournament packet**: dates and where, with a map link.",
      "The **Game-day sheet** part has arrival time, first match, where to meet, what to wear, waves, parking, admission and the team code, whichever the coaches filled in.",
      "**Your matches** lists the team's matches by day, including the matches the team works (refs). **Your jobs** lists your player's ref jobs, the ball cart or the volleyballs.",
      "On a travel weekend it also shows the team hotel, and reminds you if your travel plans aren't in yet.",
      "If the coaches enter matches or ref jobs after the packet went out, you get one short **your matches and jobs are in** email once they're done."
    ],
    tips: [
      "Matches are as the coaches entered them; the posted sheet at the venue wins on the day.",
      "An email that starts with **Updated:** was sent again by a coach because something changed."
    ],
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament", "email"], related: ["game-day-sheet", "change-emails", "ref-jobs"]
  },
  {
    id: "travel-plans", role: "parent", title: "Add travel plans for a tournament",
    summary: "Say how you're getting there and where you're staying, so the coordinator knows who's covered.",
    keywords: ["travel", "hotel", "lodging", "room", "stay", "drive", "driving", "flight", "carpool", "trip", "overnight"],
    steps: [
      "Open the **Tournaments** tab, tap the tournament, then **Travel**.",
      "**Team hotel** shows where the team is staying and the booking details.",
      "Tap **Add** with your player's name (for example “Add Ava's travel”).",
      "Fill in how you're getting there and where you're staying, then tap **Save travel plans**.",
      "To change them later, tap **Update** with your player's name."
    ],
    tips: ["Travel shows only for tournaments the coach marked as travel tournaments."],
    shot: { file: "travel-plans.webp", alt: "A tournament's Travel section with the team hotel and families' plans" },
    go: { label: "Open tournaments", path: "tournaments" },
    feature: "travel", places: ["tournament:travel", "tournament"], related: ["game-day-sheet", "meal-signup"]
  },
  {
    id: "meal-signup", role: "parent", title: "Team meals and group orders",
    summary: "Take a team meal job, or add your player's order to the team's group order.",
    keywords: ["meal", "food", "snack", "snacks", "lunch", "dinner", "breakfast", "potluck", "bring food", "volunteer", "sign up", "group order", "order", "ezcater", "doordash", "delivered", "day plan", "wave"],
    steps: [
      "Open the **Tournaments** tab, tap the tournament, then **Day plan**. Each day shows the agenda and its team meals.",
      "A meal that needs a family says **Needs a family**: tap **We'll take it** to do it. Changed plans? Tap **Hand this job back**.",
      "Doing a delivered meal? Start a group order on any delivery service, paste its link and tap **Save link**.",
      "When a meal has a group order, tap **Add your order**, then **I've added it** (or say your player isn't eating with the team)."
    ],
    tips: ["Meals and the agenda fill in once the coach sets the day's wave, AM or PM. Until then you see what each one would mean.", "Your Home page shows a to-do when it's time to add your order: when the link is posted, or two days before the deadline."],
    shot: { file: "meal-signup.webp", alt: "A tournament's day plan with a delivered dinner and the Add your order button" },
    go: { label: "Open tournaments", path: "tournaments" },
    feature: "meals", places: ["tournament:meals", "tournament"], related: ["game-day-sheet", "travel-plans"]
  },
  {
    id: "record-payment", role: "parent", title: "Record a dues payment you sent",
    summary: "Send the money the way your coordinator asks, then record it so finance can confirm it.",
    keywords: ["dues", "pay", "payment", "paid", "money", "fee", "fees", "venmo", "zelle", "check", "cash", "fund", "owe", "balance"],
    steps: [
      "Send your payment the way the coordinator asked (for example Venmo or a check).",
      "Open the **Team Fund** tab and tap **Record a payment**.",
      "Enter the amount, the date you sent it and what it's for (usually **Dues**), then tap **Record payment**.",
      "It shows under **Waiting to be confirmed** until finance marks it received. Then it's in your entries and your dues balance updates."
    ],
    tips: ["Bought something for the team? Use **Request reimbursement** on the same tab."],
    shot: { file: "record-payment.webp", alt: "The Team Fund tab with the Record a payment button and your dues" },
    go: { label: "Open the team fund", path: "fund" },
    feature: "fund", places: ["fund"], related: ["confirm-payment", "change-emails"]
  },
  {
    id: "follow-results", role: "parent", title: "Follow match results and share them",
    summary: "See every score as it's entered, the team's season record on Stats, and share a results picture.",
    keywords: ["results", "scores", "score", "record", "stats", "standings", "wins", "losses", "share", "instagram", "picture", "season", "how did we do", "placement", "finished", "place", "rank"],
    steps: [
      "Open the **Tournaments** tab, tap the tournament, then **Matches**. Each match shows the opponent, the set scores and the result as coaches enter them.",
      "The **Tournament summary** adds up matches, sets and points, with a line for each day. Once coaches add it, the final placement shows at the top: \"3rd in Gold (13 Power)\".",
      "Open the **Stats** tab for the season: the record, the last 10 matches, each tournament with where the team finished, and how the team does in each set.",
      "Tap **Share** (or **Share season**) to send a results picture and text to Messages, WhatsApp, Instagram or email. On a computer, copy the text or download the picture."
    ],
    tips: ["Shared results never include player names, times or courts."],
    go: { label: "Open Stats", path: "stats" },
    feature: "matches", places: ["tournament:matches", "stats", "tournament"], related: ["enter-scores", "game-day-sheet"]
  },
  {
    id: "change-emails", role: "parent", title: "Change which emails you get",
    summary: "Turn each kind of team email on or off for yourself, team by team.",
    keywords: ["email", "emails", "notifications", "unsubscribe", "stop", "too many", "spam", "weekly", "reminder", "settings", "opt out"],
    steps: [
      "On **Your teams**, tap **Your account** at the bottom of the page.",
      "Under **Emails from your teams**, tick the emails you want and untick the ones you don't. Changes save right away.",
      "Or use the unsubscribe link at the bottom of any team email to stop just that kind."
    ],
    tips: [
      "Invites and account notices always go, so you can sign in and keep your account safe.",
      "“Your team hasn't turned this on yet” means the team doesn't send that email at all."
    ],
    shot: { file: "change-emails.webp", alt: "Your account page with the Emails from your teams checkboxes" },
    go: { label: "Open your account", path: "/account" },
    places: ["account", "email"], related: ["communications", "join-team"]
  },
  {
    id: "text-alerts", role: "parent", title: "Get text alerts",
    summary: "Get a text when a practice or event is cancelled or changed at short notice, and for urgent team news.",
    keywords: ["text", "texts", "sms", "text message", "phone", "mobile", "alerts", "stop", "unstop", "cancelled", "urgent"],
    steps: [
      "On **Your teams**, tap **Your account** at the bottom of the page.",
      "Under **Text alerts**, enter your mobile number, read the box and tick it, then tap **Turn on text alerts**.",
      "You'll get a text confirming they're on. Usually 1 to 5 texts a week in season."
    ],
    tips: [
      "No texts go between 9 PM and 6 AM where your team is; anything sent then arrives at 6:01 AM.",
      "Reply **STOP** to any text to stop them. To start again, reply **UNSTOP**, then save your number on your account page.",
      "Reply **HELP** for help. Message and data rates may apply."
    ],
    go: { label: "Open your account", path: "/account" },
    places: ["account"], related: ["change-emails", "text-families"]
  },
  {
    id: "two-step-sign-in", role: "parent", title: "Turn on two-step sign-in",
    summary: "Sign in with your password and a code from an app on your phone, so a stolen password isn't enough.",
    keywords: ["two-step", "2fa", "two factor", "mfa", "authenticator", "security", "code", "google authenticator", "authy", "new phone", "lost phone", "secure"],
    steps: [
      "Open **Account** and tap **Two-step sign-in settings**.",
      "Install any authenticator app on your phone first: Google Authenticator, Microsoft Authenticator, 1Password or Authy. Text messages aren't used.",
      "Tap **Set it up**. In the app, add an account and scan the code Teem Hub shows. Can't scan? Choose \"enter a setup key\" and type the key shown. On the same phone, tap **On this phone? Open it in your app**.",
      "Enter the 6-digit code the app shows. You're signed out everywhere, then sign in again with your password and a code.",
      "New phone? Tap **Use a new phone** and set it up again; the old phone's codes stop working once the new one is confirmed."
    ],
    tips: [
      "It's optional for families, coaches and coordinators. Club admins need it: their club tools stay locked until it's on.",
      "Lost your phone and can't sign in? Use **Ask a question** on the Help page and we'll help you get back in."
    ],
    shot: { file: "two-step-sign-in.webp", alt: "Two-step sign-in with Set it up" },
    go: { label: "Open two-step sign-in", path: "/security" },
    places: ["account"], related: ["change-emails", "ask-or-report"]
  },

  // ——— Coaches and coordinators ———
  {
    id: "add-practice", role: "staff", title: "Add a practice or a repeating series",
    summary: "Add one practice, or a series that repeats every week (or every 2 or 3) until a date you pick.",
    keywords: ["practice", "add", "create", "new", "repeat", "repeating", "recurring", "weekly", "series", "event", "schedule", "time", "gym"],
    steps: [
      "Open the **Schedule** tab and tap **Add practice** (or **Add event** or **Add tournament**).",
      "Fill in the date, start and end times and the place.",
      "To repeat it, under **Repeat** choose **Every week** (or every 2 or 3 weeks), tick the days and set **Ends on**.",
      "Leave **Skip tournament days** ticked so practices don't land on tournament weekends. The line under it shows how many dates you'll get.",
      "Save. Every date appears on the schedule for families to answer."
    ],
    tips: ["Practice uniform colors come from **Team info › Team settings**."],
    shot: { file: "add-practice.webp", alt: "The Add practice form with the Repeat options" },
    go: { label: "Open the schedule", path: "schedule" },
    places: ["schedule"], related: ["change-series", "take-attendance"]
  },
  {
    id: "change-series", role: "staff", title: "Cancel or change one date of a series",
    summary: "Call off one practice, or change one date, the dates from here on, or the whole series.",
    keywords: ["cancel", "cancelled", "change", "move", "reschedule", "edit", "one date", "series", "delete", "weather", "closed", "time change"],
    steps: [
      "On the **Schedule** tab, find the date you want to change.",
      "To call it off, tap **Cancel this date** under it. Families see it as cancelled and don't need to answer. Tap **Restore this date** to undo.",
      "To change it, tap **Edit** and choose **This date only**, **This and following dates** or **Whole series**.",
      "Save. Answers families already gave stay as they were."
    ],
    tips: [
      "Changes to the whole series skip dates you changed one at a time.",
      "If the team's schedule comes from the club's calendar, changes there sync in on their own."
    ],
    shot: { file: "change-series.webp", alt: "A practice's menu with Cancel this date and the Edit choices" },
    go: { label: "Open the schedule", path: "schedule" },
    places: ["schedule"], related: ["add-practice", "post-announcement"]
  },
  {
    id: "day-plans", role: "staff", title: "Plan a tournament day: wave, meals and the agenda",
    summary: "Set each day's wave, and the day fills in: meal jobs, arrival and a timed agenda families can follow.",
    keywords: ["day plan", "wave", "am wave", "pm wave", "agenda", "timeline", "schedule for the day", "meals", "lunch", "dinner", "team dinner", "coordinator", "budget", "headcount", "add to the day"],
    steps: [
      "Set the team's usual plans once: on **Team info**, tap **Tournament day plans** for meal budgets, the usual delivery service, order deadlines and the default meals for AM and PM waves.",
      "On a tournament, open **Day plan**. When the wave is posted, tap **AM** or **PM** for that day. Until then it says **Not posted** and shows what each wave would mean.",
      "Setting the wave fills in the day from your defaults: meal jobs open for families, and the agenda gets its times. Changing the wave later shows what switches and what's kept before you tap **Change it**.",
      "Tap **Add to the day** for anything with a time (team photo, warm-up, film session), or **Add meal** for an extra meal.",
      "Travel tournament? The first day can be an arrival day, or tap **No arrival day: we travel that morning**."
    ],
    tips: [
      "Families see the day's agenda and meal jobs on the tournament's **Day plan**.",
      "Headcount counts players who answered In plus the coaches; whoever orders can change it."
    ],
    feature: "meals",
    shot: { file: "day-plans.webp", alt: "A tournament's Day plan with the arrival day, timed items and meals" },
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament:meals", "info"], related: ["meal-signup", "travel-setup", "game-day-sheet"]
  },
  {
    id: "travel-setup", role: "staff", title: "Set up a travel tournament",
    summary: "Add the team hotel and booking code, and see which families have their travel plans in.",
    keywords: ["travel", "hotel", "team hotel", "room block", "booking code", "book by", "lodging", "carpool", "flights", "who's driving", "travel plans", "overnight"],
    steps: [
      "Mark the tournament **Travel** when you add or edit it on the schedule.",
      "Open the tournament, then **Travel**. Next to **Team hotel**, tap **Edit** and add the hotel, address, booking link, group or reservation code and **Book by** date.",
      "**Plans in** shows each family's plans: how they're getting there, hotel, arriving and leaving. Staff who manage the roster can **Edit** a family's plans for them.",
      "The tournament packet email shows the hotel and reminds families whose plans aren't in."
    ],
    tips: ["Families add their own plans; see **Add travel plans for a tournament**."],
    feature: "travel",
    shot: { file: "travel-setup.webp", alt: "The Travel tab with the team hotel and Plans in" },
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament:travel", "tournament"], related: ["travel-plans", "day-plans", "tournament-packet"]
  },
  {
    id: "take-attendance", role: "staff", title: "Take practice attendance",
    summary: "Mark who came to practice. It starts from families' answers, so most of it is filled in already.",
    keywords: ["attendance", "roll", "roll call", "present", "absent", "late", "excused", "check in", "check-in", "who came", "tournament day", "game day"],
    steps: [
      "On the **Schedule** tab, find today's (or a past) practice and tap **Take attendance**.",
      "Each player starts from their family's answer: In shows as Present, Out as Excused.",
      "Tap to change anyone: **Present**, **Late**, **Excused** or **Absent**. Add a note if you like.",
      "Tap **Rest present** to mark everyone left as present, then save."
    ],
    tips: [
      "Each player's percentage is on the **Roster** tab. Families see only their own player's.",
      "At a tournament, check in each day from the tournament's **Game day** tab: under **Who's coming**, tap **Check in** next to the day. It starts from that day's answers, the same way.",
      "Tournament days are kept apart from the practice percentage. A team admin or coordinator can count them in it: **Team settings**, **Count tournament days in the attendance percentage**."
    ],
    shot: { file: "take-attendance.webp", alt: "The attendance sheet with Present, Late and Excused for each player" },
    go: { label: "Open the schedule", path: "schedule" },
    feature: "attendance", places: ["schedule", "roster"], related: ["see-answers", "add-practice"]
  },
  {
    id: "attendance-reports", role: "staff", title: "Share or export attendance reports",
    summary: "Send the club a PDF report or a picture of practice attendance, or export it to Excel.",
    keywords: ["attendance report", "report", "pdf", "excel", "spreadsheet", "export", "xlsx", "share attendance", "club", "percentage", "download"],
    steps: [
      "Open **Roster**, then **Attendance**. Pick **This season** or **Last 30 days**. Once you've checked in at a tournament, pick **Practices**, **Tournament days** or **All** too.",
      "Tap **Share report**, then pick the **Format**: **PDF report**, **Picture** or **Excel spreadsheet**.",
      "Under **Include**, tick **Each player's dates** for every practice, and **Coaches' notes** only if the club needs them.",
      "Tap **Share…** to send it by Mail, Messages or AirDrop, or **Download** to save it. **Export to Excel** downloads the spreadsheet directly."
    ],
    tips: ["Coaches' notes (like \"Arrived 6:20\") are off unless you tick them."],
    feature: "attendance",
    shot: { file: "attendance-reports.webp", alt: "Share attendance with the club: PDF report, picture or Excel" },
    go: { label: "Open attendance", path: "roster/attendance" },
    places: ["roster"], related: ["take-attendance", "see-answers"]
  },
  {
    id: "see-answers", role: "staff", title: "See who hasn't answered, and answer for a family",
    summary: "Check the replies for any date, and mark a player In, Maybe or Out when a parent tells you in person.",
    keywords: ["who", "answers", "no reply", "missing", "not answered", "availability", "headcount", "count", "rsvp", "remind", "nudge", "answer for"],
    steps: [
      "On the **Schedule** tab, tap the counts next to a date (“8 in · 1 maybe · 2 out · 3 no reply”). A tournament over more than one day has a line for each day.",
      "The list shows every player's answer. **No answer** means the family hasn't replied.",
      "To answer for a family, tap **In**, **Maybe** or **Out** next to their player.",
      "To nudge everyone at once, turn on the **Availability reminder** under Communications."
    ],
    tips: [
      "The weekly **Staff digest** also lists who hasn't answered.",
      "For a tournament, a **split** tag marks families who answered each day separately. The tournament's **Game day** tab lists who's out and who hasn't answered, day by day."
    ],
    shot: { file: "see-answers.webp", alt: "A date's availability list showing each player's answer" },
    go: { label: "Open the schedule", path: "schedule" },
    places: ["schedule", "home"], related: ["answer-availability", "communications"]
  },
  {
    id: "post-announcement", role: "staff", title: "Post an announcement and email it",
    summary: "Post news on the team's Home page, and email it to the team when it matters.",
    keywords: ["announcement", "announce", "post", "message", "news", "notify", "email the team", "pin", "update", "broadcast"],
    steps: [
      "Open the team's **Home** tab and tap **Post** next to Announcements.",
      "Write the announcement.",
      "Tick **Also email the team** to send it by email too.",
      "Tap **Post**. Pin it if it should stay at the top."
    ],
    tips: ["**Also email the team** shows when the team has **Announcement emails** turned on in Communications."],
    shot: { file: "post-announcement.webp", alt: "The Post an announcement sheet with Also email the team" },
    go: { label: "Open Home", path: "" },
    places: ["home"], related: ["communications", "change-series"]
  },
  {
    id: "schedule-announcement", role: "staff", title: "Schedule an announcement for later",
    summary: "Write an announcement now and have it go up at a set time, and take it down on its own later.",
    keywords: ["schedule", "scheduled", "later", "post later", "timed", "announcement", "take down", "expire", "remove", "past posts", "post now"],
    steps: [
      "On **Home**, start an announcement as usual.",
      "Under **When it goes up**, tap **Schedule**, then pick the **Date** and **Time** (in the team's time zone).",
      "To have it come down on its own, tick **Take it down after a date** and set **Take down on** and **At**. It moves to Past posts, where staff can put it back up.",
      "Tick **Also email the team when it goes up** to email it at that moment too.",
      "Until then it's under **Scheduled** on Home, where only staff see it. Tap **Edit** to change it, or **Post now** to put it up early."
    ],
    tips: ["Nothing is deleted when a post comes down."],
    shot: { file: "schedule-announcement.webp", alt: "Post an announcement with Schedule picked, a date and a time" },
    go: { label: "Open Home", path: "" },
    places: ["home"], related: ["post-announcement", "text-families"]
  },
  {
    id: "text-families", role: "staff", title: "Text families about a change or urgent news",
    summary: "Text everyone with text alerts on when a date is cancelled or changed, or when news can't wait.",
    keywords: ["text", "texts", "sms", "text families", "urgent", "cancelled", "moved", "changed", "gym closed", "weather", "short notice"],
    steps: [
      "**A cancelled date:** cancel it on the **Schedule** as usual. For a date in the next two weeks, a **Text families** sheet opens with the text as families will see it.",
      "**A changed date:** change it, then tap **Text families** on that date in the schedule.",
      "Add a few words if it helps (\"The gym lost power.\"), check how many people it reaches, and tap **Send text**.",
      "**Urgent news:** when posting an announcement, tick **Urgent: text families**. It's texted when the post goes up, right away or at its scheduled time."
    ],
    tips: [
      "Texts only go to people who turned text alerts on, once per phone number, and never to you.",
      "Between 9 PM and 6 AM in the team's time zone, texts wait and go at 6:01 AM. The sheet says so before you send.",
      "Each club has a weekly allowance of texts; the sheet shows how many are left.",
      "Text alerts show only when your club includes them."
    ],
    go: { label: "Open the schedule", path: "schedule" },
    places: ["schedule", "home"], related: ["post-announcement", "change-series", "text-alerts"]
  },
  {
    id: "ref-jobs", role: "staff", title: "Assign ref jobs",
    summary: "Fill each family's work duties at a tournament, by rotation or by hand.",
    keywords: ["ref", "refs", "referee", "work", "duty", "duties", "line judge", "scorebook", "scorekeeper", "rotation", "jobs", "assign"],
    steps: [
      "Open the **Tournaments** tab, tap the tournament, then **Ref jobs**.",
      "Tap **Fill by rotation** to share the jobs (book, score, lines and so on) out across each group.",
      "Change any job by hand in the list.",
      "Two groups working courts separately? Tap **Edit A/B groups** and put each player in A or B.",
      "To send a group its jobs for the group chat, tap **Share…** at the top of the tournament (see **Send a ref group its jobs**)."
    ],
    tips: [
      "Families see their own jobs in the tournament packet email before the tournament.",
      "Players who answered **Out** for a day get no jobs when jobs are filled that day. If someone with jobs says they're out later, the match shows a warning: tap **Rotate again**."
    ],
    shot: { file: "ref-jobs.webp", alt: "A tournament's ref jobs with Fill by rotation" },
    go: { label: "Open tournaments", path: "tournaments" },
    feature: "refjobs", places: ["tournament:ref", "tournament"], related: ["work-matches", "share-ref-jobs", "game-day-sheet"]
  },
  {
    id: "work-matches", role: "staff", title: "Add the matches the team works",
    summary: "Put the matches your team refs on the Matches tab, so families know when the girls are on the court and the right ref group is ready.",
    keywords: ["work", "work match", "we work", "ref", "refs", "officiate", "duty", "court duty", "group a", "group b", "reffing", "pool sheet"],
    steps: [
      "Open the tournament, then **Matches**. Tap **Add matches** and pick **We work (ref)**, or tap **Fill from the pool**: it adds the matches you play and the ones you work from the pool format.",
      "Typing in the table? Tap **Edit** and type \"Team v Team\" as the opponent: the row becomes a match we work.",
      "Each match we work goes to a ref group. **Who works it** picks **Group A**, **Group B** or leaves it on **auto**, which keeps the work even. **Work this tournament** shows each group's count.",
      "Jobs for each set are filled by rotation. Change them on **Ref jobs**.",
      "Families see these matches on the game-day sheet and in the tournament packet, marked **We work**."
    ],
    tips: ["Matches the team works also show on the friends and family page, unless you hide them when sharing."],
    feature: "matches",
    shot: { file: "work-matches.webp", alt: "The Matches tab with Fill from the pool, Next round and Add matches" },
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament:matches", "tournament:ref"], related: ["ref-jobs", "enter-scores", "share-ref-jobs"]
  },
  {
    id: "share-tournament", role: "staff", title: "Share a tournament with friends and family",
    summary: "A page anyone can open, with no sign-in, showing dates, where, the match schedule and scores.",
    keywords: ["share", "friends", "family", "grandparents", "fans", "link", "public", "follow", "spectators", "schedule", "watch", "turn off link"],
    steps: [
      "Open the tournament and tap **Share…** at the top.",
      "Under **Friends and family page**, tap **Make the link**.",
      "Choose what's on it: dates, where and the match schedule are always there. **Scores and the record** and **Matches the team works (reffing)** are on; **Roster: first names and numbers** is off.",
      "Send it with **Share…**, **Copy link**, **Text it** or **Email it**. **Open the page** shows what people will see.",
      "The page updates as you enter matches and scores. It works until 3 days after the tournament, then shows only how it went."
    ],
    tips: [
      "First names only, nothing about families, and hidden from search engines.",
      "Shared by mistake? **Turn the link off**, or **Make a new link** so the old one stops working."
    ],
    shot: { file: "share-tournament.webp", alt: "The Friends and family page part of Share, with the link and what's on it" },
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament", "tournament:matches"], related: ["share-ref-jobs", "follow-results", "work-matches"]
  },
  {
    id: "share-ref-jobs", role: "staff", title: "Send a ref group its jobs",
    summary: "Share each group's ref jobs with the players as a picture, text or link, made for the team group chat.",
    keywords: ["share ref jobs", "group chat", "ref group", "group a", "group b", "picture", "text", "jobs", "players", "who does what", "send jobs"],
    steps: [
      "Open the tournament and tap **Share…** at the top.",
      "Under **Ref jobs for the players**, pick **Group A**, **Group B** or **Whole team**. Everyone in a group sees the whole group's jobs.",
      "Tap **Share picture and text…** to send it to the group chat, or **Copy as text**, **Download picture** or **Copy link**.",
      "The link has two views: **By player**, so each player finds her name, and **By match**, the way refs read it on the court."
    ],
    tips: [
      "Changed jobs after sharing? The link updates by itself; the panel says when the picture or text you sent is out of date.",
      "Players with no job in that group show as Off."
    ],
    feature: "refjobs",
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament:ref", "tournament"], related: ["ref-jobs", "work-matches", "share-tournament"]
  },
  {
    id: "enter-scores", role: "staff", title: "Enter match scores, and choose a scorekeeper",
    summary: "Type matches straight into the table, fill a whole pool or the next round at once, enter scores, and let one parent enter scores too.",
    keywords: ["score", "scores", "match", "matches", "results", "set", "sets", "win", "loss", "opponent", "court", "pool play", "pool", "bracket", "next round", "gold", "silver", "playoff", "scorekeeper", "stats", "record", "add matches", "schedule", "match number", "pool sheet", "delete match", "remove match"],
    steps: [
      "Open the tournament from **Tournaments**, then **Matches**. Each day starts with 3 match rows.",
      "Fastest way in: tap **Edit** on a day and type each row's time, court and opponent straight into the table. Each row saves as you leave it, **Enter** moves down, and the next row's time and court are guessed from the one above. Type \"Lakeside v Coastal\" as the opponent for a match the team works.",
      "Or tap **Add matches**: **One at a time** (tap the time, court and opponent, then **Add · next match**), **Fill from the pool** (the pool's teams, your number, the court and first time add every match you play and work), or **Next round** (what comes after a new bracket match, a match already on the list, or your finish in a pool; see **Crossovers and day 2**).",
      "\"If we win\", \"if we lose\" and \"if we finish 2nd\" rows show as possible until the match before is scored or you confirm where you finished the pool, then the ones that didn't happen drop off.",
      "**Match #** is the number on the tournament's pool or bracket sheet, so the team sees the same M2 or M4 that's on the wall. Full codes like R1P1M3 or R2GM5 work too, and sort by round, pool and match. **Fill from the pool** fills it in; in **Edit**, type it (\"P7 2\" sets the pool too). A number used twice in a pool is flagged.",
      "To delete a match, tap **Edit**, then **✕** on its row. You have 10 seconds to **Undo**. A match with a score, or rows that wait on it, asks first.",
      "Tap **Enter score** on a match, pick **2 sets**, **Best of 3** or **Best of 5**, and type each set's score (us–them). The outcome fills in from the sets; a 2-set match that ends 1–1 needs you to pick **Win** or **Loss**. Tap **Save match**.",
      "To let a parent in the stands enter scores, tap **Choose a parent** next to Scorekeeper and pick them. They can enter scores for that tournament only, and see it under **For you** on Home."
    ],
    tips: ["Everything you enter adds up on the **Stats** tab for the whole season."],
    go: { label: "Open tournaments", path: "tournaments" },
    feature: "matches", places: ["tournament:matches", "stats", "tournament"], related: ["crossovers", "follow-results", "ref-jobs"]
  },
  {
    id: "crossovers", role: "staff", title: "Crossovers and day 2: matches that depend on how you do",
    summary: "Add what you play or work after pool play, by where you finish, and what comes after a match if you win or lose. Confirm the finish and the rest drops off.",
    keywords: ["crossover", "crossovers", "day 2", "day two", "gold", "silver", "bracket", "finish", "standings", "1st", "2nd", "3rd", "future", "otto", "tournament site", "paste", "placement", "final placement", "finished", "place", "rank", "plan", "placed after", "first match window", "pool 1", "headings", "if we win", "if we lose", "if we finish", "R1P1", "match code", "TBD", "placeholder", "playoffs"],
    steps: [
      "Open the tournament, then **Matches**, and tap **Next round**.",
      "Under **Comes after**, pick **Our finish in a pool**. Choose the pool (R1P1, say), how many teams are in it, and the sets.",
      "Add a line for each finish: 1st, 2nd, 3rd. Each line says whether you **Play** or **Work**, the match code (type X1 and it becomes R1X1M1), the time, the court and the opponent or teams if known. A finish can have two lines, like play one crossover and work another.",
      "On the tournament site, copy the pool's **Future** table and tap **Paste from the tournament site**. Tap **Read it** and the lines fill in, with the day. Check them before you add.",
      "For day 2, pick **A match we play** (the crossover, say). Under **If we win** and **If we lose**, choose **We play**, **We work** or **Nothing yet**, then the bracket and round, match code, day, time, court and opponent.",
      "When the pool's done, the Matches tab asks **How did we finish?**. If the scores make it clear (won them all, lost them all), it suggests a finish. Tap the place: the other finishes' rows drop off. Tap **Change finish** if the standings change."
    ],
    tips: [
      "Families see \"if we finish 2nd\" next to these rows on the friends and family page, and they drop off there too once you confirm.",
      "Each day groups its matches under headings from the match codes or rounds: **Pool 1**, **Crossover**, **Gold bracket**.",
      "Day 2 not out yet? Under the day, tap **Add a plan**: what it'll be (\"Gold or Silver\") and the first-match window. Families see \"Gold or Silver, placed after Saturday's results. First match 8:00–9:00 AM\" on the Matches tab, the friends and family page and the tournament packet until the matches are in.",
      "When it's over, tap **Add final placement** in the **Tournament summary**: the place, the bracket, how many teams and the division. \"3rd in Gold (13 Power)\" shows on the tournament, the friends and family page, the weekly email's results and Stats.",
      "Ties in pool standings go by match wins, then set percentage, then points, so check the standings on the tournament site before you confirm."
    ],
    feature: "matches",
    go: { label: "Open tournaments", path: "tournaments" },
    places: ["tournament:matches", "tournament"], related: ["enter-scores", "work-matches", "share-tournament"]
  },
  {
    id: "invite-families", role: "staff", title: "Invite families, and send invites that are waiting",
    summary: "Invite people one at a time or from a spreadsheet, then email the invites that haven't gone out yet.",
    keywords: ["invite", "add parent", "add family", "add coach", "members", "import", "spreadsheet", "excel", "upload", "resend", "pending", "roles", "access"],
    steps: [
      "Open the **Members** tab.",
      "One person: under **Invite someone**, enter their name and email, tick their roles, and for parents pick their family. Leave **Email the invite now** ticked and tap **Send invite**.",
      "From a spreadsheet: under **Import from a spreadsheet**, choose the file, tap **Preview**, check it and import. Imported invites are saved but not emailed yet.",
      "Under **Pending invites**, tap **Email them now** to send every invite that's waiting, or **Email invite** for one.",
      "Didn't get it? Tap **Email again** next to that invite."
    ],
    tips: ["Only team admins can invite people and set roles."],
    shot: { file: "invite-families.webp", alt: "The Members tab with Invite someone and Pending invites" },
    go: { label: "Open Members", path: "members" },
    places: ["members", "roster"], related: ["join-team", "team-features"]
  },

  // ——— Team admins and finance ———
  {
    id: "team-features", role: "admin", title: "Turn team features on or off",
    summary: "Hide what your team doesn't use, like meals or ref jobs. Nothing is deleted.",
    keywords: ["features", "settings", "turn off", "turn on", "hide", "disable", "enable", "meals", "fund", "travel", "ref jobs", "attendance", "handbook", "tabs"],
    steps: [
      "Open **Team info** and tap **Team settings**.",
      "Under **Features**, untick what your team doesn't use. It disappears for everyone, and changes save right away.",
      "Tick it again to bring it back. Everything is still there."
    ],
    tips: [
      "A feature that says “Not included for your club” can only be turned on by a site owner.",
      "Smaller features: **Uniform order** (on Roster) collects each player's sizes; **Coordinator tasks** (on Team info) is the coordinator's to-do list; **Team handbook** shows the kickoff-meeting sections and players' jobs on Team info."
    ],
    shot: { file: "team-features.webp", alt: "Team settings with the Features checkboxes" },
    go: { label: "Open Team info", path: "info" },
    places: ["info"], related: ["communications", "invite-families"]
  },
  {
    id: "communications", role: "admin", title: "Set up the weekly email and reminders",
    summary: "Choose which emails the team sends, when, and to whom, and preview them first.",
    keywords: ["communications", "weekly", "email", "digest", "reminder", "reminders", "schedule email", "pause", "preview", "test", "dues reminder", "packet", "send now", "resend", "sections", "note", "what's included"],
    steps: [
      "Open **Team info** and tap **Communications**.",
      "Each email (like **Weekly at-a-glance**, **Availability reminder** or **Dues reminder**) has an **On** switch. Turn on the ones you want.",
      "Pick the day and time, under **Every** and **At**, for emails that go on a schedule.",
      "Under **What's included**, choose the parts of the weekly email and the tournament packet, like **Last weekend's results** or the packet's game-day sheet rows. Turn on **A note from the coaches** to add a few lines to the next one.",
      "Tap **Preview** to see the email with your changes, as a family or as staff, or **Send me a test** to get one yourself.",
      "**Send now** sends a scheduled email right away to everyone it would go to, each with their own details. It shows who's left out and who already has it.",
      "**Upcoming** shows what's going out next and what was recently sent; **Delivery health** shows emails that bounced."
    ],
    tips: [
      "Going on a break? Pause the team's emails until a date. Invites and account notices still go.",
      "When matches or ref jobs are entered after the packet went out, families get one short update with them, unless you turn that off."
    ],
    shot: { file: "communications.webp", alt: "The Communications page with each email's switch and schedule" },
    go: { label: "Open Communications", path: "communications" },
    places: ["communications", "info"], related: ["change-emails", "post-announcement"]
  },
  {
    id: "email-sections-send-now", role: "admin", title: "Choose what's in an email, preview it, and send it now",
    summary: "Pick the parts of the weekly email and the tournament packet, add a coach's note, preview it, and send any scheduled email right away.",
    keywords: ["sections", "what's included", "note", "coach's note", "preview", "send now", "resend", "send again", "updated", "recently sent", "weekly email", "packet", "skip"],
    steps: [
      "Open **Communications** and find the email: **Weekly at-a-glance** or **Tournament packet**.",
      "Under **What's included**, untick the parts you don't want. For the packet, tap the game-day sheet rows to include or leave out.",
      "Tick **Coach's note** and write a few lines. It goes at the top of the next one only, then clears.",
      "Pick **Preview as** **A family** or **A coach** (and the **Tournament** for a packet) to see it with your changes before you save.",
      "Tap **Send now…** to send it right away to everyone it would go to, each with their own details. It shows who's left out and who already has it; choose **Only people who haven't had it**, **Mark it as updated** or **Skip the scheduled one**."
    ],
    tips: [
      "A message can be sent by hand once an hour. It goes even while emails are paused.",
      "**Recently sent** on the Upcoming tab lists what went out, scheduled or by hand, and who sent it."
    ],
    shot: { file: "email-sections-send-now.webp", alt: "The weekly email's settings with What's included, Preview as and Send now" },
    go: { label: "Open Communications", path: "communications" },
    places: ["communications"], related: ["communications", "tournament-packet", "post-announcement"]
  },
  {
    id: "calendar-feed", role: "admin", title: "Keep the schedule in sync with the club's calendar",
    summary: "Paste the club's calendar link once, and practices and events stay in step with it.",
    keywords: ["calendar feed", "ics", "sync", "sprocket", "club calendar", "import", "rules", "filter", "practices", "paused", "disconnect", "connect"],
    steps: [
      "Open **Team info** and tap **Calendar feed**.",
      "Paste the club's **Calendar link (.ics)** and tap **Check feed and edit rules**.",
      "Under **What we found**, pick **Which events are the team's**, adjust the **Rules** and check **How they'll look**. Tap **Put it on the schedule**, from today or for **The whole season**.",
      "**Recent syncs** shows what changed. Anything that looks off is under **Needs your review**.",
      "If the club renames the team and the rules stop matching, syncing pauses and Team info says so: tap **Check feed and fix the rules**."
    ],
    tips: [
      "Turning the **Calendar feed sync** feature off pauses syncing; imported events stay.",
      "**Disconnect** stops syncing for good. Events already on the schedule stay."
    ],
    feature: "calfeed",
    shot: { file: "calendar-feed.webp", alt: "The Calendar feed sheet asking for the club's calendar link" },
    go: { label: "Open Team info", path: "info" },
    places: ["info", "schedule"], related: ["add-practice", "change-series", "team-features"]
  },
  {
    id: "confirm-payment", role: "admin", title: "Confirm a payment and see dues by family",
    summary: "Mark families' payments received, and see who's paid and who still owes.",
    keywords: ["confirm", "received", "payment", "dues", "ledger", "who paid", "owe", "balance", "finance", "treasurer", "reimbursement", "money"],
    steps: [
      "Open the **Team Fund** tab.",
      "Under **Waiting for you to confirm**, check each payment against what you received, then tap **Received** (or **Paid back** for a reimbursement).",
      "Tap **Decline** if it didn't arrive. It stays in the ledger marked declined.",
      "**Dues by family** shows what each family has paid and still owes. The **Ledger** lists every entry."
    ],
    tips: ["Families get a **Payment recorded** email when you confirm, if the team has it on."],
    shot: { file: "confirm-payment.webp", alt: "The Team Fund tab with payments waiting and dues by family" },
    go: { label: "Open the team fund", path: "fund" },
    feature: "fund", places: ["fund"], related: ["record-payment", "communications"]
  }
];

export const HELP_IDS = new Set(HELP_TOPICS.map((t) => t.id));

/** Shown as "Most used" until a role has this many views; after that, the counts decide. */
export const POPULAR_MIN_VIEWS = 50;
export const STARTER_PICKS: Record<HelpRole | "all", string[]> = {
  all: ["answer-availability", "add-to-calendar", "game-day-sheet", "join-team", "add-practice"],
  parent: ["answer-availability", "add-to-calendar", "game-day-sheet", "record-payment", "join-team"],
  staff: ["add-practice", "change-series", "see-answers", "enter-scores", "post-announcement"],
  admin: ["communications", "confirm-payment", "team-features", "invite-families", "post-announcement"]
};

/** How a topic was opened, for the counts. */
export const HELP_VIA = ["browse", "search", "popular", "context", "related", "link"] as const;
export type HelpVia = (typeof HELP_VIA)[number];
