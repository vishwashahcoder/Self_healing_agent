# Self-Healing CI/CD Agent

An automated CI/CD pipeline that detects test failures in GitHub Actions, uses Gemini AI to fix the broken code, verifies the fix, and opens a Pull Request.

## Flow

1. **Push to `main`** → Triggers the GitHub Actions workflow (`.github/workflows/main.yml`).
2. **Build & Test** → Installs dependencies and runs `npm test` (`test.js`).
3. **Failure Detected** → If tests fail, the `self-heal-on-failure` job runs `node heal.js`.
4. **AI Diagnosis & Fix** → `heal.js` captures the error output, reads the project files, and sends them to the Gemini API (`gemini-2.5-flash`) to generate a fix.
5. **Verify** → `heal.js` writes the fix and re-runs `npm test` to confirm it passes.
6. **Auto-PR** → If tests pass, it creates a `self-heal/<run_id>` branch, commits the fix, pushes it, and opens a Pull Request on GitHub.

## Setup

1. In your GitHub repository, go to **Settings → Secrets and variables → Actions**.
2. Add a repository secret named `GEMINI_API_KEY` with your Gemini API key.
3. Push to `main` — `GITHUB_TOKEN` is provided automatically by GitHub Actions.

## Local Usage

```powershell
npm install
npm test
```
