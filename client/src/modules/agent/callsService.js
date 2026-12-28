/**
 * Automated reminder calls API (Administrator only).
 */
import { api } from '../../services/api';

export const callsService = {
  /** { enabled, testMode, canTestCall, warnings, allowed, pilot, month: { made, answered, failed, replied } } */
  async overview() {
    const { data } = await api.get('/agent/calls/overview');
    return data.data.calls;
  },

  /** { allowed, pilot, note, changedBy, changedAt } */
  async permission(transporterId) {
    const { data } = await api.get(`/agent/transporters/${transporterId}/calls`);
    return data.data.permission;
  },

  /** Returns { permission, message } */
  async setPermission(transporterId, { allowed, pilot, note }) {
    const { data } = await api.put(`/agent/transporters/${transporterId}/calls`, { allowed, pilot, note });
    return { permission: data.data.permission, message: data.message };
  },

  /** Allows calls to every active transporter not yet decided. Returns the message to show. */
  async allowAll() {
    const { data } = await api.post('/agent/calls/allow-all');
    return data.message;
  },

  /** Really calls the number with a made-up load. Returns the message to show. */
  async testCall(mobile, lang) {
    const { data } = await api.post('/agent/calls/test', { mobile, lang });
    return data.message;
  },

  /** Test mode only. action: open | key | hang_up | not_answered | busy | failed. Returns what is heard, or null. */
  async simulate(callId, action, key = '') {
    const { data } = await api.post(`/agent/calls/${callId}/simulate`, { action, key });
    return data.data.heard;
  },
};
