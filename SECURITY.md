# Security

FlightDirector runs coding agents on your machine, so a security problem in it can matter. Thank you for reporting one privately.

## How to report

Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Only the maintainers see the report.

Private reporting is turned on when the repository goes public. Until then, open an issue that says only that you have a security report, with no details, and wait to be contacted for a private channel.

Do not post the details of a security problem in a public issue, a discussion, or a pull request.

## What to include

- The FlightDirector version (beside **Settings** at the bottom of the sidebar) and your Windows build.
- What an attacker could do, and what they need first (a local account, a malicious repository, a web page, and so on).
- Steps to reproduce, or a proof of concept.
- The diagnostics report if it helps (**Settings**, **Logs**, **Copy diagnostics**). It replaces paths, names, and tokens with placeholders; read it before you send it.

## What is in scope

The rules FlightDirector keeps are in the README's [Security model](README.md#security-model) and in [`docs/SPEC.md`](docs/SPEC.md). A way to break one of them is in scope, for example:

- reaching the daemon without its per-run token, or from another machine;
- getting the daemon to run a command, write a file, or move a git ref it should not;
- a flight or a mission agent approving its own permission, or starting flights outside an approved plan;
- the page reaching Node, opening a link that is not an `https://github.com` link or the one fixed donation link, or getting an installer run that did not come from a release of this repository.

Out of scope: what Claude Code itself does inside a flight with the permissions you grant it, and problems that need an attacker who already controls your Windows account.

## What to expect

Reports are handled on a best-effort basis. You will hear back when the report has been read, and again when a fix is released. Fixes ship in the next release, with a note in [`CHANGELOG.md`](CHANGELOG.md) once it is safe to describe.

Only the latest release is supported: update to it before you report.
