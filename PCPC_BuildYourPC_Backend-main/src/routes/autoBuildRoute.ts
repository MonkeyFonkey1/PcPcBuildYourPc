import express from 'express';
import { previewSwaps, saveSelectedBuild, selectAutomaticBuild } from '../controllers/autoSelectController';
import { explainAutomaticBuild } from '../controllers/aiExplanationController';

const router = express.Router();

// Deterministic automatic selection (Chapter 8 stage 3, D16). Returns ranked
// candidates without saving anything.
router.post('/select', selectAutomaticBuild);

// Stage 4 prompt 3: alternatives for one part of a quoted candidate, each
// with a fresh signed quote. Pure preview — nothing is saved.
router.post('/preview-swaps', previewSwaps);

// Saves the candidate the user picked, after server-side revalidation.
router.post('/save', saveSelectedBuild);

// Chapter 9 prompt 3: explain a signed quote using catalogue and price facts.
router.post('/explain', explainAutomaticBuild);

export default router;
