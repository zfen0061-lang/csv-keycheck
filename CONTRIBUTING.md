# Contributing to CSV KeyCheck

A useful contribution starts with a small example that somebody else can run. For an unexpected pairing, use fictional keys and point to the exact source line, expected text match and observed conversion. A translation, clearer explanation or reproducible import case is welcome.

1. Use Node.js 20 or newer. You do not need to install packages to build or test the JavaScript.
2. Add a small failing test in `test/`. For a counting change, compare the result with an independent enumeration on a few rows. Verify both one-file and two-file cases.
3. Make the change in `src/` or `bin/`. Preserve exact input text, keep examples invented and check that public summaries cannot reveal filenames, headers, identifiers or row locations. Keep both language versions in sync.
4. Run `node --test`, then `node tools/build.mjs` and `node tools/build.mjs --check`. Commit the generated `docs/index.html` alongside source changes. The offline build must use no remote scripts, fonts, telemetry or runtime fetches.
5. For UI and export changes, run the applicable [optional integration checks](docs/verification.md). Mention the versions you used and any checks you could not run.

Open a focused pull request describing what a user would observe before and after. Leave real customer files, credentials and machine-specific paths out of the repository. The sample files and unit tests may be used to demonstrate a change without real data.
