# Batch 243 — bind Runway task polling to selected model identity

## Change

The Runway adapter now validates the optional `model` receipt returned by `GET /tasks/{id}` before accepting a task lifecycle state or output URLs.

- The persisted provider task ID must still match exactly.
- If Runway includes a `model` field, it must be a string equal to the adapter's selected model.
- A conflicting or malformed model receipt fails closed with `RUNWAY_TASK_MODEL_MISMATCH`.
- Older task responses that omit `model` remain supported; the adapter still binds the resulting status to the selected model from the persisted job/adapter.

## Regression coverage

Adds tests for conflicting provider model identity, exact model match, and compatibility with responses that omit the optional model field.

## Safety

Source, tests and documentation only. No provider request, credentials, provider spending, deployment, migration, paid resource, production change, merge or deletion was performed.
