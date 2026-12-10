import express from 'express';
import { submitIntake } from '../controllers/aiIntakeController';

const router = express.Router();

// AI intake (Chapter 9 prompt 3). Read-only: it never saves builds, creates
// sessions or touches the catalogue. Provider calls are rate-limited in the
// controller; the structured form is always the available fallback.
router.post('/', submitIntake);

export default router;
