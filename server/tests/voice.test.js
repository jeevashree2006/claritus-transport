/**
 * The Plivo connection, against a pretend Plivo on this computer. Nobody is dialled.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { dial, hangupXml, isFromPlivo, missingPlivoKeys, plivoSignature, playXml, prepareSpeech, speechFile, unansweredResult } from '../src/modules/agent/voice.plivo.js';

const requests = [];
let answer;
const plivo = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    const { status, data } = answer(req.url);
    res.writeHead(status).end(data);
  });
});

before(async () => {
  await new Promise((r) => plivo.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    PLIVO_AUTH_ID: 'MATEST',
    PLIVO_AUTH_TOKEN: 'secret',
    PLIVO_FROM_NUMBER: '+91 80 1234 5678',
    VOICE_PUBLIC_URL: 'https://api.example.com/',
    PLIVO_API_URL: `http://127.0.0.1:${plivo.address().port}`,
  });
});
after(() => plivo.close());
beforeEach(() => {
  requests.length = 0;
  answer = (url) => (url.includes('/TTS/') ? { status: 200, data: Buffer.alloc(320, 1) } : { status: 201, data: '{"request_uuid":"abc","message":"call fired"}' });
});

test('dials the number in India and gives Plivo the addresses of this server', async () => {
  assert.deepEqual(await dial({ to: '9840012345', path: '7' }), { id: 'abc' });
  const [{ url, auth, body }] = requests;
  assert.equal(url, '/v1/Account/MATEST/Call/');
  assert.equal(auth, `Basic ${Buffer.from('MATEST:secret').toString('base64')}`);
  assert.equal(body.to, '919840012345');
  assert.equal(body.from, '918012345678');
  assert.equal(body.answer_url, 'https://api.example.com/api/voice/plivo/answer/7');
  assert.equal(body.hangup_url, 'https://api.example.com/api/voice/plivo/hangup/7');
});

test("a refusal is reported in Plivo's words", async () => {
  answer = () => ({ status: 400, data: "its compliance application is not in 'accepted' status" });
  await assert.rejects(dial({ to: '9840012345', path: '7' }), /Plivo: its compliance application is not in 'accepted' status/);
  answer = () => ({ status: 403, data: '{"error":"Concurrency Limit Breached"}' });
  await assert.rejects(dial({ to: '9840012345', path: '7' }), /Plivo: Concurrency Limit Breached/);
});

test('speech is made once, as a WAV file, and a failure is tried again', async () => {
  const part = { lang: 'ta', text: 'வணக்கம்' };
  answer = () => ({ status: 500, data: '{"error":"down"}' });
  await assert.rejects(prepareSpeech([part]), /Plivo: down/);
  answer = () => ({ status: 200, data: Buffer.alloc(320, 1) });
  await prepareSpeech([part]);
  await prepareSpeech([part]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.language, 'ta');
  const [, key] = /audio\/([0-9a-f]{64})\.wav/.exec(await playXml([part]));
  const file = await speechFile(key);
  assert.equal(file.toString('latin1', 0, 4), 'RIFF');
  assert.equal(file.readUInt32LE(40), 320);
  assert.equal(file.length, 364);
  assert.equal(await speechFile('0'.repeat(64)), null);
});

test('asks for one key, and goes on when none is pressed', async () => {
  const answerXml = await playXml([{ lang: 'en', text: 'Hello' }], '7');
  assert.match(answerXml, /<GetDigits action="https:\/\/api\.example\.com\/api\/voice\/plivo\/key\/7"[^>]*numDigits="1"[^>]*><Play>.*<\/Play><\/GetDigits><Redirect method="POST">https:\/\/api\.example\.com\/api\/voice\/plivo\/key\/7<\/Redirect>/);
  assert.match(await playXml([{ lang: 'en', text: 'Hello' }]), /<\/Play><Hangup\/>/);
  assert.match(hangupXml(), /<Response><Hangup\/><\/Response>/);
});

test('only requests signed by Plivo are accepted', () => {
  const path = '/api/voice/plivo/key/7';
  const params = { To: '919840012345', Digits: '1', CallUUID: 'abc', From: '+918012345678' };
  // Made with validateV3Signature's own functions in Plivo's Node SDK 4.80.0.
  const signature = 'PO/9xPS2wcIOs1r6ybIAZ7ngDir9ACpexrNm7E8rqRQ=';
  assert.equal(plivoSignature(`https://api.example.com${path}`, params, '12345', 'secret'), signature);
  const headers = (s) => ({ 'x-plivo-signature-v3': s, 'x-plivo-signature-v3-nonce': '12345' });
  assert.equal(isFromPlivo(path, params, headers(`other,${signature}`)), true);
  assert.equal(isFromPlivo(path, { ...params, Digits: '9' }, headers(signature)), false);
  assert.equal(isFromPlivo('/api/voice/plivo/key/8', params, headers(signature)), false);
  assert.equal(isFromPlivo(path, params, headers('')), false);
  assert.equal(isFromPlivo(path, params, {}), false);
});

test('what Plivo reports becomes busy, not answered or failed', () => {
  assert.equal(unansweredResult({ CallStatus: 'completed', HangupCauseName: 'Busy Line' }).outcome, 'busy');
  assert.equal(unansweredResult({ CallStatus: 'busy' }).outcome, 'busy');
  for (const cause of ['No Answer', 'NO_ANSWER', 'Rejected', 'Ring Timeout Reached', 'NORMAL_CLEARING']) assert.equal(unansweredResult({ HangupCause: cause }).outcome, 'not_answered', cause);
  assert.deepEqual(unansweredResult({ HangupCauseName: 'Unallocated number', HangupCauseCode: '3050' }), { outcome: 'failed', note: 'Plivo: Unallocated number (3050)' });
});

test('names every setting that is missing', () => {
  const { PLIVO_AUTH_TOKEN: token, VOICE_PUBLIC_URL: url } = process.env;
  process.env.PLIVO_AUTH_TOKEN = '';
  process.env.VOICE_PUBLIC_URL = 'http://localhost:5000';
  try {
    assert.match(missingPlivoKeys().join(), /^PLIVO_AUTH_TOKEN,VOICE_PUBLIC_URL/);
  } finally {
    Object.assign(process.env, { PLIVO_AUTH_TOKEN: token, VOICE_PUBLIC_URL: url });
  }
  assert.deepEqual(missingPlivoKeys(), []);
});
