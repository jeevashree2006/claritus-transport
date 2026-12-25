/**
 * Webhook for the calling company: https://<server>/api/voice/plivo/... The addresses are sent with every call, so
 * nothing has to be entered on Plivo's website. Every request except the audio files must carry Plivo's signature;
 * the audio files have names nobody can guess and hold nothing but the spoken sentence.
 */
import express, { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { logger } from '../../utils/logger.js';
import { finishCall, openCall, pressKey, testCallParts } from './agent.calls.js';
import { hangupXml, isFromPlivo, playXml, speechFile, unansweredResult } from './voice.plivo.js';

const router = Router();

router.get(
  '/audio/:file',
  asyncHandler(async (req, res) => {
    const [, key] = /^([0-9a-f]{64})\.wav$/.exec(req.params.file) || [];
    const file = key && (await speechFile(key));
    if (!file) return res.sendStatus(404);
    return res.type('audio/wav').send(file);
  })
);

router.use(express.urlencoded({ extended: false, limit: '100kb' }), (req, res, next) => {
  if (req.method === 'POST' && isFromPlivo(req.originalUrl, req.body || {}, req.headers)) return next();
  logger.warn('[agent:call] Refused a request to the call webhook: it was not signed by Plivo.');
  return res.sendStatus(403);
});

/** Answers with XML. If anything goes wrong the call is ended politely instead of playing an error. */
const speakTo = (handler) => async (req, res) => {
  let body;
  try {
    body = await handler(req);
  } catch (error) {
    logger.error(`[agent:call] ${req.path}: ${error.message}`);
    body = hangupXml();
  }
  res.type('application/xml').send(body);
};
const play = (heard, id) => (heard ? playXml(heard.parts, heard.expectsKey ? id : null) : hangupXml());

// The test call from Settings: one sample message, no keys.
router.post('/answer/test-:lang(ta|te|en)', speakTo((req) => playXml(testCallParts(req.params.lang))));
router.post('/hangup/test-:lang(ta|te|en)', (req, res) => {
  logger.info(`[agent:call] Test call ended: ${req.body.HangupCauseName || req.body.HangupCause || req.body.CallStatus || 'no reason given'}`);
  res.sendStatus(200);
});

router.post('/answer/:id(\\d+)', speakTo(async (req) => play(await openCall(Number(req.params.id)), req.params.id)));
router.post('/key/:id(\\d+)', speakTo(async (req) => play(await pressKey(Number(req.params.id), req.body.Digits ?? ''), req.params.id)));

router.post(
  '/hangup/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const seconds = Number(req.body.Duration);
    await finishCall(Number(req.params.id), {
      ...unansweredResult(req.body),
      durationSeconds: Number.isFinite(seconds) && req.body.Duration !== '' ? Math.round(seconds) : null,
      ifOpened: 'answered',
    });
    res.sendStatus(200);
  })
);

export default router;
