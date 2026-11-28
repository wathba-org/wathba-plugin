# Wathba plugin

README.md says how this repository works ("How this repository works") and how a change reaches DEV and production ("Change the plugin", "Release production"). Read it before changing anything.

## Production safety

This repo has no feature flags; the way it reaches members is the switch. A merge into `dev` reaches DEV agents only, and production agents get a change only at a release, after the matching platform release is in production. Its version of the migration rule: a release works with the platform release production serves, and plugin text never names a tool, a flow or an operation that the server it talks to does not serve yet. The feature itself stays behind its platform flag.

Every PR has a `## Production safety` section, usually `Flag: none — <reason>`, that says how the change is undone (a revert on `dev`; in production, a hotfix PR into `main` with a higher `version`) and what shows it failing. The full rule and the section to copy are in the "Production safety" section of the workspace `CLAUDE.md` (in the folder that holds the `wathba-org` clones).
