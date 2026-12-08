# Step 1: Set up your Supabase project (about 20 minutes)

Everything here happens in **your new Supabase account**. Nothing in Firebase is touched.

---

## A. Create the project (5 min)

1. Go to **https://supabase.com** → **Start your project** → sign up. GitHub login is easiest, and that account becomes the owner and admin.
2. Click **New project**:
   - **Organization:** your personal one, on the **Free** plan
   - **Project name:** `hmc-portal`
   - **Database password:** click *Generate a password* and **save it in your password manager**. Don't send it to anyone, including me.
   - **Region:** **South Asia (Mumbai)**, the closest to Bodhgaya
3. Click **Create new project** and wait about 2 minutes until the dashboard loads.

## B. Turn on email sign-in (3 min)

1. Left sidebar → **Authentication** → **Sign In / Providers**:
   - **Email** provider: **enabled**
   - **Confirm email:** **ON** (the current app requires verified emails)
2. **Authentication → URL Configuration**:
   - **Site URL:** `http://localhost:5173` (we'll change this to the live address at go-live)
   - **Redirect URLs** → add both: `http://localhost:5173/**` and `http://localhost:8080/**`

## C. Connect a free email sender (10 min)

Supabase's built-in sender allows only a few emails per hour, which isn't enough for verification and password-reset emails. Pick **one** option:

**Option 1: Brevo (recommended, 300 free emails/day)**
1. Sign up at **https://www.brevo.com** (free plan).
2. **Senders, Domains & Dedicated IPs → Senders** → add and verify the address emails should come from (e.g. your HMC Gmail).
3. **SMTP & API → SMTP** tab → **Generate a new SMTP key**. Copy it straight into Supabase (next step) and don't paste it anywhere else.
4. In Supabase: **Authentication → Emails → SMTP Settings** → **Enable custom SMTP**:
   - Sender email: the address you verified · Sender name: `HMC Portal`
   - Host: `smtp-relay.brevo.com` · Port: `587`
   - Username: your Brevo SMTP login (shown on the SMTP page) · Password: the SMTP key
   - **Save**

**Option 2: Gmail (500/day)**
1. On the Gmail account: **Google Account → Security → 2-Step Verification ON → App passwords** → create one named "Supabase".
2. In Supabase SMTP Settings: Host `smtp.gmail.com`, Port `587`, Username = the Gmail address, Password = the 16-character app password, Sender = the same Gmail address.

Then **Authentication → Rate Limits** → set *emails sent per hour* to about `60`.

## D. Create the database (2 min)

1. Left sidebar → **SQL Editor** → **New query**.
2. Open `supabase/schema.sql` from this project, copy **all** of it, paste it, and click **Run**.
3. You should see **"Success. No rows returned"**.
4. Check: **Table Editor** should list 41 tables: the 39 app collections plus `fs_collections` and `auth_map`.

The schema is safe to re-run. It was tested against a real Postgres engine: 41 checks covering every access rule, queries, transactions and file-upload permissions.

## E. Send me these two values (and nothing else)

**Project Settings (gear icon) → Data API / API Keys:**

| Send me | Looks like | Safe to share? |
|---|---|---|
| **Project URL** | `https://abcdxyz.supabase.co` | Yes |
| **anon / publishable key** | starts with `eyJ…` or `sb_publishable_…` | Yes. It's meant to sit in the browser, and RLS protects the data. |

**Never send:** the `service_role` / `sb_secret_…` key, the database password, or your Brevo/Gmail passwords.

---

### What happens after you send them

I'll write the compatibility layer (`js/db/`), test it against your Supabase project, and show you the import-line changes before applying them (step 5 of `MIGRATION_PLAN.md`).
