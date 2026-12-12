---
name: wathba
description: "Use when the member asks in Arabic or English to browse Wathba (وثبة) projects, notices, services or integration docs, or to create a project with a sandbox environment."
---

# Wathba

Start with `wathba_get_service` without arguments for projects and the
service catalog. Search by name with `query`. Use
`wathba_execute_read_operation` to read workspace data or documentation.

For a new sandbox project, use `wathba_open_flow` to let the member fill
in the form. If they explicitly ask for direct creation instead, use
`wathba_execute_write_operation`. Both create a real project. Use one
path per request.

This connection cannot activate services or run live operations.
If the tools are missing, ask the member to sign in to Wathba in Claude.
