import Joi from 'joi';

// Chapter 7: draft identity and totals are server-owned. Clients may only
// reference an existing buildId to edit that draft; totalPrice, createdAt and
// expiresAt are computed by the service and no longer accepted as input.
export const sessionBuildSchema = Joi.object({
    intent: Joi.string().valid('draft', 'save').optional(),
    buildId: Joi.string().min(1).optional(),
    components: Joi.array()
        .items(
            Joi.object({
                type: Joi.string().required(),
                modelName: Joi.string().required(),
                price: Joi.number().min(0).optional(),
                // Chapter 7 stage 3: optional reference to the retailer offer
                // the client picked; the server verifies it before using it.
                offerId: Joi.string().optional(),
            })
        )
        .required(),
    aiGenerated: Joi.boolean().required(),
});
