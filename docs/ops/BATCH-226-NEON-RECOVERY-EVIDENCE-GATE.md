# Batch 226 — Neon recovery drill evidence gate

## Purpose

Batch 216 established disposable PostgreSQL backup/restore checks. Batch 217 corrected the Neon Object Storage recovery model and documented the remaining branch-aware drill. Batch 225 tightened the live storage target guard. This batch makes the real recovery drill's acceptance evidence machine-verifiable before anyone can call disaster recovery accepted.

This is an evidence validator, not a recovery executor. It does not create, reset, restore, or delete Neon branches or storage objects.

## Fixed target boundary

Evidence is accepted only for:

- Isolated staging project: `hidden-boat-85273783`
- Staging parent branch: `br-rapid-cherry-bemy096c`
- Region: `us-east-2`
- Private bucket: `executive-visuals-media`

The production-capable project `dawn-credit-96457353` and production branch `br-mute-thunder-befc5kjf` are explicitly prohibited. Each scenario must use four distinct disposable branch IDs: inheritance child, PITR child, reset child and pre-reset backup branch. No scenario may target the staging parent itself.

## Required evidence

The validator requires positive, explicit results for all of the following:

1. **Inheritance:** child inherited the private bucket and parent sentinel; sentinel SHA-256 recorded.
2. **Isolation:** child write is readable on child but absent on parent; child tombstone does not delete the parent object.
3. **Instant restore:** database marker is absent after PITR while the Object Storage sentinel remains readable. Neon PITR restores the Postgres timeline; it does not rewind Object Storage.
4. **Reset from parent:** pre-reset child state was preserved to a backup branch before reset; child database and Object Storage both match the parent's current baseline afterwards.
5. **Cleanup:** all disposable branches and synthetic objects removed; customer data and production untouched.
6. **Measurements:** drill start/end, database restore duration, object verification duration, total recovery duration and observed data-loss window.
7. **Evidence references:** at least three local artifact names (for example branch inventory, checksum report and timing log). Do not put signed URLs, secrets, tokens, connection strings or authorization headers in evidence.

## Validate a completed evidence file

After a separately authorized operator runs the real drill and assembles a sanitized JSON evidence file:

```sh
npm run verify:neon-recovery-evidence
node scripts/validate-neon-recovery-evidence.mjs ./recovery-evidence.json
```

The second command validates the supplied file and prints a sanitized summary only. The validator never prints the input evidence or credentials.

## Recovery semantics and limits

- Neon Instant restore/PITR rewinds all databases on the selected branch to a timestamp or LSN; it does not restore Object Storage.
- Reset from parent replaces the child branch's database and Object Storage state with the parent's current state. Preserve the child state to a separate backup branch first.
- A restore on a root branch can create an automatic backup branch and can affect root/child lineage. The actual exercise must use only disposable children and must not restore or reset the shared staging parent.
- Neon Free plan history is currently documented as capped at six hours and 1 GB. The observed staging history window was six hours. This is not evidence of an adequate business RPO. A longer retention window has a usage cost and must not be changed without a separate plan/cost review and explicit approval.
- The drill's measured values are environment-specific observations, not an SLA. Business owners must approve RPO/RTO targets separately.

## What this batch does not claim

- No live branch was created, restored, reset or deleted.
- No storage object was uploaded, deleted or copied.
- No credentials were read or configured.
- No RPO/RTO has been accepted.
- No backup/restore acceptance is declared complete.
- No production system was touched and no paid infrastructure was provisioned.

## Validation

```sh
npm run verify:neon-recovery-evidence
```

The unit tests cover target allowlisting, protected-branch rejection, each required recovery semantic, cleanup, timing completeness and secret/URL rejection.
