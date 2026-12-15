# EduNexus - Remote MySQL & Vercel Setup

This application has been migrated from Supabase to **Remote MySQL**. Both the React frontend (Vite) and Node.js Express backend API run seamlessly on **Vercel** with full Remote MySQL support.

---

## 🛠️ Remote MySQL Setup Instructions

### 1. Database Schema
- Execute [`mysql_schema.sql`](mysql_schema.sql) on your remote MySQL database (e.g. Hostinger / cPanel phpMyAdmin / MySQL Workbench).
- The Express backend also auto-creates all 11 required tables on startup if they do not exist.

### 2. Allow Remote MySQL Access (cPanel / Hosting Control Panel)
If your MySQL database is hosted on cPanel/Hostinger (`lyfee.in`):
1. Log in to your hosting panel (cPanel / Hostinger hPanel).
2. Go to **Remote MySQL** / **Remote Database**.
3. Under **Access Hosts**, add `%` (or `0.0.0.0/0`) so that Vercel Serverless Functions and your backend environment can connect to port `3306`.

---

## 🚀 Deploying to Vercel

1. Push your code to GitHub / GitLab / Bitbucket.
2. Go to [Vercel Dashboard](https://vercel.app) and click **Add New Project**.
3. Select your repository.
4. Add the following **Environment Variables** in Vercel Project Settings:

| Key | Example Value | Description |
|---|---|---|
| `DB_HOST` | `lyfee.in` | Remote MySQL Host IP or Domain |
| `DB_USER` | `u546576758_joisschools` | MySQL Username |
| `DB_PASSWORD` | `Admin@Future@2026` | MySQL Password |
| `DB_NAME` | `u546576758_joisschools` | Database Name |
| `DB_PORT` | `3306` | MySQL Port (Default 3306) |

5. Click **Deploy**. Vercel will automatically host:
   - Frontend static build (`/`)
   - Serverless Node API routes (`/api/*`) handled by `api/index.js` & `vercel.json`

---

## 💻 Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure `.env` with your remote MySQL credentials:
   ```env
   DB_HOST=lyfee.in
   DB_USER=u546576758_joisschools
   DB_PASSWORD=Admin@Future@2026
   DB_NAME=u546576758_joisschools
   DB_PORT=3306
   PORT=5000
   ```
3. Run concurrent dev server (Frontend + Backend):
   ```bash
   npm run dev
   ```
   - Frontend: `http://localhost:3000`
   - Backend API: `http://localhost:5000/api`
