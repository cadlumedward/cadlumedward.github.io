# AutoQA Cad Nexus

Voice assistant for Edward Cadlum's Atlas Capture AutoQA Dispute QA/QC team.

Live path after GitHub Pages refresh: https://cadlumedward.github.io/autoqa-nexus/

Until `config.js` has a backend URL, the page runs in labelled **DEMO MODE**. Sample answers only. No live guidelines.

## What the team sees

- A circle of stardust, a glowing mic, captions, and spoken prompts. No robot.
- Click the mic once to allow microphone and sound. After that the mic is only a small status light.
- First it asks for a work email and a one-time code, then the project, then the P0 lane, then the question.
- It listens again after each answer.

## What Edward must do once

Follow `apps-script/SETUP.md`. That deploys the Google Apps Script backend under the cadlume account and then pastes the web app URL into `config.js`.

## Tests

```
node autoqa-nexus/tests/unit-parse.js
node autoqa-nexus/tests/unit-codegs.js
```

Headless DEMO flows need Playwright and Chrome. See the pull request for the latest run notes.
