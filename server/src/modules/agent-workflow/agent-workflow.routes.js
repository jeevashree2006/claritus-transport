import { Router } from 'express';
import { ROLES } from '../../config/roles.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { getWorkflow, listWorkflows } from './agent-workflow.service.js';

const router = Router();

// Administrator and Managing Director (view only). There are no write routes.
router.use(authenticate, authorize(ROLES.ADMIN, ROLES.MD));

// ?status=open|closed|all
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = ['open', 'closed', 'cancelled', 'all'].includes(req.query.status) ? req.query.status : 'all';
    return sendSuccess(res, { data: await listWorkflows(status) });
  })
);

router.get(
  '/:ref',
  asyncHandler(async (req, res) => sendSuccess(res, { data: { workflow: await getWorkflow(req.params.ref, { withCalls: req.user.role === ROLES.ADMIN }) } }))
);

export default router;
