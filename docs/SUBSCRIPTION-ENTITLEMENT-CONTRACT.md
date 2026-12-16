# Subscription entitlement contract

## Video generation
A new generation dispatch is allowed only when the authenticated account's trusted, current subscription explicitly grants `features.videoGeneration=true` and includes the requested provider and model in its entitlement snapshot.

The server resolves subscription state from Supabase using server-only credentials. Browser-supplied plan codes, credit claims, provider allowlists and entitlement flags are ignored. Missing, malformed, expired, ambiguous or unreadable subscription state fails closed.

The entitlement snapshot is read once per approval submission and reused for every shot. A consumed approval replay remains idempotent and does not create a new reservation.

The gate applies to both the legacy cloud-video dispatch and the isolated Neon staging approval dispatch. It runs before approval registration or queue enqueue; a rejected request never reaches a provider.

## Failure contract
- Missing generation/provider/model entitlement: HTTP 403.
- Ambiguous active subscription: HTTP 409.
- Subscription lookup unavailable: HTTP 503.

## Separate controls
Agency team seats, project credit pools, member spend caps, subscription allowance publication and recurring wallet grants are separate controls. This contract does not grant team membership, generation credits or spend-limit exemptions. Team-seat enforcement remains a separate staging integration and must not be treated as implemented by the generation gate.


## Enterprise dubbing entitlements

The canonical staging worker resolves dubbing privileges from the active subscription row and its server-side immutable entitlement snapshot. Browser-supplied plan names or feature flags are never trusted.

Enterprise plan snapshots must explicitly include:

```json
{
  "dubbing": {
    "transcript_edit": true,
    "regeneration": true
  }
}
```

The worker accepts these features only when the owner has an active subscription with `plan_code = "enterprise"` and the corresponding boolean is true. Missing snapshots, inactive/expired subscriptions, other plan codes, missing flags, ambiguous billing records and reader errors fail closed. This contract does not grant access merely because a customer has an Enterprise-labelled workspace.
