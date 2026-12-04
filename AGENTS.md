# Agent Instructions

This repository is intended to be publishable. Keep local agent memory, machine-specific paths, credentials, generated duplicate files, and private handoff notes out of tracked changes.

Before preparing a public commit or release:
- Run `python3 scripts/scan_repo_secrets.py`.
- Run the relevant test suite for the touched area.
- Do not commit `.env` files, `.dev.vars`, dump files, logs, local browser reports, or files created as Finder/agent duplicates such as `* 2.*`.
- Prefer repo-relative paths in docs and reports instead of absolute local paths.

See [architecture](docs/ARCHITECTURE.md) for component ownership,
[contributing](CONTRIBUTING.md) for local checks, and [the maintainer update
guide](UPDATE.md) for production updates.
