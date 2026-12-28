/**
 * AI agent routes.
 *
 *   mountAgent(app)        - call once in app.js BEFORE express.json(): registers the WhatsApp
 *                            webhook (it needs the raw body to check Meta's signature) and starts
 *                            the background worker.
 *   app.use('/api/agent', agentRoutes)   - screen data and buttons (admin only).
 *
 * Webhook URL to enter in Meta's dashboard: https://<server>/api/whatsapp/webhook
 */
import { logger } from '../../utils/logger.js';
import express, { Router } from 'express';
import { ROLES } from '../../config/roles.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import * as calls from './agent.calls.js';
import { agentConfig } from './agent.config.js';
import * as agent from './agent.service.js';
import { vetRequirement } from './agent.vetting.js';
import { isValidSignature } from './whatsapp.client.js';

/* ------------------------------------------------------------------ WhatsApp webhook (Meta) */

const webhook = Router();

// Meta checks the URL once when the webhook is set up.
webhook.get('/webhook', (req, res) => {
  const token = agentConfig.whatsapp.webhookVerifyToken;
  if (token && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === token) {
    return res.status(200).send(String(req.query['hub.challenge'] ?? ''));
  }
  return res.sendStatus(403);
});

// Delivery receipts and incoming messages.
webhook.post('/webhook', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!isValidSignature(raw, req.get('x-hub-signature-256'))) return res.sendStatus(401);

  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8') || '{}');
  } catch {
    return res.sendStatus(400);
  }
  res.sendStatus(200); // answer Meta right away; the work continues below

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const s of value.statuses || []) {
        await agent
          .applyStatusUpdate({ id: s.id, status: s.status, error: s.errors?.[0]?.error_data?.details || s.errors?.[0]?.title })
          .catch((e) => logger.error('[agent:webhook] status:', e.message));
      }
      for (const m of value.messages || []) {
        // A photo or document (e.g. the POD): fetch it and attach it to the trip's Delivery step.
        const media = m.type === 'image' ? m.image : m.type === 'document' ? m.document : null;
        if (media?.id) {
          await agent.processIncoming('media', {
              from: m.from,
              waId: m.id,
              mediaId: media.id,
              mime: media.mime_type,
              fileName: media.filename || `${m.type}-${m.id}`,
              caption: media.caption || '',
              fileSize: Number(media.file_size) || null, // checked before the file is downloaded (8 MB limit)
          }); // a failure is kept and retried by the worker
          continue;
        }
        // A reaction (👍 on our message) or a system notice is not an answer: don't reply to it.
        if (m.type === 'reaction' || m.type === 'system' || m.type === 'unsupported') continue;
        const text =
          m.text?.body ??
          m.button?.text ??
          m.interactive?.button_reply?.title ??
          m.interactive?.list_reply?.title ??
          (m.type ? `(${m.type} message)` : '');
        // Which button or list row was tapped (chat buttons have our ids; template quick replies carry a payload,
        // tried as an id and then matched by title). The replied-to message (context) picks the conversation.
        const buttonId = m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? null;
        const buttonPayload = m.button?.payload || null;
        // A failure is kept and retried by the worker.
        await agent.processIncoming('text', { from: m.from, text, waId: m.id, contextWaId: m.context?.id || null, buttonId, buttonPayload });
      }
    }
  }
});

export function mountAgent(app) {
  app.use('/api/whatsapp', webhook);
  if (agentConfig.workerEnabled) agent.startWorker();
  else logger.info('[agent] Worker OFF (AGENT_WORKER=off): another server sends the WhatsApp messages for this database.');
}

/* ------------------------------------------------------------------ screen API (admin) */

const router = Router();
router.use(authenticate, authorize(ROLES.ADMIN));

const view = (res, data, message = 'OK') => sendSuccess(res, { data: { agent: data }, message });

router.get(
  '/requirements/:ref',
  asyncHandler(async (req, res) => view(res, await agent.getAgentView(req.params.ref)))
);

// Transporter check: every quoting transporter cross-checked against their own past trips.
router.get(
  '/requirements/:ref/vetting',
  asyncHandler(async (req, res) => sendSuccess(res, { data: { vetting: await vetRequirement(req.params.ref) } }))
);

router.post(
  '/requirements/:ref/start',
  asyncHandler(async (req, res) => view(res, await agent.startManually(req.params.ref, req.user.id), 'The AI agent sent the enquiry.'))
);

// Quotations step: transporters not asked yet, and asking more of them on WhatsApp.
router.get(
  '/requirements/:ref/other-transporters',
  asyncHandler(async (req, res) =>
    sendSuccess(res, { data: { transporters: await agent.listOtherTransporters(req.params.ref) } })
  )
);

router.post(
  '/requirements/:ref/invite',
  asyncHandler(async (req, res) => {
    const result = await agent.inviteMoreTransporters(req.params.ref, req.body?.transporterIds, req.user.id);
    const names = result.added.map((t) => t.name).join(', ');
    return sendSuccess(res, { data: result, message: `Enquiry sent on WhatsApp to ${names}.` });
  })
);

router.post(
  '/requirements/:ref/remind',
  asyncHandler(async (req, res) => view(res, await agent.remindNow(req.params.ref), 'Reminder sent.'))
);

/* ---- delivery documents (POD) ---- */

const docId = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Document not found.', 404);
  return id;
};

// The file is sent as the raw body (Content-Type = the file's type, X-File-Name = its name), so no upload library is needed.
const rawDocument = express.raw({ type: Object.keys(agent.DOCUMENT_TYPES), limit: agent.MAX_DOCUMENT_BYTES });
const readDocumentBody = (req, res, next) =>
  rawDocument(req, res, (err) =>
    next(err?.type === 'entity.too.large' ? new AppError('The file is larger than 8 MB.', 413) : err)
  );

router.post(
  '/requirements/:ref/documents',
  readDocumentBody,
  asyncHandler(async (req, res) => {
    const mime = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!agent.DOCUMENT_TYPES[mime]) throw new AppError('Upload a photo (JPG, PNG, WebP) or a PDF.', 400);
    let name = '';
    try {
      name = decodeURIComponent(req.get('x-file-name') || '');
    } catch {
      name = '';
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : null;
    return view(res, await agent.uploadDocument(req.params.ref, { name, mime, buffer }, req.user.id), 'Document uploaded. The AI agent is checking it.');
  })
);

// Test mode only: the booked transporter "sends" this file on WhatsApp (same raw-body format as the upload).
router.post(
  '/requirements/:ref/documents/simulate-whatsapp',
  readDocumentBody,
  asyncHandler(async (req, res) => {
    const mime = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    let name = '';
    let caption = '';
    try {
      name = decodeURIComponent(req.get('x-file-name') || '');
      caption = decodeURIComponent(req.get('x-caption') || '').slice(0, 500);
    } catch {
      /* keep defaults */
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : null;
    return view(res, await agent.simulateDocument(req.params.ref, { name, mime, buffer, caption }), 'POD received on WhatsApp (test mode).');
  })
);

/* ---- final approval (Payment step) ---- */

router.get(
  '/requirements/:ref/final-approval',
  asyncHandler(async (req, res) => sendSuccess(res, { data: { finalApproval: await agent.getFinalApproval(req.params.ref) } }))
);

router.post(
  '/requirements/:ref/final-approval',
  asyncHandler(async (req, res) => {
    const note = String(req.body?.note || '').trim().slice(0, 300);
    const data = await agent.giveFinalApproval(req.params.ref, { note }, req.user.id);
    return sendSuccess(res, { data: { finalApproval: data }, message: 'Final approval given.' });
  })
);

router.get(
  '/requirements/:ref/documents/:id/file',
  asyncHandler(async (req, res) => {
    const f = await agent.getDocumentFile(req.params.ref, docId(req));
    res.set('Content-Type', f.mime);
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.set('Cache-Control', 'private, no-store');
    return res.send(Buffer.from(f.content));
  })
);

router.post(
  '/requirements/:ref/documents/:id/recheck',
  asyncHandler(async (req, res) => view(res, await agent.recheckDocument(req.params.ref, docId(req)), 'The AI agent will check it again.'))
);

router.post(
  '/requirements/:ref/documents/:id/review',
  asyncHandler(async (req, res) => {
    const status = String(req.body?.status || '');
    const note = String(req.body?.note || '').trim().slice(0, 300);
    if (!['verified', 'rejected'].includes(status)) throw new AppError('Choose verified or rejected.', 400);
    return view(
      res,
      await agent.reviewDocument(req.params.ref, docId(req), { status, note }, req.user.id),
      status === 'verified' ? 'Document verified.' : 'Document rejected.'
    );
  })
);

router.post(
  '/requirements/:ref/simulate-reply',
  asyncHandler(async (req, res) => {
    const transporterId = Number(req.body?.transporterId);
    const text = String(req.body?.text || '').trim();
    if (!Number.isInteger(transporterId) || transporterId <= 0) throw new AppError('Choose a transporter.', 400);
    if (!text || text.length > 1000) throw new AppError('Type the reply (up to 1000 characters).', 400);
    return view(res, await agent.simulateReply(req.params.ref, { transporterId, text }), 'Reply received.');
  })
);

/* ---- reminder calls ---- */

const idParam = (req, what) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(`${what} not found.`, 404);
  return id;
};

router.get('/calls/overview', asyncHandler(async (_req, res) => sendSuccess(res, { data: { calls: await calls.callsOverview() } })));

router.get(
  '/transporters/:id/calls',
  asyncHandler(async (req, res) => sendSuccess(res, { data: { permission: await calls.getPermission(idParam(req, 'Transporter')) } }))
);

router.put(
  '/transporters/:id/calls',
  asyncHandler(async (req, res) => {
    const permission = await calls.setPermission(idParam(req, 'Transporter'), req.body || {}, req);
    return sendSuccess(res, { data: { permission }, message: permission.allowed ? 'Reminder calls allowed.' : 'Reminder calls stopped.' });
  })
);

router.post(
  '/calls/allow-all',
  asyncHandler(async (req, res) => {
    const added = await calls.allowAllTransporters(req);
    return sendSuccess(res, { data: { added }, message: added ? `Calls allowed for ${added} transporters.` : 'No new transporter to allow.' });
  })
);

// Really calls the number: { mobile, lang }
router.post(
  '/calls/test',
  asyncHandler(async (req, res) => {
    await calls.placeTestCall({ mobile: req.body?.mobile, lang: String(req.body?.lang || '') }, req);
    return sendSuccess(res, { message: 'Calling now. The phone should ring within a minute.' });
  })
);

// Test mode only: { action: 'open' | 'key' | 'hang_up' | 'not_answered' | 'busy' | 'failed', key }
router.post(
  '/calls/:id/simulate',
  asyncHandler(async (req, res) => {
    const heard = await calls.simulateCall(idParam(req, 'Call'), { action: String(req.body?.action || ''), key: String(req.body?.key ?? '') });
    return sendSuccess(res, { data: { heard } });
  })
);

export default router;
