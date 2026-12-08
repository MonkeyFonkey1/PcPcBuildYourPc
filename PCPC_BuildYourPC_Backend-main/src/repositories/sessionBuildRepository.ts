import { Error as MongooseError } from 'mongoose';
import { ApplicationError } from '../errors/applicationErrors';
import { isDeepStrictEqual } from 'node:util';
import SessionBuildModel, { ISessionBuild } from '../models/sessionBuild';

// Owns all Mongoose access for sessions and saved builds. Mutations keep the
// original read-modify-save flow on a single session document (document.save),
// so no new lost-update risk is introduced.

export interface BuildComponentRecord {
    type: string;
    modelName: string;
    price?: number;
    [key: string]: unknown;
}

export interface BuildRecord {
    buildId: string;
    components: BuildComponentRecord[];
    totalPrice: number;
    createdAt: Date;
    expiresAt: Date;
    aiGenerated: boolean;
    status?: 'draft' | 'saved';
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
                // Snapshot revisions and their build changes must commit together.
                if (!isDeepStrictEqual(before[index].snapshots, next.snapshots)) {
                    session.increment();
                }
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
    try {
        await session.save();
    } catch (error) {
        if (error instanceof MongooseError.VersionError) {
            throw new ApplicationError('The build changed during this request. Reload it and try again.', 409);
        }
        throw error;
    }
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
        { $setOnInsert: { sessionId, builds: [], createdAt: new Date() } },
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

// The signed selection uses the same build ID for every confirmation and
// retry. An atomic conditional append lets only one request use that ID.
export async function appendSelectedBuild(
    sessionId: string,
    build: BuildRecord,
    createSession: boolean,
): Promise<SessionRecord | null> {
    try {
        await SessionBuildModel.updateOne(
            { sessionId, 'builds.buildId': { $ne: build.buildId } },
            {
                $setOnInsert: { sessionId, createdAt: build.createdAt },
                $push: { builds: build },
                $inc: { __v: 1 },
            },
            { upsert: createSession, runValidators: true, setDefaultsOnInsert: false },
        );
    } catch (error) {
        if (!createSession || (error as { code?: number }).code !== 11000) throw error;
        // A concurrent upsert may have created the session. Retry without an
        // upsert so a different build can still be appended to it.
        return appendSelectedBuild(sessionId, build, false);
    }
    return findSession(sessionId);
}

export interface ExpirationCleanupResult {
    // Sessions removed entirely (left with zero builds after cleanup).
    sessionsDeleted: number;
    // Sessions that had at least one expired unsaved draft pulled.
    sessionsWithExpiredBuilds: number;
}

// A snapshot is price history. Only drafts with explicit lifecycle status expire.
const EMPTY_SESSION_GRACE_MS = 24 * 60 * 60 * 1000;

export async function deleteExpiredSessions(now: Date): Promise<ExpirationCleanupResult> {
    const expiredDraft = { status: 'draft', expiresAt: { $lte: now } };
    const pull = await SessionBuildModel.updateMany(
        { builds: { $elemMatch: expiredDraft } },
        { $pull: { builds: expiredDraft }, $inc: { __v: 1 } },
    );

    const removeEmpty = await SessionBuildModel.deleteMany({
        createdAt: { $lte: new Date(now.getTime() - EMPTY_SESSION_GRACE_MS) },
        builds: { $size: 0 },
    });

    return {
        sessionsDeleted: removeEmpty.deletedCount ?? 0,
        sessionsWithExpiredBuilds: pull.modifiedCount ?? 0,
    };
}
