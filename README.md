# SkillMatch v1.1 – AI-supported employee assignment

SkillMatch helps a project manager build a project team.

1. **Rules first.** Our own code removes people who break the hard rules: the weekly hour limit (40 h, never above 45 – Labour Law 4857, Art. 63), leave, contract end and required certificates.
2. **AI ranks.** The remaining people are sent to the Claude API **without names**. Each person gets a score (0–100) and a short reason. The answer is checked against the rules again.
3. **The manager decides.** A change needs a written reason. Conflicts between two managers go to the department head.
4. **The employee is told.** A selected employee gets a notification: a bell with the number of unread messages and a pop-up (FR-11).

Version 1.1 (27.12.2026) adds the instructor's requests: notifications with read/unread state, and optional profile photos (the employee adds the own photo, HR can add any photo; photos are never sent to the AI).

Systems Analysis and Design – individual project by Sefa Büyükyıldız (2204109046). All people in the data are fictional.

## Technology

| Part | Technology |
|---|---|
| Front end | React 18 + TypeScript, built with Vite (`web/`) |
| Back end | Python 3.12, FastAPI, Uvicorn (`api/`) |
| Database | PostgreSQL 16 – 10 core tables (logical ER diagram, 3NF) + 5 support tables (`api/schema.sql`) |
| AI | Anthropic Claude API (`claude-sonnet-5-5`), called only from the back end |
| Login | bcrypt password hashes, JWT tokens, role-based access |
| Hosting | Render (web service + PostgreSQL), see `render.yaml` |

## Run on your computer

```bash
# 1. Database
createdb skillmatch

# 2. Back end (creates the tables and loads the test data at the first start)
cd api
pip install -r requirements.txt
export DATABASE_URL=postgresql://localhost/skillmatch
export JWT_SECRET=any-long-random-text
export ANTHROPIC_API_KEY=sk-ant-...      # optional: without it, the backup list is used (NFR-06)
uvicorn main:app --port 8000

# 3. Front end (development)
cd web
npm install
npm run dev            # http://localhost:5173 ; "npm run build" writes web/dist, which the back end serves
```

Test accounts (test data only): `deniz.kaya`, `ali.erdem` (managers), `elif.sahin`, `derya.ucar` (employees), `burak.demir` (HR), `selin.yilmaz` (department head), `okan.avci` (admin). The password is given to the instructor separately.

## Deploy on Render

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, choose the repository. Render reads `render.yaml` and creates the web service and the database.
3. Enter `ANTHROPIC_API_KEY` when Render asks for it.
4. Open `https://<service>.onrender.com`. The free plan sleeps after 15 minutes without visits; the first visit can take about a minute.

## Tests

```bash
cd api && DATABASE_URL=postgresql://localhost/skillmatch_test pytest -v tests/     # TC-01 to TC-22 without TC-13, 17, 18 (API + database)
cd web && node --experimental-strip-types --test tests/gaps.test.ts                 # TC-13 (front end)
```
The test database is emptied and filled again by the tests. Never point the tests at the real database.
