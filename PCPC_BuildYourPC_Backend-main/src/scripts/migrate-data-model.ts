import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/db';
import ComponentModel from '../models/component';
import {
    MigrationCounters,
    findIdentifierConflicts,
    planLegacyComponentMigration,
    recordPlan,
} from '../domain/catalog/legacyComponentMigration';

// Legacy-component migration to the Chapter 4 data model.
//
// - Default is DRY-RUN: it reports intended changes without writing, and it
//   must not change the database in any way — automatic collection/index
//   creation is disabled for this process.
// - `npm run migrate:data-model -- --write` performs the writes and is
//   idempotent: documents that already carry provenance are skipped, and each
//   write is filtered on the absence of provenance so documents changed after
//   the scan are not overwritten.
// - A real write run against user data additionally requires a reviewed
//   dry-run result and a backup (mongodump) — see docs/chapters/04-data-model.md.
//   Write runs abort before any change when duplicate MPN values exist (the
//   unique partial index would reject them).
// - The script never deletes or merges records and never invents identifiers.

async function main(): Promise<void> {
    const write = process.argv.includes('--write');
    const counters: MigrationCounters = {
        scanned: 0,
        alreadyMigrated: 0,
        toStamp: 0,
        typeNormalizations: 0,
        invalid: 0,
        invalidSamples: [],
    };

    // Review-only process: no automatic index or collection creation.
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);

    await connectDB();

    try {
        const docs = await ComponentModel.find().lean();
        const identifierConflicts = findIdentifierConflicts(docs);

        // MPN is uniquely indexed: duplicates would make writes/indexes fail.
        // GTIN is indexed non-uniquely, so duplicates there are informational.
        const mpnConflicts = Object.keys(identifierConflicts.mpn);
        if (write && mpnConflicts.length > 0) {
            console.error('WRITE aborted: duplicate MPN values present (unique index):');
            for (const [value, count] of Object.entries(identifierConflicts.mpn)) {
                console.error(`  mpn ${value}: ${count} documents`);
            }
            console.error('Resolve the duplicates first; nothing was written.');
            return;
        }

        for (const doc of docs) {
            const plan = planLegacyComponentMigration(doc as never);
            recordPlan(counters, doc as never, plan);

            if (write && plan.kind === 'stamp-provenance') {
                const update: Record<string, unknown> = { provenance: plan.provenance };
                if (plan.typeNormalization) update.type = plan.typeNormalization.to;
                // The filter re-checks the precondition so a document stamped
                // by someone else after the scan is left alone.
                await ComponentModel.updateOne(
                    { _id: doc._id, provenance: { $exists: false } },
                    { $set: update }
                );
            }
        }

        console.log(`Migration ${write ? 'WRITE' : 'DRY-RUN'} result:`);
        console.log(`  scanned:             ${counters.scanned}`);
        console.log(`  already migrated:    ${counters.alreadyMigrated}`);
        console.log(`  to stamp provenance: ${counters.toStamp}`);
        console.log(`  type normalizations: ${counters.typeNormalizations}`);
        console.log(`  invalid (untouched): ${counters.invalid}`);
        for (const sample of counters.invalidSamples) {
            console.log(`    - ${sample.modelName ?? '(no model name)'}: ${sample.reasons.join('; ')}`);
        }

        if (mpnConflicts.length > 0) {
            console.log('  ⚠ duplicate MPN values present (unique index):');
            for (const [value, count] of Object.entries(identifierConflicts.mpn)) {
                console.log(`    mpn ${value}: ${count} documents`);
            }
        } else {
            console.log('  duplicate MPN check: none');
        }
        const gtinConflicts = Object.entries(identifierConflicts.gtin);
        if (gtinConflicts.length > 0) {
            // Non-unique index: duplicates are permitted but worth knowing.
            console.log('  duplicate GTIN values (informational, non-unique index):');
            for (const [value, count] of gtinConflicts) {
                console.log(`    gtin ${value}: ${count} documents`);
            }
        }

        if (!write && counters.toStamp + counters.typeNormalizations > 0) {
            console.log('\nDry-run only. Review the result, back up (mongodump), then run with --write.');
        }
    } finally {
        await disconnectDB();
    }
}

main().catch(error => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Migration failed: ${message}`);
    process.exit(1);
});
