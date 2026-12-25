/**
 * The calling company, behind one small interface so it can be changed without touching the calling rules
 * (agent.calls.js). VOICE_PROVIDER in server/.env chooses it:
 *   test   the call is saved and nobody is dialled
 *   plivo  real calls (voice.plivo.js, and voice.webhook.js for what happens during the call)
 *
 * A provider is:
 *   missing()                        names of the settings that are not in server/.env yet
 *   prepare(parts)                   makes the speech for [{ lang, text }] before anybody is dialled
 *   placeCall({ to, callId })        dials; returns { id } or throws
 */
import crypto from 'node:crypto';
import { logger } from '../../utils/logger.js';
import { dial, missingPlivoKeys, prepareSpeech } from './voice.plivo.js';

export class VoiceError extends Error {}

const PROVIDERS = {
  test: {
    missing: () => [],
    prepare: async () => {},
    async placeCall({ to, callId }) {
      logger.info(`[agent:call:test] Call ${callId} to the number ending ${String(to).slice(-4)}: test mode, nobody was dialled.`);
      return { id: `test-${crypto.randomUUID()}` };
    },
  },
  plivo: {
    missing: missingPlivoKeys,
    prepare: prepareSpeech,
    placeCall: ({ to, callId }) => dial({ to, path: String(callId) }),
  },
};

const chosen = () => String(process.env.VOICE_PROVIDER || 'test').trim().toLowerCase() || 'test';

/** { name, testMode, error }: error = why no call can be placed (an unknown company, or keys missing). */
export function voiceStatus() {
  const name = chosen();
  const provider = Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name] : null;
  const missing = provider?.missing() || [];
  let error = null;
  if (!provider) error = `VOICE_PROVIDER is "${name}", which is not connected yet`;
  else if (missing.length) error = `Missing on the server: ${missing.join(', ')}`;
  return { name, testMode: name === 'test', error };
}

/** Makes the speech, then dials: nobody's phone rings when there is nothing to play. */
export async function placeCall({ parts, ...args }) {
  const { name, error } = voiceStatus();
  if (error) throw new VoiceError(error);
  await PROVIDERS[name].prepare(parts);
  return PROVIDERS[name].placeCall(args);
}
