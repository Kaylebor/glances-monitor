# Changelog

## 1.1.0

- Works with Glances 5 as well as Glances 4. The widget detects which REST API
  version (v4 or v5) the server speaks, and detects again if the server is
  upgraded or downgraded while the widget is running.
- The API URL no longer needs a version: `http://host:61208` is enough. URLs
  that end in `/api/4` (the old default) keep working, also after the server
  moved to Glances 5, which no longer serves `/api/4`.
- The General page shows which API version the server answered with.
- Tests for the version differences (`node --test tests/`).

## 1.0.1

- Long AMP results wrap over up to three lines.

## 1.0.0

- First release.
