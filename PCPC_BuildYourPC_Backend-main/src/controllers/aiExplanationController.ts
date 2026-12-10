import { Request, Response } from 'express';
import { respondToServiceError } from '../errors/httpMapping';
import { autoSelectSaveSchema } from '../schemas/autoSelectSchema';
import { readAutomaticBuildQuote } from '../services/automaticBuildQuote';
import { explainQuotedBuild } from '../services/aiExplanationService';

// Deterministic explanation of a quoted candidate (Chapter 9 prompt 3).
// The signed quote and its catalogue records supply every explanation fact.
export const explainAutomaticBuild = async (req: Request, res: Response): Promise<void> => {
    const { error, value } = autoSelectSaveSchema.validate(req.body);
    if (error) {
        res.status(400).json({ message: error.details[0].message });
        return;
    }

    try {
        const quote = readAutomaticBuildQuote(value.quote);
        const explanation = await explainQuotedBuild(quote);
        res.status(200).json(explanation);
    } catch (err) {
        respondToServiceError(res, err, 'Could not explain the selected build');
    }
};
