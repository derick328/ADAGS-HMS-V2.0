package com.adags.modules.encounters.domain;

// 07-doctor.md §7: internal referral finalizes the current clinician's
// record and reassigns the same encounter; admission and surgery use their
// own dedicated actions.
public enum DispositionOutcome {
    CONSULT_COMPLETE,
    INTERNAL_REFERRAL,
    REFERRED_OUT,
    DECEASED
}
