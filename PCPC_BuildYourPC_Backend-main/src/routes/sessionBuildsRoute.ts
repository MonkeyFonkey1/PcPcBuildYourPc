import express from 'express';
import {
    createSession,
    getAllBuildsInSession,
    getBuildById,
    getBuildPriceComparison,
    createOrUpdateBuild,
    deleteBuildById,
    validateSessionBuild,
    validateComponentStepByStep,
    replaceComponentInBuild,
} from '../controllers/sessionBuildsController';

const router = express.Router();

router.post('/', createSession); // Server-side empty-session creation (Chapter 7)
router.get('/:sessionId/builds', getAllBuildsInSession);
router.get('/:sessionId/builds/:buildId', getBuildById);
router.get('/:sessionId/builds/:buildId/prices', getBuildPriceComparison); // Saved vs current prices (Chapter 7)
router.post('/:sessionId/builds', createOrUpdateBuild);
router.delete('/:sessionId/builds/:buildId', deleteBuildById);


router.post('/:sessionId/builds/validate', validateSessionBuild); // Full build validation
router.post('/:sessionId/builds/step/validate', validateComponentStepByStep); // Step-by-step validation
router.post("/replace-component", replaceComponentInBuild); // Replace a component in a build

export default router;
