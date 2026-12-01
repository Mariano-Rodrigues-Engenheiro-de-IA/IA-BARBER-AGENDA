# AGENTS.md

## Cron jobs (pg_cron)

- To pause or resume a scheduled job, use the scheduler's own function: `SELECT cron.alter_job(job_id := <id>, active := <bool>);`. A direct `UPDATE cron.job SET active = ...` is rejected with "permission denied for table job" from both the data-change connection and the migration connection. Why: the Cloud database roles have no write grant on pg_cron's internal table, only on its function.

## Tenant sensitive-field trigger

- Before changing `public.prevent_tenant_sensitive_update`, start from `pg_get_functiondef` of the live database, never from an older repository migration. Why: the live version (snapshotted in drizzle migration `0012_snapshot_prevent_tenant_sensitive_update`) adds staff `tenant-credentials`/`tenant-manage` checks and protects `whatsapp_number`.

## Trinks availability

- Keep pure slot calculations in the existing Trinks `slots.ts` module and provider orchestration in its `index.ts`; creation validates the full API grid without rescheduling-only additions, because a client's occupied window is free only when editing that booking.
- Keep Trinks phantom-confirmation predicates in its existing provider module and gate recovery in the existing dispatcher; a slot selection corrects wording but never authorizes creation, and recovered completion claims require a returned booking ID or a matching active lookup.

## WhatsApp transport

- Keep the authorized shared LID transport policy in `_shared/uazapi-transport.ts`, reused by webhook sends and follow-ups; preserve request-scoped JIDs without changing customer identity, because delivery identifiers are not customer phone numbers.

## Escalation responses

- Apply post-escalation internal-text replacement inside `callAIAgent` before reply persistence and memory extraction, using existing execution evidence without mutating the action ledger, because sent text and stored context must agree.
