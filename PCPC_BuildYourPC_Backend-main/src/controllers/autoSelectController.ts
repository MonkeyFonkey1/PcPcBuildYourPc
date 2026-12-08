import { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { respondToServiceError } from '../errors/httpMapping';
import { autoSelectSaveSchema, autoSelectSchema, autoSelectSwapSchema } from '../schemas/autoSelectSchema';
import * as autoSelectService from '../services/autoSelectService';
import * as sessionBuildsService from '../services/sessionBuildsService';
import { issueAutomaticBuildQuote, readAutomaticBuildQuote } from '../services/automaticBuildQuote';

// HTTP translation for the deterministic automatic-selection workflow
// (Chapter 8 stage 3). The three optimizer outcomes are explicit response
// statuses; an exhausted search and a limit-stopped search are never merged.
export const selectAutomaticBuild = async (req: Request, res: Response): Promise<void> => {
    const { error, value } = autoSelectSchema.validate(req.body);
    if (error) {
        res.status(400).json({ message: error.details[0].message });
        return;
    }

    try {
        const result = await autoSelectService.runAutomaticSelection({
            budgetBani: value.budgetBani,
            requirements: value.requirements,
        });
        if (result.status === 'no-feasible-build') {
            res.status(200).json(result);
            return;
        }
        const sessionId = value.sessionId ?? randomUUID();
        const candidates = result.candidates.map(candidate => ({
            ...candidate,
            quote: issueAutomaticBuildQuote({
                sessionId,
                buildId: randomUUID(),
                createSession: value.sessionId === undefined,
                budgetBani: value.budgetBani,
                requirements: value.requirements,
                components: candidate.components.map(({ componentId, offerId, priceBani }) => ({
                    componentId, offerId, priceBani,
                })),
            }),
        }));
        res.status(200).json({ ...result, candidates });
    } catch (err) {
        respondToServiceError(res, err, 'Error selecting automatic build');
    }
};

// Preview of alternatives for one part of a quoted candidate (Chapter 8
// stage 4, prompt 3). Pure read: nothing is saved. Every valid alternative
// comes back with a fresh server-signed quote carrying the projected build;
// invalid alternatives are listed with reasons and no quote.
export const previewSwaps = async (req: Request, res: Response): Promise<void> => {
    const { error, value } = autoSelectSwapSchema.validate(req.body);
    if (error) {
        res.status(400).json({ message: error.details[0].message });
        return;
    }

    try {
        const quote = readAutomaticBuildQuote(value.quote);
        const result = await autoSelectService.previewSwaps({
            sessionId: quote.sessionId,
            buildId: quote.buildId,
            createSession: quote.createSession,
            budgetBani: quote.budgetBani,
            requirements: quote.requirements,
            components: quote.components,
        }, value.category);
        const alternatives = result.alternatives.map(alternative => ({
            ...alternative,
            quote: issueAutomaticBuildQuote({
                sessionId: quote.sessionId,
                buildId: quote.buildId,
                createSession: quote.createSession,
                budgetBani: quote.budgetBani,
                requirements: quote.requirements,
                components: alternative.components,
            }),
        }));
        res.status(200).json({ ...result, alternatives });
    } catch (err) {
        respondToServiceError(res, err, 'Error previewing alternatives');
    }
};

// Saving the user's selected candidate. A price change since the
// recommendation comes back as an explicit price-changed response carrying
// the recomputed total; hard rejections (stale or unavailable offers,
// compatibility, budget) map to 400 through the shared error handling.
export const saveSelectedBuild = async (req: Request, res: Response): Promise<void> => {
    const { error, value } = autoSelectSaveSchema.validate(req.body);
    if (error) {
        res.status(400).json({ message: error.details[0].message });
        return;
    }

    try {
        const quote = readAutomaticBuildQuote(value.quote);
        const result = await sessionBuildsService.saveSelectedCandidate(quote);
        if (result.status === 'saved') {
            res.status(200).json(result);
            return;
        }
        const currentPrices = new Map(result.changes.map(change => [change.offerId, change.currentPriceBani]));
        const updatedQuote = issueAutomaticBuildQuote({
            ...quote,
            components: quote.components.map(part => ({
                ...part, priceBani: currentPrices.get(part.offerId) ?? part.priceBani,
            })),
        });
        res.status(200).json({ ...result, quote: updatedQuote });
    } catch (err) {
        respondToServiceError(res, err, 'Error saving the selected build');
    }
};
