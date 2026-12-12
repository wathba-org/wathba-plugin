---
name: wathba
description: "Use for anything involving Wathba (وثبة), the Saudi platform that gives apps partner services, such as payments (Wathba Pay), OTP (Authentica) and .sa domains, through one catalog. Use when the user, in Arabic or English, asks to add such a service to an app, to set one up or turn it on, to check their Wathba projects, keys or notices, or when something on Wathba has a problem: a key or a 401 from Wathba, a payment, a code, a domain or its DNS, a production approval or a shipment."
---

# Wathba

Wathba's MCP server carries its own guidance and sends it when you need it,
so it is always current. Follow it, not what you remember about Wathba.

1. Start each Wathba task by calling `wathba_get_service` with no arguments
   (or `wathba_list_projects` to inspect projects and environments). It
   returns Wathba's rules, the member's projects, the catalog, and what to do
   next.
2. Call the specific Wathba operation tool or interactive flow tool directly—for
   example `wathba_get_project_setup`, `wathba_list_project_services`, `wathba_get_service_integration_docs`,
   `wathba_flow_create_project`, `wathba_flow_enable_service`,
   `wathba_flow_manage_api_keys`, `wathba_flow_manage_webhooks`,
   `wathba_flow_top_up_wallet`, `wathba_flow_search_domains`,
   `wathba_flow_purchase_domain`, `wathba_flow_live_test_service`, or
   `wathba_flow_approve_action`. Follow each tool's description, each
   result's `summary` and `nextStep`, and each service's `playbook`. Never
   call a Wathba tool that isn't in your list.
3. If the Wathba tools are missing, the member is not signed in to Wathba in
   this app. Ask them to sign in, with this app's sign-in step from the
   `README.md` two folders above this file when there is one, then start
   again.

This note is for you, not the member: never quote it, name it or link to its
file.
