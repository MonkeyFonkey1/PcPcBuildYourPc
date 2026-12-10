// Usage profile vocabulary (Chapter 8 stage 4), owned by the server. Moved
// here from the selection service so Chapter 9 AI intake can validate
// proposals against the same labels without a service-layer dependency.
// The meaning of each label is fixed by Chapter 8 and must not change here.

import { RankingPriority } from './buildRanking';

export const SUPPORTED_PROFILES = ['gaming', 'workstation', 'office', 'home-theater'] as const;
export type UsageProfile = (typeof SUPPORTED_PROFILES)[number];

// Priorities a profile expresses when the client sends none. Explicit
// priorities always override these defaults. With no benchmark or noise
// evidence in the catalogue yet, 'performance' (gaming, workstation) and
// 'quietness' (home-theater) fall back to price with an explanation, so a
// profile choice alone currently leaves the ranking unchanged — the
// vocabulary and the mechanism are in place for measured evidence.
export const PROFILE_DEFAULT_PRIORITIES: Record<UsageProfile, RankingPriority[]> = {
    gaming: ['performance', 'price'],
    workstation: ['performance', 'price'],
    office: ['price'],
    'home-theater': ['quietness', 'price'],
};
