import { isDeepStrictEqual } from 'node:util';
import SessionBuildModel, { ISessionBuild } from '../models/sessionBuild';

// Owns all Mongoose access for sessions and saved builds. Mutations keep the
// original read-modify-save flow on a single session document (document.save),
// so no new lost-update risk is introduced.

export interface BuildComponentRecord {
    type: string;
    modelName: string;
    price: number;
    [key: string]: unknown;
}

export interface BuildRecord {
    buildId: string;
    components: BuildComponentRecord[];
    totalPrice: number;
    createdAt: Date;
    expiresAt: Date;
    aiGenerated: boolean;
    [key: string]: unknown;
}

export interface SessionRecord {
    sessionId: string;
    builds: BuildRecord[];
    [key: string]: unknown;
}

function toRecord(document: ISessionBuild): SessionRecord {
    return document.toObject() as unknown as SessionRecord;
}

export async function findSession(sessionId: string): Promise<SessionRecord | null> {
    const session = await SessionBuildModel.findOne({ sessionId }).lean();
    return session ? (session as unknown as SessionRecord) : null;
}

// Services mutate detached plain records. Replay only actual changes onto
// the SAME versioned document: appends must remain $push, not a whole-array
// $set that could overwrite concurrent additions. Existing replacements and
// removals retain the original Mongoose save/version behaviour.
async function mutateAndSave(
    session: ISessionBuild,
    mutate: (builds: BuildRecord[]) => void | Promise<void>
): Promise<SessionRecord> {
    const before = toRecord(session).builds;
    const builds = toRecord(session).builds;
    await mutate(builds);
    const samePrefix = builds.length >= before.length && before.every((build, index) =>
        build.buildId === builds[index].buildId
    );
    if (samePrefix) {
        for (let index = 0; index < before.length; index++) {
            if (!isDeepStrictEqual(before[index], builds[index])) {
                const next = builds[index];
                if (next._id !== undefined && String(next._id) === String(before[index]._id)) {
                    // Preserve the original field-level save semantics for
                    // edits to existing builds (e.g. replacement changes only
                    // components and totalPrice, not dates or other fields).
                    for (const field of new Set([...Object.keys(before[index]), ...Object.keys(next)])) {
                        if (!isDeepStrictEqual(before[index][field], next[field])) {
                            session.set(`builds.${index}.${field}`, next[field]);
                        }
                    }
                } else {
                    // A full build replacement retains Mongoose's index
                    // assignment/casting/default-id behaviour.
                    session.builds[index] = next;
                }
            }
        }
        if (builds.length > before.length) session.builds.push(...builds.slice(before.length));
    } else if (!isDeepStrictEqual(before, builds)) {
        // Deletion/reordering previously assigned the full builds array.
        session.set('builds', builds);
    }
    await session.save();
    return toRecord(session);
}

// Loads (upserting if needed) the session document, lets the caller mutate its
// builds, saves and returns the persisted record.
export async function upsertAndSaveBuilds(
    sessionId: string,
    mutate: (builds: BuildRecord[]) => void | Promise<void>
): Promise<SessionRecord> {
    const session = await SessionBuildModel.findOneAndUpdate(
        { sessionId },
        { $setOnInsert: { sessionId, builds: [] } },
        { new: true, upsert: true }
    );

    return mutateAndSave(session, mutate);
}

// Loads the session document without creating one; null means the session does
// not exist and callers decide the not-found outcome.
export async function updateBuildsIfFound(
    sessionId: string,
    mutate: (builds: BuildRecord[]) => void | Promise<void>
): Promise<SessionRecord | null> {
    const session = await SessionBuildModel.findOne({ sessionId });
    if (!session) return null;

    return mutateAndSave(session, mutate);
}

export async function deleteExpiredSessions(now: Date): Promise<number> {
    // Known expiration-model mismatch, preserved deliberately: expiry lives
    // inside builds, but this queries a session-level expiresAt that the
    // schema does not define, so it never matches. Fix belongs to Chapter 7.
    const result = await SessionBuildModel.deleteMany({ expiresAt: { $lt: now } });
    return result.deletedCount ?? 0;
}
