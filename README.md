# ChatGPT Continuity

Import a ChatGPT export, review its contents and privacy findings, then download a source-referenced continuity package. The app processes the selected files in your browser.

## Start the app

Use Node.js 24 or later and npm. Node.js 26 was used for the build and tests.

1. Install the dependencies from the project folder.

   ```sh
   npm ci
   ```

2. Build the app.

   ```sh
   npm run build
   ```

3. Start the local server.

   ```sh
   npm start
   ```

4. Open [the local workspace](http://127.0.0.1:4173). To stop the server, press Control-C in the terminal.

## Review an export

1. Choose a ChatGPT export ZIP, `conversations.json`, or numbered JSON shards. You can also try the synthetic sample. Exports over 1 GB work, including Zip64 archives. Your browser streams the conversation JSON one conversation at a time and only lists attachments such as images and audio. The limits are 4 GiB of conversation JSON, 128 MiB for one conversation, and 200,000 files in a ZIP. A progress bar shows how much JSON the app has read, and Cancel stops the import.
2. Read the validation report and acknowledge its findings.
3. Review personal-data findings and choose what to keep, remove, or replace. You can mark missed text manually.
4. Review extracted items against their sources. Choose what to include and explicitly approve instructions you want to reuse.
5. Preview and download the package as Markdown, JSON, or ZIP.

The session stays in this tab's memory. Resetting the session clears its review decisions and imported text from the tab. It does not change your original files. Save the package before resetting or closing the tab.

## Privacy and Jev

Local checks detect some common personal-data patterns. They do not find every kind of personal information. Review the source and package preview before sharing a download.

Jev classification is optional. The app previews the exact passage and asks for permission before sending it to the configured provider. A provider may charge for the request. Jev requires separate gateway configuration and is unavailable offline. The local review workflow works without it. Live Jev qualification and release evaluation remain incomplete.

## CapRover setup

The production server returns an error until access settings are configured. In the [CapRover dashboard](https://captain.dev.bots.ac), open the app's environment settings. Set `APP_ORIGIN` to the exact HTTPS app origin, then set `APP_BASIC_AUTH_USER` and `APP_BASIC_AUTH_PASSWORD`. The username cannot contain `:`. The password must be at least 16 characters. Keep these values in CapRover. Do not commit them or send them in chat.

Route production traffic through CapRover's NGINX reverse proxy. It must forward `X-Forwarded-Proto: https`. The server rejects requests without that HTTPS header before the Basic Auth challenge.

Jev stays unavailable until the server has `TYPESAFE_API_KEY`, `APP_ACCESS_TOKEN` (at least 32 characters, no spaces), and `JEV_ENABLED=true`. Also verify the upstream spending cap, input bound, single-instance limit, and persistent ledger volume before setting `JEV_UPSTREAM_CAP_CONFIRMED=true`, `JEV_BOUND_CONFIRMED=true`, `JEV_SINGLE_INSTANCE=true`, and `JEV_DURABLE_VOLUME=true`. Configure finite `JEV_REQUESTS_24H`, `JEV_TOKENS_24H`, and `JEV_INPUT_BOUND` values with a persistent `JEV_LEDGER_PATH`. The app's local review does not require these settings.

The evaluation route has a separate `JEV_EVALUATION_ENABLED=true` opt-in. Keep it off until the release rubric and evaluation data are approved. Enabling the route alone does not qualify a release.

After an initial online load, the installed app shell and local review workflow can work offline. Imported files and review data are not intended for the offline cache.

## Run checks

Run the local tests and production build from the project folder.

```sh
npm test
```

```sh
npm run build
```

Browser tests require the Playwright browser binaries.

```sh
npx playwright install
```

```sh
npm run test:e2e
```

See the [design and acceptance criteria](docs/superpowers/specs/2026-12-11-chatgpt-continuity-design.md) for scope and release requirements.
