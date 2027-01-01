# One-time setup for AutoQA Cad Nexus

This is the only setup Edward needs to do. The public website cannot talk to the team spreadsheet until this Apps Script web app is deployed.

Do this while signed in as **cadlume**.

## What you will connect

- Spreadsheet: AutoQA Dispute — Team Q&A & Tickets  
  ID: `1n7REzTp3hUoqRk2V3vBxT0FA0XWSVwAuQEd7LKy-00w`  
  Tabs already present: Questions, Tickets, Audit, Instructions
- Guidelines Google Doc (read live, all tabs):  
  ID: `18jQJr6w84YAxBZEJSzMGh3NtG8Ge02wO__PSzWnTTa4`

Do **not** paste guideline text, staff emails, or API keys into GitHub.

## Steps

1. Open [Google Apps Script](https://script.google.com/) and create a new project named `AutoQA Cad Nexus`.
2. Replace the default `Code.gs` with the contents of `autoqa-nexus/apps-script/Code.gs` from this repository.
3. Open Project Settings, tick **Show "appsscript.json" manifest file in editor**, then replace the manifest with `autoqa-nexus/apps-script/appsscript.json`.
4. In Project Settings → Script Properties, add:

   | Name | Value |
   |---|---|
   | `SPREADSHEET_ID` | `1n7REzTp3hUoqRk2V3vBxT0FA0XWSVwAuQEd7LKy-00w` |
   | `GUIDELINES_DOC_ID` | `18jQJr6w84YAxBZEJSzMGh3NtG8Ge02wO__PSzWnTTa4` |
   | `OWNER_EMAIL` | the Gmail address that should have owner rights |
   | `TEAM_ALLOWLIST` | team emails, separated by commas. Keep this only in Script Properties. |
   | `SESSION_SECRET` | any long random string |
   | `AI_ENABLED` | `false` |
   | `BRAIN_FOLDER_ID` | optional private Drive folder for dated guideline snapshots |
   | `GEMINI_API_KEY` | optional. Create a free key in Google AI Studio. Do **not** turn on billing. Paste it only here, never in chat or GitHub. |
   | `GEMINI_MODEL` | optional. Default is `gemini-2.0-flash-lite`. |

5. In the editor, choose the function `setup` and click Run. Approve Sheets, Docs, Drive, and email when Google asks. This creates the Conversation tab if it is missing and checks the existing headers.
6. Click **Deploy → New deployment → Web app**.
   - Execute as: **Me**
   - Who has access: **Anyone**
7. Copy the web app URL.
8. Open `autoqa-nexus/config.js` in this repository and set `backendUrl` to that URL. Commit and wait for GitHub Pages to refresh.

When you later change `Code.gs`, do **not** create a second deployment. Open **Deploy → Manage deployments**, click the pencil on the existing web app, choose **New version**, and deploy. The URL stays the same, so `config.js` does not need a new link. This update also logs each conversation turn and uses follow-up history, so redeploy the existing web app after merging.

Until step 8, the page stays in labelled **DEMO MODE** with sample answers.

## Optional Gemini answers

The assistant already works with no Gemini key. It translates with Google’s built-in translator and looks up matching guideline passages.

If you later add a free Gemini key, first decide whether Atlas Capture guideline excerpts may be sent to Google’s Gemini free tier. Free-tier terms may allow the provider to use submitted content. Leave `AI_ENABLED` as `false` until you approve that.

## After deploy

- Team members open https://cadlumedward.github.io/autoqa-nexus/
- First visit: click the glowing mic once. That unlocks microphone and sound. After that the mic becomes a small status light and the assistant runs on its own.
- If permission is lost or the session goes idle, the glowing mic returns. Click it again.
- If the microphone is blocked, type in the text field and press Enter.
- Type the work email, then the 6-digit code. The session lasts 48 hours.
- Each Chrome or Edge computer needs that first microphone permission.

## If something fails

- `setup` says a header is missing: do not rename the sheet columns. The backend matches columns by header name.
- Codes never arrive: confirm the email is in `TEAM_ALLOWLIST` and that MailApp was authorized.
- The website still says DEMO MODE: `config.js` still has a blank `backendUrl`, or Pages has not refreshed.

## Grok voice

The live page uses Edward’s existing Worker at `https://cadlum-grok-voice.cadlume.workers.dev/tts`. The GitHub Pages origin is already allowed. No Worker change is required for AutoQA Cad Nexus unless that allowlist is later narrowed. If Grok voice fails, the page falls back to the browser voice.
