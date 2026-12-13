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
