const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPOSITORY = process.env.GITHUB_REPOSITORY;
const GITHUB_RUN_ID = process.env.GITHUB_RUN_ID || Date.now().toString();
const BASE_BRANCH = process.env.GITHUB_REF_NAME || 'main';

if (!GEMINI_API_KEY) {
  console.error('Missing GEMINI_API_KEY environment variable.');
  process.exit(1);
}

function runCommand(cmd) {
  try {
    const stdout = execSync(cmd, { encoding: 'utf8', stdio: 'pipe' });
    return { ok: true, output: stdout };
  } catch (err) {
    return {
      ok: false,
      output: `${err.stdout || ''}\n${err.stderr || ''}\n${err.message || ''}`.trim(),
    };
  }
}

async function askGeminiForFix(errorOutput, files) {
  const prompt = `You are a self-healing CI/CD agent. A Node.js project failed its test/build.
Analyze the error output and the project files below, then return ONLY valid JSON (no markdown fences) with this exact shape:
{
  "file": "relative/path/to/file.js",
  "content": "full updated file content",
  "explanation": "short summary of what was wrong and how you fixed it"
}

Error output:
${errorOutput}

Project files:
${Object.entries(files)
  .map(([name, content]) => `--- ${name} ---\n${content}`)
  .join('\n\n')}`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    }
  );

  if (!res.ok) {
    throw new Error(`Gemini API error: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('Empty response from Gemini API.');
  }
  return JSON.parse(text);
}

async function createPullRequest(branchName, title, body) {
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) {
    console.log('Skipping PR creation (missing GITHUB_TOKEN or GITHUB_REPOSITORY).');
    return;
  }

  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/pulls`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title,
      body,
      head: branchName,
      base: BASE_BRANCH,
    }),
  });

  if (!res.ok) {
    throw new Error(`GitHub PR creation failed: ${res.status} ${await res.text()}`);
  }

  const pr = await res.json();
  console.log(`Pull Request created: ${pr.html_url}`);
}

async function main() {
  console.log('Running tests to capture failure...');
  const testResult = runCommand('npm test');
  if (testResult.ok) {
    console.log('Tests already pass. Nothing to heal.');
    return;
  }

  console.log('Captured failure:\n', testResult.output);

  const candidateFiles = ['test.js', 'index.js', 'package.json'];
  const files = {};
  for (const file of candidateFiles) {
    const fullPath = path.join(process.cwd(), file);
    if (fs.existsSync(fullPath)) {
      files[file] = fs.readFileSync(fullPath, 'utf8');
    }
  }

  console.log('Asking Gemini for a fix...');
  const fix = await askGeminiForFix(testResult.output, files);
  console.log(`Proposed fix for ${fix.file}: ${fix.explanation}`);

  const targetPath = path.join(process.cwd(), fix.file);
  fs.writeFileSync(targetPath, fix.content, 'utf8');

  console.log('Verifying fix with npm test...');
  const verifyResult = runCommand('npm test');
  if (!verifyResult.ok) {
    console.error('Fix did not pass tests:\n', verifyResult.output);
    process.exit(1);
  }

  console.log('Tests passed after self-heal!');

  const branchName = `self-heal/${GITHUB_RUN_ID}`;
  execSync('git config user.name "self-healing-agent"');
  execSync('git config user.email "self-healing-agent@users.noreply.github.com"');
  execSync(`git checkout -b ${branchName}`);
  execSync(`git add "${fix.file}"`);
  execSync(`git commit -m "chore: self-heal ${fix.file}"`);
  execSync(`git push origin ${branchName}`);

  await createPullRequest(
    branchName,
    `Self-heal: fix ${fix.file}`,
    `Automated fix generated after CI failure.\n\n**Explanation:** ${fix.explanation}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
