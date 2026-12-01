# TLH Sports Fest 2027 — Official Registration System

A production-ready, full-stack registration system built for **TLH Sports Fest 2027** (hosted by **Genesis Educational Service Pvt Ltd.**).

The system consists of:
1. **Frontend**: Modern, responsive, single-page application hosted on **GitHub Pages**.
2. **Backend**: Serverless API powered by **Google Apps Script Web App** deployed via **Google Clasp**.
3. **Database**: Multi-tab **Google Spreadsheet** separating Individual and Team/Doubles registrations with live configuration.
4. **Media Storage**: Structured **Google Drive** storage with sensible, automated file naming for CNIC/B-Form verification and payment receipts.

---

## 🔗 Live Deployments & Key URLs

| Resource | URL / Identifier |
| :--- | :--- |
| **Live Frontend (GitHub Pages)** | [https://chhaiderumerfarooq.github.io/tlhsportsfest2027/](https://chhaiderumerfarooq.github.io/tlhsportsfest2027/) |
| **Backend Web App (Apps Script)** | [https://script.google.com/macros/s/AKfycbzNt73Jkh8oDNGHJw4QVbDCz188VZW8rbAzGu7gvVUDFqOclwoq1cQB7QG2RfHVWGaq/exec](https://script.google.com/macros/s/AKfycbzNt73Jkh8oDNGHJw4QVbDCz188VZW8rbAzGu7gvVUDFqOclwoq1cQB7QG2RfHVWGaq/exec) |
| **Google Spreadsheet Database** | [Google Sheets Link](https://drive.google.com/open?id=1sgOzBYvkJOzCz-sbqPLTp56QpsSuQw-qlVRVG4Hd-Q8) (`1sgOzBYvkJOzCz-sbqPLTp56QpsSuQw-qlVRVG4Hd-Q8`) |
| **Google Apps Script Project** | Script ID: `12x8FS60a9yjVRsjD1lVUMZqVnkOwUXdMpswyGnjNnPNMpj2uNPklUcvy` |
| **GitHub Repository** | `https://github.com/chhaiderumerfarooq/tlhsportsfest2027` |

---

## 🎨 Branding & Visual Identity

The interface adheres strictly to the official tournament branding palette and typography:

- **Fire Red (`#A30B0B`)**: Used for the header band, primary card accents, and key focus borders.
- **Burnt Orange (`#E8550C`)**: Used for the main gradient transitions, active radio states, and call-to-action buttons.
- **Amber / Gold (`#FFB020`)**: Used for countdown card borders, badges, fee highlights, and hover states.
- **Near-Black (`#140A06`)**: Page background and dark container panels.
- **Warm Off-White (`#FFF6EE`)**: Form body container background, ensuring high contrast and optimal readability.
- **Dark Text (`#2A1710`)**: Form input labels and values to prevent eye strain.
- **Typography**:
  - Headings: `Bebas Neue` & `Anton` (bold, condensed sports aesthetic).
  - Body & Labels: `Poppins` (clean geometric sans-serif).
- **Event Logo**: Integrated into the top navigation header (`Logo.png`).

---

## 📱 User Flow & Progressive Narrowing

To eliminate decision fatigue across 35 games, the registration form employs a **progressive disclosure** model:

```
[ Step 1: Gender ] ──> [ Step 2: Age Category ] ──> [ Step 3: Format ] ──> [ Step 4: Game Cards ]
 (Boys / Girls)        (U15 / U17 / U19 / Open)     (Individual / Team)      (Ground, Indoor,
                                                                              E-Games, Workshops)
```

1. **Step 1: Gender Selection** (`Boys` or `Girls`). Filters gender-restricted games (e.g., Foosball & Snooker Junior are Boys only).
2. **Step 2: Age Category** (`U15`, `U17`, `U19`, `Open Category`). Filters events eligible for that age bracket:
   - **U15**: Maximum accepted age 15 years.
   - **U17**: Maximum accepted age 17 years (includes all games with both U15 & U19).
   - **U19**: Maximum accepted age 19 years.
   - **Open Category**: Maximum accepted age 19 years (Carrom, Ludo, Chess and all E-Games).
3. **Step 3: Format Selection** (`Individual`, `Team`, or `Doubles`). Displays active counts of available events.
4. **Step 4: Categorized Game Selection**: Games and workshops render under clear category headers:
   - 🏃 Ground Games (Cricket, Futsal, Basketball, Paddle Tennis, Dodgeball, Frisbee, Squid Game)
   - 🏓 Indoor Games (Badminton, Table Tennis, Carrom, Ludo, Chess, Foosball, Arm Wrestling, Snooker Junior)
   - 🎮 E-Games (PUBG Mobile, Tekken 8, FIFA 2027, Call of Duty PVP, Free Fire, Fortnite, Minecraft PVP)
   - 🎨 Workshops (Mud Pottery, Tote Bag Painting, Canvas Painting, Beaded Craft, Bedazzling, Trinket Tray, 3D Floral Bloom, Mirror Painting, Feel the Beat)
5. **Dynamic Roster Population**:
   - Selecting a game instantly creates the exact roster schema required:
     - **Cricket**: 7 core players + button to add up to 2 extra substitutes (Max 9).
     - **Futsal / Basketball**: 5 core players + button to add up to 2 extra substitutes (Max 7).
     - **Dodgeball**: 6 core players + button to add up to 2 extra substitutes (Max 8).
     - **Doubles**: Exactly 2 players (Captain & Player 2).
     - **Individual**: 1 participant.
   - For team games, dedicated inputs for **Team Name**, **School / Institution**, and **Chaperone Name & Contact** are required.
6. **Age-Aware Verification Policy**:
   - **U15**: Requires only the candidate's CNIC / B-Form number.
   - **U17, U19 & Open Category**: Strict requirement — every player in the roster must provide both their CNIC / B-Form number **and** upload a clear verification photo. Maximum accepted age is enforced (15 for U15, 17 for U17, 19 for U19 and Open Category).
7. **Banking & Fee Total**:
   - Account Title: `Genesis Educational Service Pvt Ltd.`
   - Bank: `Bank ALFALAH`
   - IBAN: `PK98ALFH0053001010451307`
   - One-click **"Copy Bank Details"** button with visual feedback.
   - Live fee card calculating Early Bird vs Regular pricing.
   - Payment proof screenshot upload with instant preview.
8. **Submission Confirmation**:
   - Instant on-screen summary modal with Registration ID.
   - Automated confirmation email sent to the participant / team captain.

---

## 🗄️ Google Drive Organization & File Naming

The browser compresses photos (max 1600px JPEG) and uploads them to Drive in parallel (3 at a time, with automatic retries) before it sends the registration:

```
TLH Sports Fest 2027 — Uploads/          (private: owner + people it is shared with)
├── CNIC & B-Form Photos/
│   └── CNIC_Captain_U19_Cricket_Ahmed_Khan_3520112345671_20261124_052900_a1b2.jpg
└── Payment Receipts/
    └── PAY_Cricket_Warriors_20261124_052900_c3d4.jpg
```

- `CNIC_[Role]_[Age]_[Game]_[PlayerName]_[CNIC]_[YYYYMMDD_HHMMSS]_[rand].[ext]`
- `PAY_[Game]_[TeamOrParticipant]_[YYYYMMDD_HHMMSS]_[rand].[ext]`

**Folders are private.** Each file is still shared as "anyone with the link can view", so the links in the Sheet open without a Google sign-in. Folder IDs are never sent to the browser. Only image files and PDFs are accepted, up to 8 MB each, and only while registration is open.

---

## 📊 Google Sheets Workbook

| Tab | Purpose |
| :--- | :--- |
| `Individual_Registrations` | One row per solo entry: Timestamp, Reg ID (`TLH-IND-yyyyMMdd-NNNN`), game, participant, CNIC, photo & payment links, fees, Verification Status, Email Sent |
| `Team_Registrations` | One row per Team/Doubles entry: Reg ID (`TLH-TEAM-yyyyMMdd-NNNN`), team, school, chaperone, captain, squad count, full roster summary with each player's ID link, fees, status |
| `Games` | **Source of truth for games and fees.** Columns: `Sr, Game, Format, Category, AgeCategory, EarlyFee, RegularFee, Players, Rules, Type, Gender, MinPlayers, MaxPlayers, Active` |
| `Config` | Live settings (see below) |

### Managing games
- Edit fees, age groups or team sizes directly in `Games`. Changes go live within **60 seconds**, because config is cached for that long.
- **Hide a game:** set `Active` to `FALSE`. A row named `Hidden` is also treated as hidden.
- The fee is always taken from this tab on the server. The browser cannot change the amount charged.

### `Config` keys
`RegistrationOpen`, `RegistrationDeadline`, `EarlyBirdOpen`, `EarlyBirdDeadline`, `BankTitle`, `BankName`, `BankAccount`, `EventName`, `EventTagline`, `UploadFolderId`

- Registration closes when `RegistrationOpen` is `FALSE` **or** the deadline has passed. The form is then hidden, and the server rejects both uploads and submissions.
- Early-bird pricing ends when `EarlyBirdOpen` is `FALSE` **or** its deadline has passed.
- The countdowns use the server's clock, so a wrong phone clock can't show the wrong state.

---

## ✅ Server-side validation (cannot be bypassed from the browser)
- The game must exist, be active, and fit the selected gender, age group and format.
- The squad size must be between `MinPlayers` and `MaxPlayers`. Team name and school are required.
- Every player needs a name, a **13-digit** CNIC/B-Form and a valid DOB/age within the bracket (U15 ≤ 15, U17 ≤ 17, U19/Open ≤ 19).
- An ID photo is required for every player in U17, U19 and Open. A payment proof is always required, and links must point to Google Drive.
- **Duplicate protection:** each form submission carries a `submissionId`. Pressing Submit again after a network drop returns the original Reg ID instead of creating a second row.
- Registration IDs are allocated under a script lock with a stored counter, so they never collide and are never reused, even if rows are deleted.
- Text from users is escaped in emails, and values starting with `= + - @` are neutralised before they are written to the Sheet (formula-injection protection).

---

## 🛠️ Developer Guide

### Project structure
```
index.html            # The entire frontend (HTML + CSS + JS), served by GitHub Pages
assets/img/           # Logo (webp + png), favicons, social preview image
site.webmanifest
backend/
  Code.js             # Public API: config, uploads, registration
  Admin.js            # Management API: users, sessions, review updates, logs
  SuperAdmin.js       # Super Admin API: edit registrations, games and event config
  appsscript.json     # Manifest (V8, Asia/Karachi, web app: anyone, execute as owner)
  .clasp.json         # Local only (git-ignored): live script ID 12x8FS60…
data/, reference/     # Original games sheet export and brand artwork
```

### Run locally
```bash
python3 -m http.server 5500
```
Open `http://localhost:5500`. The page talks to the live backend, so a real submission creates a real row.

### Deploy the backend (keep the same URL)
```bash
cd backend
clasp push --force
clasp deploy -i AKfycbzNt73Jkh8oDNGHJw4QVbDCz188VZW8rbAzGu7gvVUDFqOclwoq1cQB7QG2RfHVWGaq -d "describe change"
```
Always pass `-i <deploymentId>`. Running `clasp deploy` without it creates a **new URL**, and the site would keep calling the old one.

### Deploy the frontend
```bash
git add -A && git commit -m "…" && git push origin main
```
GitHub Pages updates within about a minute.

### Management dashboard
Registrations are reviewed at **https://chhaiderumerfarooq.github.io/tlhsportsfest2027_Management/**. The code is in the separate repo `tlhsportsfest2027_Management`, and the API is in `backend/Admin.js`.
- **Users** tab: Username | Password | Name | Role (Admin / Verifier / Viewer) | Active | Last Login. A password you type is replaced with a salted hash right away.
- **Logs** tab: every dashboard login and change (time, user, Reg ID, field, old → new).
- **Super Admin** role (`Role` = `Super Admin`): everything an Admin can do, plus edit any field of any registration (including the squad roster), edit the games list (names, categories, formats, age groups, fees, team sizes, Active, order), and edit event settings (open/closed, deadlines, bank details, name, tagline). These changes go live on the public form immediately and are logged. API in `backend/SuperAdmin.js`.
- Review columns appended to both registration tabs: `Payment Check`, `ID Check`, `Reviewed By`, `Reviewed At`, `Admin Notes`. `Verification Status` is kept in sync.

### Admin utilities
Run these from the Apps Script editor (no key needed):
- `adminSetup()`: creates any missing tabs and Config keys. It never deletes data.
- `adminSyncGames()`: **overwrites** the `Games` tab with the list in `getMasterGamesData()`.
- `adminFixFolders()`: re-finds the upload folders and makes them private.

To run them over HTTP (`?action=setup|syncGames|fixFolders&key=…`), first add a Script Property `ADMIN_KEY` with a long random value. Without it, these HTTP actions are disabled.

---

*System maintained for Genesis Educational Service Pvt Ltd. — TLH Sports Fest 2027.*
