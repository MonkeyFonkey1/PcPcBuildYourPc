import mongoose, { Schema, Document } from 'mongoose';
import { savedBuildSnapshotsSchema } from '../domain/catalog/buildSnapshot';

// Interface for a single component in a build
interface IComponent {
    type: string;
    modelName: string;
    price?: number;
}


interface IBuild {
    buildId: string;
    components: IComponent[];
    totalPrice: number;
    createdAt: Date;
    expiresAt: Date;
    aiGenerated: boolean;
    status?: 'draft' | 'saved';
    // Chapter 4 snapshot contract (domain/catalog/buildSnapshot.ts). Optional
    // and absent on all existing records; Chapter 7 implements the workflow
    // that writes it. Historical totals are never recalculated silently.
    snapshots?: unknown;
}

// Interface for the session document
export interface ISessionBuild extends Document {
    sessionId: string;
    builds: IBuild[];
}

// Schema for the build
const BuildSchema: Schema = new Schema({
    buildId: { type: String, required: true },
    components: [
        {
            type: { type: String, required: true },
            modelName: { type: String, required: true },
            price: Number,
            offerId: String,
        },
    ],
    totalPrice: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    aiGenerated: { type: Boolean, default: false },
    status: { type: String, enum: ['draft', 'saved'] },
    // Stored per the declared SavedBuildSnapshot structure (Chapter 7 writes
    // it); invalid shapes are rejected instead of persisted blindly.
    snapshots: {
        type: Schema.Types.Mixed,
        default: undefined,
        validate: {
            validator: (value: unknown) => {
                if (value === undefined || value === null) return true;
                return savedBuildSnapshotsSchema.validate(value).error === undefined;
            },
            message: 'snapshots do not match the SavedBuildSnapshot contract',
        },
    },
});

// Schema for the session build
const SessionBuildSchema: Schema = new Schema(
    {
        sessionId: { type: String, required: true, unique: true },
        builds: [BuildSchema],
        createdAt: Date,
    },
    { collection: 'session_builds' } 
);

export default mongoose.model<ISessionBuild>('SessionBuild', SessionBuildSchema);
