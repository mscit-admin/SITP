# SITP — Systems & Software Implementation Tracking Platform · منصة متابعة تنفيذ المنظومات والبرمجيات

> Internal code name: **ETS** (kept in the code, service, paths `/etc/ets`, `/var/log/ets`, and the database).

A multi-user web platform for tracking, governing and **forecasting** the implementation of systems and
software — organised as **departments → applications → functions** — and how far through its delivery plan a
project is. It began as the single-file tracker page in
[`reference/erp-tracker-original.html`](reference/erp-tracker-original.html) and is now a full application with
a database, sign-in, a fine-grained permission model and a tamper-evident audit trail. (This deployment's
seeded catalogue is an ERP: 4 departments, 30 applications, 513 functions — but the platform is not ERP-specific.)

## What it does

- **Tracking** — the catalogue is organised as **departments → applications → functions**. Each function
  carries a completion **%**, a **test status**, and an append-only **note history** (every note kept with its
  author and time).
- **Two completion views** — a **system-modules wheel** (how much of the catalogue is built) and a
  **project-phases model** (how far through the delivery plan), each shown on the dashboard and gated by its own
  permission.
- **Project phases** — a manual, weighted model of the delivery phases: each phase has an absolute weight split
  equally across its sub-items, per-sub-item progress entry, phase weights, and an authored **notes history** per
  sub-item.
- **Project status & forecasting** — schedule adherence, an **S-curve** (plan vs. actual), current pace, a
  **forecast completion** date, late departments and live **risk alerts**.
- **Weights** — department and phase weights that drive the overall completion figure.
- **Reports & Excel export** — detailed per-department reports and one-click Excel export of every screen.
- **Data governance** — an edit-request → **team-lead / final approval** workflow, bulk **imports** with
  sign-off, and result-file uploads.
- **Messaging & notifications** — an in-app inbox, threshold and scheduled alerts, security alerts, and a
  per-destination policy matrix.
- **Users, roles & access** — fine-grained permissions (20+) with per-user overrides, role scoping by
  department/application, and optional or required **2FA (TOTP)** with recovery codes.
- **Audit & logs** — a hash-chained, append-only audit trail (old/new values), plus login/security, HTTP,
  error and system logs — in the database **and** in `/var/log/ets/*.log`; security logs for administrators only.
- **Backup & recovery** — scheduled **encrypted** backups, key escrow, and a guided restore.
- **Bilingual** — Arabic (RTL) and English (LTR) throughout, with the **Cairo** font bundled so it works offline.

## Stack

| | |
|---|---|
| **Backend** | Node.js `^22.12` or `>=24` + Express 5 (REST API) — `backend/` |
| **Database** | PostgreSQL 14+ (developed on 16) — schema in `backend/src/db/migrations/` |
| **Frontend** | React 19 + Vite, ERPNext-style UI, Arabic (RTL) + English (LTR), bundled Cairo font — `frontend/` |
| **Login** | Username + password, progressive sign-in pause and rate limits, optional/required 2FA (TOTP) with recovery codes; HTTPS only |
| **Target server** | Ubuntu Server 22.04 / 24.04, nginx + systemd (sandboxed service) — `deploy/` |

## Quick start (development)

```bash
# 1. PostgreSQL database (once); the password is typed at the prompt, never on the command line
sudo -u postgres psql -v db_name=ets -v db_user=ets -f deploy/db/create-database.sql
sudo -u postgres psql -c '\password ets'

# 2. Backend
cd backend
cp .env.example .env            # set APP_SECRET (openssl rand -base64 48), PGPASSWORD, NODE_ENV=development,
                                # COOKIE_SECURE=false (plain-http dev only), LOG_DIR=./logs
npm install
npm run setup                   # create tables + load the catalogue (4 departments, 30 applications, 513 functions)
npm run create-admin            # first administrator (password asked: 12+ characters)
npm run import-legacy -- ../reference/erp-tracker-original.html   # optional: load the original page's data
npm run dev                     # API on http://127.0.0.1:3000

# 3. Frontend (second terminal)
cd frontend
npm install
npm run dev                     # UI on http://localhost:5173 (proxies /api to :3000)
```

**Tests:** `cd backend && TEST_DATABASE_URL=postgres://ets:<password>@127.0.0.1/ets_test npm test`
— the full suite is ~480 unit + API tests against a **separate, disposable** database that the tests wipe; the
pure unit tests also run without `TEST_DATABASE_URL`.
**Other scripts:** `npm run verify-audit` (audit-trail hash chains), `npm run rotate-app-secret`,
`npm run purge-logs`.

## Production install (Ubuntu Server)

```bash
git clone https://github.com/mscit-admin/ets.git && cd ets
sudo bash deploy/install.sh            # add --dry-run to rehearse without changing anything
```

The installer is a wizard. It asks for the domain or IP address, the certificate type (always HTTPS:
self-signed, Let's Encrypt or your own), the HTTPS/HTTP-redirect and internal ports, the database (local or
remote over TLS), the administrator account, the 2FA policy, the time zone and the backup retention. It shows a
summary to confirm, then installs and configures everything: Node.js, PostgreSQL, nginx, the sandboxed service,
log rotation, encrypted backups (key `/etc/ets/backup.key` — escrow it), the audit-trail protection in the
database and the firewall. Updates: `sudo bash deploy/scripts/update.sh`. Unattended mode:
`--answers deploy/answers.example --yes`. See
[docs/handover/02-Installation-Guide.md](docs/handover/02-Installation-Guide.md).

## Documents

- [STRUCTURE.md](STRUCTURE.md) — what every folder and file is for
- [CHANGELOG.md](CHANGELOG.md) — release notes: every change, fix, upgrade and the operator steps per version
- [docs/handover/](docs/handover/00-Handover-Index.md) — handover pack for the customer (installation, admin
  and user guides, database, security, logging, backup, test plan / UAT, acceptance)
